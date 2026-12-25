import { produce } from 'immer';
import { useSyncExternalStore } from 'react';
import { ACTION_TTL_MS, type Refusal, type TableAction } from '../../shared/actions.ts';
import type { PublicSnapshot } from '../../shared/snapshot.ts';
import { applyTableAction, createGame, zoneOf } from '../game/engine.ts';
import { newReveal, project } from '../game/project.ts';
import { newId, newToken } from '../game/random.ts';
import type { ImportProblem } from '../game/moxfield.ts';
import type { CardDef, DeckEntry, DeckSource, Game, Pairing, Reveal } from '../game/types.ts';
import { loadSession, saveSession } from './db.ts';
import { Inbox } from './inbox.ts';
import { Syncer, type SyncStatus } from './sync.ts';

const KEY = 'current';
const MAX_UNDO = 80;
const MERGE_MS = 1500;

/** Everything on the phone. Private: only project() output is ever sent anywhere. */
export interface Session {
  v: 1;
  deckText: string;
  deck: DeckEntry[];
  source: DeckSource;
  /** Kept while importing, because iOS may reload this page while the player is in Moxfield. */
  linkText: string;
  linkProblem: ImportProblem | '';
  game: Game | null;
  /** Previous states share unchanged parts with the current one, so this stays small. */
  history: { label: string; game: Game }[];
  /** Outside the undo history, so that undo can never put a dismissed card back on the iPad. */
  reveals: Reveal[];
  /** Who always sees the top card of the library. Outside the undo history, like reveals. */
  topCard: '' | 'me' | 'all';
  revision: number;
  pairing: Pairing | null;
  grouped: boolean;
  /** Table actions already handled, so a repeat delivery is never applied twice. */
  applied: string[];
}
export interface View {
  loaded: boolean;
  session: Session;
  status: SyncStatus;
  /** A screen is showing this phone's board. */
  boardOn: boolean;
  saveFailed: boolean;
  /** Another tab on this phone took over; this one stops writing. */
  superseded: boolean;
  toast: { id: number; text: string } | null;
}

export const emptySession = (): Session => ({
  v: 1, deckText: '', deck: [], source: { name: '', moxfield: '' }, linkText: '', linkProblem: '', game: null, history: [], reveals: [], topCard: '', revision: 0, pairing: null, grouped: true, applied: [],
});

export class Store {
  view: View = { loaded: false, session: emptySession(), status: 'connecting', boardOn: false, saveFailed: false, superseded: false, toast: null };
  private listeners = new Set<() => void>();
  private lastMerge = { key: '', at: 0 };
  private saving = false;
  private saveAgain = false;
  private cached: { session: Session; snapshot: PublicSnapshot } | null = null;
  readonly sync = new Syncer({
    pairing: () => this.view.session.pairing,
    setPairing: (pairing) => this.set({ pairing }),
    snapshot: () => this.snapshot(),
    raiseRevision: (r) => { if (r >= this.view.session.revision) this.set({ revision: r + 1 }); },
    onStatus: (status) => { if (status !== this.view.status) this.patch({ status }); },
    onBoard: (boardOn) => { if (boardOn !== this.view.boardOn) this.patch({ boardOn }); },
  });

  readonly inbox = new Inbox({
    pairing: () => (this.view.session.game && !this.view.superseded ? this.view.session.pairing : null),
    handle: (action, ageMs) => this.applyTable(action, ageMs),
  });
  /** On load, on resume, and when the network returns. */
  connect() { this.sync.kick(); this.inbox.kick(); }

