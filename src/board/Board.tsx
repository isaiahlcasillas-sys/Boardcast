import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { PublicCard, PublicSnapshot } from '../../shared/snapshot.ts';
import { forgetBoard, isHand, switchTo } from '../device.ts';
import { CardArt, CardBack, RulesText } from '../ui/CardArt.tsx';
import { useFullscreen } from '../ui/fullscreen.ts';
import { keepAwake } from '../ui/wake.ts';
import { Connect } from './Connect.tsx';
import { Mat, membersOf, type MatControl } from './Mat.tsx';
import { explain, sendAction, type Request } from './table.ts';
import { parseLink, Poller, type BoardStatus, type BoardView } from './poll.ts';

/** Matches the length of the "arrive" animation. */
const NEW_MS = 3000;
/** The phone checks in every five seconds while it is awake. */
const PHONE_AWAKE_MS = 9000;
const nameOf = (c: PublicCard) => (c.hidden ? c.label : c.name);
const everyCard = (s: PublicSnapshot) => [...s.battlefield, ...s.pending, ...s.command, ...s.graveyard, ...s.exile, ...s.reveals.map((r) => r.card), ...(s.libraryTop ? [s.libraryTop] : [])];

export function Board() {
  const link = useMemo(() => parseLink(location.hash), []);
  const [view, setView] = useState<BoardView>({ snapshot: null, status: 'connecting', phoneAgeMs: 0, quiet: true, paired: false });
  const [enlarged, setEnlarged] = useState('');
  const [pile, setPile] = useState<'graveyard' | 'exile' | null>(null);
  const [revealHidden, setRevealHidden] = useState('');
  const lockKey = `boardcast-lock:${link?.id}`;
  const [locked, setLockedState] = useState(() => { try { return localStorage.getItem(lockKey) === '1'; } catch { return false; } });
  const [mode, setMode] = useState<'play' | 'select' | 'layout'>('play');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<Record<string, number>>({});
  const [message, setMessage] = useState('');
  const [off, setOff] = useState(false);
  const poller = useRef<Poller | null>(null);
  const mat = useRef<MatControl | null>(null);

  useEffect(() => {
    // A different link pasted into the same tab only changes the part after "#".
    const changed = () => location.reload();
    window.addEventListener('hashchange', changed);
    if (!link) return () => window.removeEventListener('hashchange', changed);
    const p = new Poller(link, setView);
    poller.current = p;
    const resume = () => {
      if (document.visibilityState !== 'visible') return p.pause();
      void p.now();
    };
    resume();
    const sleepy = keepAwake();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      p.stop();
      sleepy();
      window.removeEventListener('hashchange', changed);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, [link]);

  const s = view.snapshot;
  const fresh = useFresh(s, view.quiet);
  const battlefield = useMemo(() => (s ? layOut(s.battlefield) : []), [s]);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(t);
  }, [message]);

  if (!link) return <Connect title="This is the board" />;
  if (!s && view.status === 'invalid') return <Connect title="This board link no longer works" />;
  if (!s && isHand()) {
    return (
      <main className="notice">
        <h1>This device is your hand</h1>
        <p>You opened the board link here, but the board belongs on your other screen.</p>
        <button className="primary" onClick={() => switchTo('hand')}>Back to my hand</button>
        <button onClick={() => switchTo('board')}>Make this device the board</button>
      </main>
    );
  }
  if (!s) {
    const ready = view.paired && view.phoneAgeMs < PHONE_AWAKE_MS;
    return (
      <main className="notice connect">
        <h1>{view.status === 'reconnecting' ? 'Reconnecting to the server…' : ready ? '✓ Connected to your phone' : view.status === 'connecting' ? 'Connecting…' : 'Waiting for your phone'}</h1>
        <p>{ready ? 'Now, on the phone: import your deck and tap Create game. Your battlefield then appears here by itself.' : 'Open Boardcast on the phone that is your hand. This screen connects by itself.'}</p>
        {!ready && <button onClick={() => { forgetBoard(); location.assign('/board'); }}>Show a new code to scan</button>}
      </main>
    );
  }

  const all = everyCard(s);
  const names = new Map(all.map((c) => [c.id, nameOf(c)]));
  const attachments = new Map<string, number>();
  for (const c of s.battlefield) if (c.attachedTo) attachments.set(c.attachedTo, (attachments.get(c.attachedTo) ?? 0) + 1);
  const canControl = !!link.table && !off;
  const controls = canControl && !locked;
  const phoneAwake = view.status === 'live' && view.phoneAgeMs < PHONE_AWAKE_MS;
  const here = new Set(s.battlefield.flatMap(membersOf));
  const selection = picked.filter((id) => here.has(id));

  const setLocked = (on: boolean) => {
    try { if (on) localStorage.setItem(lockKey, '1'); else localStorage.removeItem(lockKey); } catch { /* lasts until reload */ }
    setLockedState(on);
    setMode('play');
    setPicked([]);
  };
  const send = async (request: Request) => {
    // Checked first, so that nobody waits for a phone that is known to be asleep.
    if (!phoneAwake) return setMessage(view.status === 'live' ? 'The phone is asleep, so nothing changed. Wake it and open Boardcast.' : 'Not connected, so nothing changed.');
    setMessage('');
    const ids = request.type === 'untapAll' ? s.battlefield.filter((c) => c.tapped).flatMap(membersOf) : request.cards;
    const mark = (by: number) => setBusy((old) => {
      const next = { ...old };
      for (const id of ids) { next[id] = (next[id] ?? 0) + by; if (next[id] <= 0) delete next[id]; }
      return next;
    });
    mark(1);
    const outcome = await sendAction(link.id, link.table, request);
    if (outcome.status === 'off') { setOff(true); setMode('play'); setPicked([]); }
    if (outcome.status !== 'applied') setMessage(explain(outcome));
    await poller.current?.now();
    mark(-1);
  };
  const touch = (c: PublicCard) => {
    const ids = membersOf(c);
    if (mode === 'select') {
      const chosen = ids.filter((id) => selection.includes(id));
      // Each touch takes one more from a pile; after the last, it starts over.
      const next = ids.findLast((id) => !chosen.includes(id));
      return setPicked(next ? [...selection, next] : selection.filter((id) => !ids.includes(id)));
    }
    if (!controls) return setEnlarged(c.id);
    if (ids.some((id) => busy[id])) return;
    void send({ type: 'tap', cards: ids.slice(-1), tapped: !c.tapped });
  };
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
        <aside className={s.pending.length || s.command.length || s.libraryTop ? '' : 'slim'}>
          {s.pending.length > 0 && <section className="pending"><h2>Pending {s.pending.length > 1 ? `spells (${s.pending.length})` : 'spell'}</h2><Fit items={s.pending} max={210}>{tile}</Fit></section>}
          <section className="command">
            <h2>{s.commanders.length > 1 ? 'Commanders' : 'Commander'}</h2>
            {s.commanders.map((c, i) => <p key={i} className="tax"><b>{c.name}</b><span>{[whereIs(s, c.name), `Next cast +${c.tax}`].filter(Boolean).join(' · ')}</span></p>)}
            {s.command.length > 0 && <Fit items={s.command} max={210}>{tile}</Fit>}
          </section>
          {s.libraryTop && <section className="library-top"><h2>Top of library</h2><Fit items={[s.libraryTop]} max={210}>{tile}</Fit></section>}
        </aside>
        <main>
          <Mat key={link.id} room={link.id} cards={battlefield} arranging={mode === 'layout'} control={mat}>
            {(c) => {
              const ids = membersOf(c);
              return <Tile card={c} fresh={fresh.has(c.id)} on={names.get(c.attachedTo)} attached={attachments.get(c.id) ?? 0} still={mode === 'layout'}
                picked={mode === 'select' ? ids.filter((id) => selection.includes(id)).length : undefined} busy={ids.some((id) => busy[id])}
                hint={controls && mode === 'play' ? (c.tapped ? 'Untap' : 'Tap') : ''} onOpen={() => touch(c)} onRead={controls && mode !== 'layout' ? () => setEnlarged(c.id) : undefined} />;
            }}
          </Mat>
        </main>
      </div>

      <Bar mode={mode} canControl={canControl} locked={locked} off={off} asleep={canControl && !phoneAwake} selected={s.battlefield.filter((c) => membersOf(c).some((id) => selection.includes(id)))}
        count={selection.length} onMode={(m) => { setMode(m); setPicked([]); }} onLock={setLocked}
        onWhole={() => setPicked(s.battlefield.filter((c) => membersOf(c).some((id) => selection.includes(id))).flatMap(membersOf))}
        onTap={(tapped) => { void send({ type: 'tap', cards: selection, tapped }); setPicked([]); }}
        onCounter={(name, delta) => void send({ type: 'counter', cards: selection, name, delta })}
        onUntapAll={() => void send({ type: 'untapAll' })} onFit={() => mat.current?.fit()} onReset={() => mat.current?.reset()} />
      {message && <div className="board-message" role="alert">{message}<button onClick={() => setMessage('')}>OK</button></div>}
      {(big || pile) && s.pending.some((c) => fresh.has(c.id)) && <div className="cast-banner" role="status">Just cast: {nameOf(s.pending[s.pending.length - 1])}</div>}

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

