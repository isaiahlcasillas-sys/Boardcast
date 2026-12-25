import { moxfieldUrl } from '../../shared/moxfield.ts';
import { switchTo } from '../device.ts';
import { useState } from 'react';
import { createTokens, defOf, manaValue, move, shuffleLibrary, TOKEN_PRESETS } from '../game/engine.ts';
import { lookup } from '../game/scryfall.ts';
import type { CardDef, Destination } from '../game/types.ts';
import { Sheet, Stepper, Toggle } from '../ui/Sheet.tsx';
import { cascade, discover, untilType, type DigSpec } from './Library.tsx';
import { store, useStore } from './store.ts';

const MOVE_TO: [string, Destination][] = [
  ['Hand', { zone: 'hand' }], ['Graveyard', { zone: 'graveyard' }], ['Exile', { zone: 'exile' }], ['Exile, face-down', { zone: 'exile', faceDown: true }],
  ['Battlefield', { zone: 'battlefield' }], ['Battlefield, tapped', { zone: 'battlefield', tapped: true }], ['Battlefield, face-down', { zone: 'battlefield', faceDown: true }],
  ['Top of library', { zone: 'library', at: 'top' }], ['Bottom of library', { zone: 'library', at: 'bottom' }], ['Bottom, random order', { zone: 'library', at: 'bottom-random' }],
];
const UNTIL = ['Land', 'Basic land', 'Nonland', 'Creature', 'Artifact', 'Enchantment', 'Instant or sorcery', 'Planeswalker', 'Permanent'];

export function LibrarySheet({ onClose, onSearch, onLook, onSift, onDig }: {
  onClose: () => void; onSearch: () => void; onLook: (n: number, bottom: boolean) => void; onSift: (kind: 'scry' | 'surveil', n: number) => void; onDig: (spec: DigSpec) => void;
}) {
  const { session } = useStore();
  const g = session.game!;
  const { library, pending } = g.zones;
  const size = library.length;
  const [n, setN] = useState(1);
  const [bottom, setBottom] = useState(false);
  const [panel, setPanel] = useState<'move' | 'cascade' | 'until' | null>(null);
  const [value, setValue] = useState(() => { const spell = pending.at(-1); return spell ? manaValue(defOf(g, spell)) : 3; });
  const [type, setType] = useState('');
  const many = Math.min(n, size);
  const cards = many === 1 ? '1 card' : `${many} cards`;
  const end = bottom ? 'bottom' : 'top';
  /** From the bottom, the bottommost card goes first. */
  const chosen = bottom ? library.slice(size - many).reverse() : library.slice(0, many);
  const send = (label: string, dest: Destination) => {
    // Staying in the library, they keep their order.
    const iids = dest.zone === 'library' ? library.filter((i) => chosen.includes(i)) : chosen;
    store.act(label, (d) => move(d, iids, dest));
    store.toast(`${label[0].toUpperCase()}${label.slice(1)}`);
    onClose();
  };
  const unknown = library.filter((i) => defOf(g, i).textOnly).length;
  const warning = unknown > 0 && <p className="panel warn">{unknown} text {unknown === 1 ? 'card has' : 'cards have'} no type or cost, so {unknown === 1 ? 'it' : 'they'} will be passed over. You can fetch card data from the game menu first.</p>;

  if (panel === 'move') {
    return (
      <Sheet title={`Move ${end} ${cards} to…`} onClose={onClose}>
        <p className="hint">Without looking at {many === 1 ? 'it' : 'them'} first.</p>
        <div className="options">{MOVE_TO.filter(([, d]) => !(d.zone === 'library' && d.at === end)).map(([label, dest]) => (
          <button key={label} onClick={() => send(`move ${end} ${cards} to ${label.toLowerCase()}`, dest)}>{label}</button>
        ))}</div>
        <button onClick={() => setPanel(null)}>Back</button>
      </Sheet>
    );
  }
  if (panel === 'cascade') {
    return (
      <Sheet title="Cascade or discover" onClose={onClose}>
        <Stepper label="Mana value" value={value} max={99} onChange={setValue} />
        {warning}
        <button className="primary" onClick={() => onDig(cascade(value))}>Cascade: nonland under {value}</button>
        <button className="primary" onClick={() => onDig(discover(value))}>Discover {value}: nonland {value} or less</button>
        <p className="hint">For cascade, use the mana value of the spell you cast. Cards are revealed on the iPad until one fits.</p>
        <button onClick={() => setPanel(null)}>Back</button>
      </Sheet>
    );
  }
  if (panel === 'until') {
    return (
      <Sheet title="Reveal until…" onClose={onClose}>
        {warning}
        <div className="options">{UNTIL.map((t) => <button key={t} onClick={() => onDig(untilType(t))}>{t}</button>)}</div>
        <div className="row">
          <input aria-label="Other type" placeholder="Other type, like Goblin" value={type} maxLength={30} autoCorrect="off" onChange={(e) => setType(e.target.value)} />
          <button disabled={!type.trim()} onClick={() => onDig(untilType(type.trim()))}>Reveal</button>
        </div>
        <button onClick={() => setPanel(null)}>Back</button>
      </Sheet>
    );
  }
  return (
    <Sheet title={`Library, ${size} cards`} onClose={onClose}>
      <div className="row"><button aria-pressed={!bottom} onClick={() => setBottom(false)}>From the top</button><button aria-pressed={bottom} onClick={() => setBottom(true)}>From the bottom</button></div>
      <Stepper label="Number of cards" value={many} min={1} max={Math.max(1, size)} onChange={setN} />
      <div className="options presets">{[1, 2, 3, 4, 5, 7, 10].map((x) => <button key={x} aria-label={`${x} cards`} aria-pressed={many === x} onClick={() => setN(x)}>{x}</button>)}</div>
      <button className="primary" disabled={!size} onClick={() => { store.act(`draw ${cards}${bottom ? ' from the bottom' : ''}`, (d) => move(d, chosen, { zone: 'hand' })); store.toast(`Drew ${cards}`); onClose(); }}>Draw {cards}{bottom && ' from the bottom'}</button>
      <div className="options">
        {!bottom && <button disabled={!size} onClick={() => onSift('scry', many)}>Scry {many}</button>}
        {!bottom && <button disabled={!size} onClick={() => onSift('surveil', many)}>Surveil {many}</button>}
        <button disabled={!size} onClick={() => onLook(many, bottom)}>Look at {end} {many}</button>
        <button disabled={!size} onClick={() => send(`mill ${cards}${bottom ? ' from the bottom' : ''}`, { zone: 'graveyard' })}>Mill {many}</button>
        <button disabled={!size} onClick={() => { store.reveal(chosen); onClose(); }}>Reveal {end} {many} on iPad</button>
        <button disabled={!size} onClick={() => setPanel('move')}>Move {end} {many} to…</button>
      </div>
      <h3>Reveal until</h3>
      <div className="options">
        <button disabled={!size} onClick={() => setPanel('cascade')}>Cascade / Discover…</button>
        <button disabled={!size} onClick={() => setPanel('until')}>Card of a type…</button>
      </div>
      <h3>Keep top card visible</h3>
      <div className="options three">{([['', 'Off'], ['me', 'Only me'], ['all', 'Everyone']] as const).map(([v, label]) => <button key={v} aria-pressed={session.topCard === v} onClick={() => store.setTopCard(v)}>{label}</button>)}</div>
      <h3>Whole library</h3>
      <div className="options">
        <button onClick={onSearch}>Search library</button>
        <button onClick={() => { store.act('shuffle library', (d) => shuffleLibrary(d)); store.toast('Library shuffled'); onClose(); }}>Shuffle</button>
      </div>
    </Sheet>
  );
}