  /** Gives a board that showed its code (see shared/join.ts) this phone's board link. */
  async joinBoard(secret: string, table: boolean): Promise<boolean> {
    this.sync.kick();
    for (let i = 0; !this.view.session.pairing && i < 50; i++) await new Promise((r) => setTimeout(r, 200));
    if (table && !this.view.session.pairing?.table) this.setTableControls(true);
    const p = this.view.session.pairing;
    if (!p) return false;
    try {
      const res = await fetch('/api/join', {
        method: 'PUT', cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ link: `#${p.id}.${p.viewer}${table ? `.${p.table}` : ''}` }),
      });
      return res.ok;
    } catch { return false; }
  }

  setTableControls(on: boolean) {
    const p = this.view.session.pairing;
    if (!p) return;
    const { table: _old, ...rest } = p;
    this.set({ pairing: on ? { ...rest, table: newToken() } : rest });
    this.connect();
  }
  private applyTable(a: TableAction, ageMs: number): Refusal | null {
    const { game, history, applied } = this.view.session;
    if (applied.includes(a.id)) { this.sync.kick(); return null; }
    // Without a way to publish, the change would only surface on the iPad later, like an old touch coming back.
    if (ageMs > ACTION_TTL_MS || this.view.status === 'offline' || globalThis.navigator?.onLine === false) return 'late';
    if (!game) return 'not_playing';
    let refusal: Refusal | null = null;
    const next = produce(game, (d) => { refusal = applyTableAction(d as Game, a); });
    if (refusal) return refusal;
    const n = a.type === 'untapAll' ? 0 : a.cards.length;
    const cards = n === 1 ? '1 card' : `${n} cards`;
    const label = a.type === 'untapAll' ? 'untap all (iPad)' : a.type === 'tap' ? `${a.tapped ? 'tap' : 'untap'} ${cards} (iPad)`
      : `${a.delta > 0 ? '+' : '−'}${Math.abs(a.delta)} ${a.name} counter on ${cards} (iPad)`;
    this.lastMerge = { key: '', at: 0 };
    this.publish({ game: next, history: next === game ? history : [...history, { label, game }].slice(-MAX_UNDO), applied: [...applied, a.id].slice(-50) });
    if (next !== game) this.toast(`From the iPad: ${label.replace(' (iPad)', '')}`);
    return null;
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get = () => this.view;
  private patch(p: Partial<View>) {
    this.view = { ...this.view, ...p };
    this.listeners.forEach((fn) => fn());
  }

  async load() {
    let session = emptySession();
    let saveFailed = false;
    try {
      const saved = (await loadSession(KEY)) as Session | undefined;
      if (saved?.v === 1) session = { ...emptySession(), ...saved };
    } catch { saveFailed = true; }
    this.patch({ loaded: true, session, saveFailed });
    if (session.game || session.pairing) this.connect();
  }

  snapshot(): PublicSnapshot | null {
    const s = this.view.session;
    if (!s.game) return null;
    if (this.cached?.session !== s) this.cached = { session: s, snapshot: project(s.game, s.reveals, s.revision, s.grouped, s.applied, s.topCard === 'all') };
    return this.cached.snapshot;
  }

  /** Update the session, then save. Private-only changes do not need publishing. */
  set(p: Partial<Session>) {
    if (this.view.superseded) return;
    this.patch({ session: { ...this.view.session, ...p } });
    void this.save();
  }
  private publish(p: Partial<Session>) {
    this.set({ ...p, revision: this.view.session.revision + 1 });
    this.sync.kick();
  }

  private async save() {
    if (this.saving) { this.saveAgain = true; return; }
    this.saving = true;
    do {
      this.saveAgain = false;
      try {
        await saveSession(KEY, this.view.session);
        if (this.view.saveFailed) this.patch({ saveFailed: false });
      } catch { this.patch({ saveFailed: true }); }
    } while (this.saveAgain);
    this.saving = false;
  }

  /** One undoable action. Quick repeats with the same merge key count as a single action. */
  act(label: string, recipe: (g: Game) => void, mergeKey = '') {
    const { game, history } = this.view.session;
    if (!game || this.view.superseded) return;
    const next = produce(game, (d) => { recipe(d as Game); });
    if (next === game) return;
    const now = Date.now();
    const merge = mergeKey !== '' && this.lastMerge.key === mergeKey && now - this.lastMerge.at < MERGE_MS && history.length > 0;
    this.lastMerge = { key: mergeKey, at: now };
    this.publish({ game: next, history: merge ? history : [...history, { label, game }].slice(-MAX_UNDO) });
  }
  undo() {
    const { history } = this.view.session;
    const last = history.at(-1);
    if (!last) return this.toast('Nothing to undo');
    this.lastMerge = { key: '', at: 0 };
    this.publish({ game: last.game, history: history.slice(0, -1) });
    this.toast(`Undid: ${last.label}. The table may still remember what it saw.`);
  }

  /** Starting again with the same deck keeps its source. */
  newGame(deck: DeckEntry[], source: DeckSource = this.view.session.source) {
    this.publish({ deck, source, linkText: '', linkProblem: '', game: createGame(deck), history: [], reveals: [], topCard: '' });
    this.inbox.kick();
  }
  /** Back to deck setup. The pairing survives, so the iPad's link keeps working for the next game. */
  leaveGame() { this.set({ game: null, history: [], reveals: [], topCard: '' }); }
  async newBoardLink() {
    const old = this.view.session.pairing;
    this.set({ pairing: null });
    if (old) await this.sync.forget(old);
    this.sync.kick();
  }

  /** Returns the IDs of the new reveals, for ending just those. */
  reveal(iids: string[]): string[] {
    const { game, reveals } = this.view.session;
    if (!game) return [];
    const added = iids.map((i) => newReveal(game, i, zoneOf(game, i), newId()));
    this.publish({ reveals: [...reveals, ...added] });
    return added.map((r) => r.pub);
  }
  endReveal(pubs?: string[]) {
    this.publish({ reveals: pubs ? this.view.session.reveals.filter((r) => !pubs.includes(r.pub)) : [] });
  }
  setTopCard(topCard: Session['topCard']) { this.publish({ topCard }); }
  setGrouped(grouped: boolean) { this.publish({ grouped }); }

  /** Swap text-only cards for real data, in the game, its undo history, and the saved deck. */
  replaceDefs(found: Map<string, CardDef>) {
    const s = this.view.session;
    // Keep the old key so existing cards still point at their data.
    const fix = (d: CardDef) => (found.has(d.key) ? { ...found.get(d.key)!, key: d.key } : d);
    const patch = (g: Game): Game => ({ ...g, defs: Object.fromEntries(Object.entries(g.defs).map(([k, d]) => [k, fix(d)])) });
    this.publish({
      game: s.game && patch(s.game),
      history: s.history.map((h) => ({ ...h, game: patch(h.game) })),
      deck: s.deck.map((e) => ({ ...e, def: fix(e.def) })),
    });
  }

  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  dismissToast = () => { if (this.view.toast) this.patch({ toast: null }); };
  toast(text: string) {
    clearTimeout(this.toastTimer);
    this.patch({ toast: { id: Date.now(), text } });
    this.toastTimer = setTimeout(() => this.patch({ toast: null }), 3500);
  }

  /** Two controller tabs would overwrite each other, so the newest one wins. */
  claimTab() {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('boardcast-controller');
    channel.postMessage('claim');
    channel.onmessage = () => { this.sync.stop(); this.patch({ superseded: true }); this.inbox.kick(); };
  }
}

export const store = new Store();
export const useStore = () => useSyncExternalStore(store.subscribe, store.get);