/** Permanents first, then lands; anything attached follows its target. */
function layOut(cards: PublicCard[]): PublicCard[] {
  const lands = cards.filter((c) => !c.hidden && c.kind === 'land');
  return [...arrange(cards.filter((c) => !lands.includes(c))), ...lands];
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

function Tile({ card: c, fresh, on, attached, onOpen, onRead, picked, busy = false, hint = '', still = false }: {
  card: PublicCard; fresh: boolean; on?: string; attached: number; onOpen: () => void;
  /** With table controls, touching a card acts on it, so reading gets its own button. */
  onRead?: () => void; picked?: number; busy?: boolean; hint?: string; still?: boolean;
}) {
  const name = nameOf(c);
  const count = c.hidden ? 1 : c.count;
  return (
    <div className={`btile ${!c.hidden && !c.image ? 'plain' : ''} ${c.tapped ? 'tapped' : ''} ${fresh ? 'fresh' : ''} ${picked ? 'picked' : ''} ${busy ? 'busy' : ''} ${!c.hidden && c.tag === 'commander' ? 'commander' : ''}`} data-card={name} data-tapped={c.tapped}>
      <button className="bmain" onClick={still ? undefined : onOpen} tabIndex={still ? -1 : undefined} aria-pressed={picked === undefined ? undefined : picked > 0}
        aria-label={`${hint ? `${hint}${count > 1 ? ' 1' : ''} ` : ''}${name}${count > 1 ? ` ×${count}` : ''}${c.tapped ? ', tapped' : ''}`}>
        <span className="btitle">{name}{count > 1 && <em>×{count}</em>}</span>
        <span className="bart">{c.hidden ? <CardBack label="Face-down" /> : <CardArt face={c} flipped={c.flipped} />}</span>
        <span className="badges">
          {busy && <em className="sending">Sending…</em>}
          {!!picked && <em className="chosen">{count > 1 ? `${picked} of ${count}` : 'Selected'}</em>}
          {c.tapped && <em className="tap">Tapped</em>}
          {c.counters.map((k) => <em key={k.name} className="counter">{k.name} ×{k.n}</em>)}
          {!c.hidden && c.tag && c.tag !== 'borrowed' && c.tag !== 'commander' && <em>{c.tag}</em>}
          {c.attachedTo && <em>on {on ?? 'another card'}</em>}
          {attached > 0 && <em>{attached} attached</em>}
          {c.note && <em className="note">{c.note}</em>}
        </span>
      </button>
      {onRead && <button className="read" aria-label={`Read ${name}`} onClick={onRead}>Read</button>}
    </div>
  );
}

const COUNTERS = ['+1/+1', '-1/-1', 'loyalty', 'charge', 'shield', 'stun'];

function Bar({ mode, canControl, locked, off, asleep, selected, count, onMode, onLock, onWhole, onTap, onCounter, onUntapAll, onFit, onReset }: {
  mode: 'play' | 'select' | 'layout'; canControl: boolean; locked: boolean; off: boolean; asleep: boolean; selected: PublicCard[]; count: number;
  onMode: (m: 'play' | 'select' | 'layout') => void; onLock: (on: boolean) => void; onWhole: () => void; onTap: (tapped: boolean) => void;
  onCounter: (name: string, delta: number) => void; onUntapAll: () => void; onFit: () => void; onReset: () => void;
}) {
  const [chosen, setChosen] = useState('');
  const present = [...new Set(selected.flatMap((c) => c.counters.map((k) => k.name)))];
  const usual = present[0] ?? (selected.length && !selected.every((c) => c.hidden || c.kind === 'creature') ? 'charge' : '+1/+1');
  const names = [...new Set([...COUNTERS, ...present])];
  const counter = chosen && names.includes(chosen) ? chosen : usual;
  useEffect(() => { if (!count) setChosen(''); }, [count]);
  const layout = <button onClick={() => onMode('layout')}>Layout</button>;
  const full = useFullscreen();
  const fullscreen = full.possible && <button onClick={() => void full.toggle()}>{full.on ? 'Exit full screen' : 'Full screen'}</button>;

  if (mode === 'layout') {
    return (
      <nav className="bar" aria-label="Layout">
        <p>Drag cards where you want them. Nothing taps while you do.</p>
        <button onClick={onFit}>Fit board</button><button onClick={onReset}>Reset layout</button><button className="primary" onClick={() => onMode('play')}>Done</button>
      </nav>
    );
  }
  if (!canControl) return <nav className="bar" aria-label="Table"><p>{off ? 'Table controls are off. Scan a new code from the phone to turn them on.' : 'View only. Touch a card to read it.'}</p>{layout}{fullscreen}</nav>;
  if (locked) return <nav className="bar locked" aria-label="Table"><p><b>Board locked.</b> Touch a card to read it.</p>{fullscreen}<HoldButton onHeld={() => onLock(false)}>Hold to unlock</HoldButton></nav>;
  if (mode === 'select') {
    return (
      <nav className="bar" aria-label="Selection">
        <b role="status">{count} selected</b>
        <button className="primary" disabled={!count} onClick={() => onTap(true)}>Tap</button>
        <button className="primary" disabled={!count} onClick={() => onTap(false)}>Untap</button>
        <span className="counter-tools">
          <button aria-label={`Remove one ${counter} counter`} disabled={!count} onClick={() => onCounter(counter, -1)}>−</button>
          <select aria-label="Counter type" value={counter} disabled={!count} onChange={(e) => setChosen(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>
          <button aria-label={`Add one ${counter} counter`} disabled={!count} onClick={() => onCounter(counter, 1)}>+</button>
        </span>
        {selected.some((c) => !c.hidden && c.count > 1) && <button onClick={onWhole}>Whole piles</button>}
        <i />
        <button onClick={() => onMode('play')}>Done</button>
      </nav>
    );
  }
  return (
    <nav className="bar" aria-label="Table">
      <button onClick={() => onMode('select')}>Select cards</button>
      <button onClick={onUntapAll}>Untap all</button>
      {layout}
      <p className={asleep ? 'asleep' : ''} role="status">{asleep ? 'Phone asleep. Wake it to use the controls.' : 'Touch a card to tap or untap it.'}</p>
      {fullscreen}
      <button className="lock" onClick={() => onLock(true)}>Lock board</button>
    </nav>
  );
}

/** A deliberate press, so a locked board isn't unlocked by a stray touch. */
function HoldButton({ onHeld, children }: { onHeld: () => void; children: React.ReactNode }) {
  const [held, setHeld] = useState(false);
  const done = useRef(onHeld);
  done.current = onHeld;
  useEffect(() => {
    if (!held) return;
    const t = setTimeout(() => done.current(), 900);
    return () => clearTimeout(t);
  }, [held]);
  const stop = () => setHeld(false);
  return (
    <button className={`hold ${held ? 'held' : ''}`} onPointerDown={() => setHeld(true)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === 'Enter') setHeld(true); }} onKeyUp={stop}>{children}</button>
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