export function LifeSheet({ onClose }: { onClose: () => void }) {
  const g = useStore().session.game!;
  const [source, setSource] = useState('');
  const [note, setNote] = useState(g.note);
  const life = (by: number) => store.act('life change', (d) => { d.life += by; }, 'life');
  return (
    <Sheet title="Life and counters" onClose={onClose}>
      <output className="big-life" aria-label="Life total">{g.life}</output>
      <div className="row">{[-10, -5, -1, 1, 5, 10].map((n) => <button key={n} aria-label={`${n > 0 ? 'Gain' : 'Lose'} ${Math.abs(n)}`} onClick={() => life(n)}>{n > 0 ? `+${n}` : `−${-n}`}</button>)}</div>
      <Stepper label="Poison" value={g.poison} onChange={(v) => store.act('poison', (d) => { d.poison = v; })} />
      <Stepper label="Turn" value={g.turn} min={1} onChange={(v) => store.act('turn marker', (d) => { d.turn = v; })} />
      <h3>Commander casts</h3>
      {Object.keys(g.casts).map((iid) => (
        <Stepper key={iid} label={`${defOf(g, iid).faces[0].name} (tax ${2 * g.casts[iid]})`} value={g.casts[iid]} onChange={(v) => store.act('commander cast count', (d) => { d.casts[iid] = v; })} />
      ))}
      <h3>Commander damage taken</h3>
      <p className="hint">This doesn’t change your life total.</p>
      {g.damage.map((x, i) => <Stepper key={x.source} label={x.source} value={x.amount} onChange={(v) => store.act('commander damage', (d) => { d.damage[i].amount = v; })} />)}
      <div className="row">
        <input aria-label="Commander name" placeholder="Commander or player" maxLength={60} value={source} onChange={(e) => setSource(e.target.value)} />
        <button disabled={!source.trim() || g.damage.some((d) => d.source === source.trim())} onClick={() => { store.act('add commander damage source', (d) => { d.damage.push({ source: source.trim(), amount: 0 }); }); setSource(''); }}>Add</button>
      </div>
      <h3>Public note on the board</h3>
      <div className="row"><input aria-label="Board note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /><button onClick={() => store.act('board note', (d) => { d.note = note.trim(); })}>Save</button></div>
    </Sheet>
  );
}

