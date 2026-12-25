import { moxfieldUrl } from '../../shared/moxfield.ts';
import { isTablet, useAsBoard } from '../device.ts';
import { useState } from 'react';
import { createTokens, defOf, draw, mill, shuffleLibrary, TOKEN_PRESETS } from '../game/engine.ts';
import { lookup } from '../game/scryfall.ts';
import type { CardDef, Destination } from '../game/types.ts';
import { Sheet, Stepper, Toggle } from '../ui/Sheet.tsx';
import { store, useStore } from './store.ts';

export function LibrarySheet({ onClose, onSearch, onLook }: { onClose: () => void; onSearch: () => void; onLook: (n: number) => void }) {
  const { session } = useStore();
  const size = session.game!.zones.library.length;
  const [n, setN] = useState(1);
  const many = Math.min(n, size);
  const cards = many === 1 ? '1 card' : `${many} cards`;
  const top = (label: string, dest: Destination) => { store.act(label, (d) => mill(d, many, dest)); store.toast(`${label[0].toUpperCase()}${label.slice(1)}`); onClose(); };
  return (
    <Sheet title={`Library, ${size} cards`} onClose={onClose}>
      <Stepper label="Number of cards" value={many} min={1} max={Math.max(1, size)} onChange={setN} />
      <div className="options presets">{[1, 2, 3, 4, 5, 7, 10].map((x) => <button key={x} aria-label={`${x} cards`} aria-pressed={many === x} onClick={() => setN(x)}>{x}</button>)}</div>
      <button className="primary" disabled={!size} onClick={() => { store.act(`draw ${cards}`, (d) => draw(d, many)); store.toast(`Drew ${cards}`); onClose(); }}>Draw {cards}</button>
      <button disabled={!size} onClick={() => onLook(many)}>Look at top {many} privately</button>
      <button disabled={!size} onClick={() => top(`mill ${cards}`, { zone: 'graveyard' })}>Mill {cards}</button>
      <button disabled={!size} onClick={() => top(`exile top ${cards}`, { zone: 'exile' })}>Exile top {many} face-up</button>
      <button disabled={!size} onClick={() => top(`exile top ${cards} face-down`, { zone: 'exile', faceDown: true })}>Exile top {many} face-down</button>
      <button disabled={!size} onClick={() => { store.reveal(session.game!.zones.library.slice(0, many)); onClose(); }}>Reveal top {many} on iPad</button>
      <h3>Whole library</h3>
      <button onClick={onSearch}>Search library</button>
      <button onClick={() => { store.act('shuffle library', (d) => shuffleLibrary(d)); store.toast('Library shuffled'); onClose(); }}>Shuffle</button>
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
      {isTablet() && <button onClick={useAsBoard}>Use this device as the board</button>}
      <h3>Last actions</h3>
      <p className="hint">Private to this phone. Undo goes back one at a time.</p>
      <ol className="lines">{session.history.slice(-10).reverse().map((h, i) => <li key={i}>{h.label}</li>)}</ol>
    </Sheet>
  );
}
