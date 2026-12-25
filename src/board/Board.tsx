import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { PublicCard, PublicSnapshot } from '../../shared/snapshot.ts';
import { CardArt, CardBack, RulesText } from '../ui/CardArt.tsx';
import { parseLink, Poller, type BoardStatus, type BoardView } from './poll.ts';

/** Matches the length of the "arrive" animation. */
const NEW_MS = 3000;
const nameOf = (c: PublicCard) => (c.hidden ? c.label : c.name);
const everyCard = (s: PublicSnapshot) => [...s.battlefield, ...s.pending, ...s.command, ...s.graveyard, ...s.exile, ...s.reveals.map((r) => r.card)];

export function Board() {
  const link = useMemo(() => parseLink(location.hash), []);
  const [view, setView] = useState<BoardView>({ snapshot: null, status: 'connecting', phoneAgeMs: 0, quiet: true });
  const [enlarged, setEnlarged] = useState('');
  const [pile, setPile] = useState<'graveyard' | 'exile' | null>(null);
  const [revealHidden, setRevealHidden] = useState('');

  useEffect(() => {
    // A different link pasted into the same tab only changes the part after "#".
    const changed = () => location.reload();
    window.addEventListener('hashchange', changed);
    if (!link) return () => window.removeEventListener('hashchange', changed);
    const poller = new Poller(link, setView);
    let lock: { release(): Promise<void> } | null = null;
    const stayAwake = () => { navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {}); };
    const resume = () => {
      if (document.visibilityState !== 'visible') return poller.pause();
      void poller.now();
      stayAwake();
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('click', stayAwake, { once: true });
    return () => {
      poller.stop();
      void lock?.release();
      window.removeEventListener('hashchange', changed);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('click', stayAwake);
    };
  }, [link]);

  const s = view.snapshot;
  const fresh = useFresh(s, view.quiet);

  if (!link) return <main className="notice"><h1>Board link needed</h1><p>On the phone, tap the sync status and choose “Copy board link”. Open that full link here.</p></main>;
  if (!s) {
    return (
      <main className="notice">
        <h1>{view.status === 'invalid' ? 'This board link no longer works' : 'Waiting for the board'}</h1>
        <p>{view.status === 'invalid' ? 'The phone has made a new link. Copy it from there and open it here.' : view.status === 'reconnecting' ? 'Reconnecting to the server…' : 'It appears here once the phone has a game running and is connected.'}</p>
      </main>
    );
  }

  const all = everyCard(s);
  const names = new Map(all.map((c) => [c.id, nameOf(c)]));
  const attachments = new Map<string, number>();
  for (const c of s.battlefield) if (c.attachedTo) attachments.set(c.attachedTo, (attachments.get(c.attachedTo) ?? 0) + 1);
  const isLand = (c: PublicCard) => !c.hidden && c.kind === 'land';
  const lands = s.battlefield.filter((c) => isLand(c) && !c.attachedTo);
  const permanents = arrange(s.battlefield.filter((c) => !lands.includes(c)));
  const big = all.find((c) => c.id === enlarged);
  const revealKey = s.reveals.map((r) => r.card.id).join();
  const tile = (c: PublicCard) => <Tile key={c.id} card={c} fresh={fresh.has(c.id)} on={names.get(c.attachedTo)} attached={attachments.get(c.id) ?? 0} onOpen={() => setEnlarged(c.id)} />;

  return (
    <div className="board">
      <header>
        <div className="stat life-stat"><b>{s.life}</b> life</div>
        {s.poison > 0 && <div className="stat poison"><b>{s.poison}</b> poison</div>}
        <div className="stat"><b>{s.handCount}</b> hand</div>
        <div className="stat"><b>{s.libraryCount}</b> library</div>
        <div className="stat">turn <b>{s.turn}</b></div>
        {s.commanderDamage.filter((d) => d.amount > 0).map((d) => <div key={d.source} className="stat small"><b>{d.amount}</b> from {d.source}</div>)}
        <div className="board-note">{s.note}</div>
        <Status status={view.status} phoneAgeMs={view.phoneAgeMs} />
        {s.reveals.length > 0 && revealHidden === revealKey && <button className="alert" onClick={() => setRevealHidden('')}>Show {s.reveals.length} revealed</button>}
        {(['graveyard', 'exile'] as const).map((z) => (
          <button key={z} className={`pile ${s[z].some((c) => fresh.has(c.id)) ? 'fresh' : ''}`} onClick={() => setPile(z)} aria-label={`${z === 'graveyard' ? 'Graveyard' : 'Exile'}, ${s[z].length} ${s[z].length === 1 ? 'card' : 'cards'}`}>
            <span>{z === 'graveyard' ? 'Graveyard' : 'Exile'} <b>{s[z].length}</b></span>
            <small>{s[z].length ? nameOf(s[z][s[z].length - 1]) : 'Empty'}</small>
          </button>
        ))}
      </header>
      <div className="table">
        <aside className={s.pending.length || s.command.length ? '' : 'slim'}>
          {s.pending.length > 0 && <section className="pending"><h2>Pending {s.pending.length > 1 ? `spells (${s.pending.length})` : 'spell'}</h2><Fit items={s.pending} max={210}>{tile}</Fit></section>}
          <section className="command">
            <h2>{s.commanders.length > 1 ? 'Commanders' : 'Commander'}</h2>
            {s.commanders.map((c, i) => <p key={i} className="tax"><b>{c.name}</b><span>{[whereIs(s, c.name), `Next cast +${c.tax}`].filter(Boolean).join(' · ')}</span></p>)}
            {s.command.length > 0 && <Fit items={s.command} max={210}>{tile}</Fit>}
          </section>
        </aside>
        <main>
          {permanents.length ? <Fit items={permanents} max={240}>{tile}</Fit> : <div className="fit" />}
          {lands.length > 0 && (
            <div className="lands" aria-label="Lands">
              {lands.map((c) => (
                <button key={c.id} className={`land ${c.tapped ? 'tapped' : ''} ${fresh.has(c.id) ? 'fresh' : ''}`} onClick={() => setEnlarged(c.id)} data-card={nameOf(c)} data-tapped={c.tapped}>
                  <span className="land-art">{c.hidden ? <CardBack label="?" /> : <CardArt face={c} />}</span>
                  <span className="land-name">
                    <b>{nameOf(c)}{!c.hidden && c.count > 1 && ` ×${c.count}`}</b>
                    <small>{[c.tapped && 'Tapped', ...c.counters.map((k) => `${k.name} ×${k.n}`), attachments.get(c.id) && `${attachments.get(c.id)} attached`, c.note].filter(Boolean).join(', ')}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </main>
      </div>

      {s.reveals.length > 0 && revealHidden !== revealKey && !pile && (
        <section className="reveal-panel" aria-label="Revealed cards">
          <h2>Revealed from {s.reveals[0].from} <button onClick={() => setRevealHidden(revealKey)}>Minimize</button></h2>
          <Fit items={s.reveals.map((r) => r.card)} max={280}>{tile}</Fit>
        </section>
      )}
      {pile && (
        <div className="modal" role="dialog" aria-label={pile} onClick={() => setPile(null)}>
          <section onClick={(e) => e.stopPropagation()}>
            <h2>{pile === 'graveyard' ? 'Graveyard' : 'Exile'} ({s[pile].length}), newest first <button onClick={() => setPile(null)}>Close</button></h2>
            <div className="pile-cards" style={{ '--w': '150px' } as CSSProperties}>{[...s[pile]].reverse().map(tile)}{!s[pile].length && <p>Empty</p>}</div>
          </section>
        </div>
      )}
      {big && <Enlarged card={big} on={names.get(big.attachedTo)} attachments={s.battlefield.filter((c) => c.attachedTo === big.id).map(nameOf)} onClose={() => setEnlarged('')} />}
    </div>
  );
}

/** Only from public cards: a commander in the hand or library, or face-down, has no stated location. */
function whereIs(s: PublicSnapshot, name: string): string {
  const has = (cards: PublicCard[]) => cards.some((c) => !c.hidden && c.tag === 'commander' && (c.name === name || c.otherFace?.name === name));
  return has(s.pending) ? 'On the stack' : has(s.battlefield) ? 'On the battlefield' : has(s.command) ? 'In the command zone'
    : has(s.graveyard) ? 'In the graveyard' : has(s.exile) ? 'In exile' : '';
}

function Status({ status, phoneAgeMs }: { status: BoardStatus; phoneAgeMs: number }) {
  const text = status === 'reconnecting' ? 'Reconnecting' : status === 'waiting' ? 'Reconnecting: waiting for the phone' : status === 'invalid' ? 'Link replaced' : phoneAgeMs > 30_000 ? `Phone last seen ${phoneAgeMs < 120_000 ? `${Math.round(phoneAgeMs / 1000)}s` : `${Math.round(phoneAgeMs / 60_000)} min`} ago` : 'Live';
  return <div className={`board-status ${text === 'Live' ? 'live' : status === 'live' ? 'quiet' : 'bad'}`} role="status">{text}</div>;
}

/** Commander first, then creatures, then the rest, each followed by what is attached to it. */
function arrange(cards: PublicCard[]): PublicCard[] {
  const rank = (c: PublicCard) => (c.hidden ? 1 : c.tag === 'commander' ? 0 : c.kind === 'creature' ? 1 : 2);
  const ids = new Set(cards.map((c) => c.id));
  const roots = cards.filter((c) => !ids.has(c.attachedTo)).sort((a, b) => rank(a) - rank(b));
  const out = new Set<PublicCard>();
  const add = (c: PublicCard) => { if (!out.has(c)) { out.add(c); cards.filter((x) => x.attachedTo === c.id).forEach(add); } };
  roots.forEach(add);
  cards.forEach(add);
  return [...out];
}

/** IDs that entered since this page last looked. Uses the phone's timestamps only against each other. */
function useFresh(s: PublicSnapshot | null, quiet: boolean): Set<string> {
  const newest = useRef<number | null>(null);
  const [until, setUntil] = useState(new Map<string, number>());
  useEffect(() => {
    if (!s) return;
    const all = everyCard(s);
    const max = Math.max(newest.current ?? 0, ...all.map((c) => c.entered));
    const since = newest.current;
    newest.current = max;
    if (since === null) return;
    if (quiet) return setUntil(new Map());
    const added = all.filter((c) => c.entered > since);
    if (added.length) setUntil((old) => new Map([...old, ...added.map((c) => [c.id, Date.now() + NEW_MS] as const)]));
  }, [s, quiet]);
  useEffect(() => {
    if (!until.size) return;
    const t = setTimeout(() => setUntil((old) => new Map([...old].filter(([, end]) => end > Date.now()))), Math.max(100, Math.min(...until.values()) - Date.now() + 50));
    return () => clearTimeout(t);
  }, [until]);
  return new Set(until.keys());
}

const GAP = 12;
const TITLE_RATIO = 0.27;
/** Picks the largest card width that shows every card without scrolling. */
function Fit({ items, max, children }: { items: PublicCard[]; max: number; children: (c: PublicCard) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(max);
  const n = items.length;
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => {
      let best = 0;
      for (let cols = 1; cols <= n; cols++) {
        const rows = Math.ceil(n / cols);
        const w = (el.clientWidth - GAP * (cols - 1) - 16) / cols;
        const h = (el.clientHeight - GAP * (rows - 1) - 16) / rows / (1.4 + TITLE_RATIO);
        best = Math.max(best, Math.min(w, h));
      }
      setWidth(Math.floor(Math.max(84, Math.min(max, best))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [n, max]);
  return <div className="fit" ref={ref} style={{ '--w': `${width}px` } as CSSProperties}>{items.map(children)}</div>;
}

function Tile({ card: c, fresh, on, attached, onOpen }: { card: PublicCard; fresh: boolean; on?: string; attached: number; onOpen: () => void }) {
  return (
    <button className={`btile ${c.tapped ? 'tapped' : ''} ${fresh ? 'fresh' : ''} ${!c.hidden && c.tag === 'commander' ? 'commander' : ''}`} onClick={onOpen}
      data-card={nameOf(c)} data-tapped={c.tapped} aria-label={`${nameOf(c)}${c.tapped ? ', tapped' : ''}`}>
      <span className="btitle">{nameOf(c)}{!c.hidden && c.count > 1 && <em>×{c.count}</em>}</span>
      <span className="bart">{c.hidden ? <CardBack label="Face-down" /> : <CardArt face={c} flipped={c.flipped} />}</span>
      <span className="badges">
        {c.tapped && <em className="tap">Tapped</em>}
        {c.counters.map((k) => <em key={k.name} className="counter">{k.name} ×{k.n}</em>)}
        {!c.hidden && c.tag && c.tag !== 'borrowed' && c.tag !== 'commander' && <em>{c.tag}</em>}
        {c.attachedTo && <em>on {on ?? 'another card'}</em>}
        {attached > 0 && <em>{attached} attached</em>}
        {c.note && <em className="note">{c.note}</em>}
      </span>
    </button>
  );
}

function Enlarged({ card: c, on, attachments, onClose }: { card: PublicCard; on?: string; attachments: string[]; onClose: () => void }) {
  return (
    <div className="modal enlarged" role="dialog" aria-label={nameOf(c)} onClick={onClose}>
      <section onClick={(e) => e.stopPropagation()}>
        <div className="big-art">{c.hidden ? <CardBack label={c.label} /> : <CardArt face={c} large flipped={c.flipped} />}</div>
        <div className="big-info">
          <button className="close-big" onClick={onClose}>Close</button>
          {c.hidden ? <><h3>{c.label}</h3><p>Only its owner can see this card.</p></> : <RulesText face={c} />}
          <ul>
            {c.tapped && <li>Tapped</li>}
            {!c.hidden && c.count > 1 && <li>{c.count} of these</li>}
            {c.counters.map((k) => <li key={k.name}>{k.name} counters: {k.n}</li>)}
            {c.attachedTo && <li>Attached to {on ?? 'another card'}</li>}
            {attachments.length > 0 && <li>Attached here: {attachments.join(', ')}</li>}
            {c.note && <li>{c.note}</li>}
          </ul>
          {!c.hidden && c.otherFace && <div className="other-face"><h4>Other side</h4><RulesText face={c.otherFace} /></div>}
        </div>
      </section>
    </div>
  );
}