export function TokenSheet({ onClose }: { onClose: () => void }) {
  const [qty, setQty] = useState(1);
  const [tapped, setTapped] = useState(false);
  const [name, setName] = useState('');
  const [pt, setPt] = useState('1/1');
  const [text, setText] = useState('');
  const [borrowed, setBorrowed] = useState('');
  const [owner, setOwner] = useState('');
  const make = (spec: Parameters<typeof createTokens>[1], n = qty, t = tapped) => {
    store.act(`create ${n} ${spec.name}`, (d) => createTokens(d, spec, n, t));
    store.toast(`Created ${n} ${spec.name}`);
    onClose();
  };
  return (
    <Sheet title="Create tokens" onClose={onClose}>
      <Stepper label="How many" value={qty} min={1} max={200} onChange={setQty} />
      <Toggle label="Enter tapped" on={tapped} onChange={setTapped} />
      <div className="row">{TOKEN_PRESETS.map((t) => <button key={t.name} className="primary" onClick={() => make(t)}>{t.name}</button>)}</div>
      <h3>Creature or custom token</h3>
      <div className="row">
        <input aria-label="Token name" placeholder="Name, like Soldier" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Power and toughness" className="short" placeholder="1/1" maxLength={12} value={pt} onChange={(e) => setPt(e.target.value)} />
      </div>
      <input aria-label="Token rules text" placeholder="Abilities (optional)" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      <p className="hint">Clear power and toughness for a noncreature token.</p>
      <button className="primary" disabled={!name.trim()} onClick={() => make({ name, pt: pt.trim(), text, typeLine: pt.trim() ? `Token Creature — ${name.trim()}` : 'Token' })}>Create {qty} {name.trim() || 'token'}</button>
      <h3>Opponent’s card I control</h3>
      <p className="hint">A marker for the board, such as something Eriette took. The real card stays on the table.</p>
      <div className="row">
        <input aria-label="Card name" placeholder="Sol Ring" maxLength={100} value={borrowed} onChange={(e) => setBorrowed(e.target.value)} />
        <input aria-label="Owner" placeholder="Owner, like Alex" maxLength={40} value={owner} onChange={(e) => setOwner(e.target.value)} />
      </div>
      <button disabled={!borrowed.trim()} onClick={() => make({ name: borrowed, typeLine: 'Controlled permanent', virtual: 'borrowed', note: owner.trim() ? `${owner.trim()}’s card` : 'Opponent’s card' }, 1)}>Add marker</button>
    </Sheet>
  );
}

export function MenuSheet({ onClose }: { onClose: () => void }) {
  const { session } = useStore();
  const [asking, setAsking] = useState<'restart' | 'leave' | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = Object.values(session.game!.defs).filter((d) => d.textOnly);
  const refresh = async () => {
    setBusy(true);
    const r = await lookup(missing.map((d, id) => ({ id, name: d.name, set: '', number: '' })));
    setBusy(false);
    if (r.defs.size) store.replaceDefs(new Map<string, CardDef>([...r.defs].map(([i, d]) => [missing[i].key, d])));
    store.toast(r.offline ? 'Scryfall still can’t be reached' : `Updated ${r.defs.size} of ${missing.length} text cards`);
  };
  if (asking) {
    return (
      <Sheet title={asking === 'restart' ? 'Start a new game?' : 'Change deck?'} onClose={onClose}>
        <p>This ends the current game and clears its undo history. The iPad link stays the same.</p>
        <button className="danger" onClick={() => { if (asking === 'restart') store.newGame(session.deck); else store.leaveGame(); onClose(); }}>{asking === 'restart' ? 'Shuffle up a new game' : 'End game and change deck'}</button>
        <button onClick={onClose}>Keep playing</button>
      </Sheet>
    );
  }
  return (
    <Sheet title="Game menu" onClose={onClose}>
      <Toggle label="Group identical lands and tokens" on={session.grouped} onChange={(v) => store.setGrouped(v)} />
      {missing.length > 0 && <button disabled={busy} onClick={() => void refresh()}>{busy ? 'Looking up…' : `Fetch data for ${missing.length} text ${missing.length === 1 ? 'card' : 'cards'}`}</button>}
      <button onClick={() => setAsking('restart')}>New game, same deck…</button>
      <button onClick={() => setAsking('leave')}>Change deck…</button>
      {session.source.moxfield && <a className="button" href={moxfieldUrl(session.source.moxfield)} target="_blank" rel="noreferrer">Open deck in Moxfield</a>}
      <button onClick={() => switchTo('board')}>Use this device as the board</button>
      <h3>Last actions</h3>
      <p className="hint">Private to this phone. Undo goes back one at a time.</p>
      <ol className="lines">{session.history.slice(-10).reverse().map((h, i) => <li key={i}>{h.label}</li>)}</ol>
    </Sheet>
  );
}
