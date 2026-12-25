import { useState } from 'react';
import {
  addCounters, attach, cast, createCopies, faceOf, isLand, isPermanent, move, reorderBottom, reorderTop, setFaceDown, setNote, setTapped,
  shuffleLibrary, taxFor, transform, usualZone, zoneOf,
} from '../game/engine.ts';
import { displayName } from '../game/project.ts';
import type { Destination, Game, Zone } from '../game/types.ts';
import { CardArt, RulesText } from '../ui/CardArt.tsx';
import { Sheet, Stepper, Toggle } from '../ui/Sheet.tsx';
import { store, useStore } from './store.ts';

interface Action { label: string; verb: string; run: (g: Game, iids: string[]) => void; main?: boolean }
const PLACE: [string, string, Destination][] = [
  ['Hand', 'to hand', { zone: 'hand' }],
  ['Battlefield', 'to the battlefield', { zone: 'battlefield' }],
  ['Battlefield, tapped', 'to the battlefield tapped', { zone: 'battlefield', tapped: true }],
  ['Battlefield, face-down', 'to the battlefield face-down', { zone: 'battlefield', faceDown: true }],
  ['Graveyard', 'to the graveyard', { zone: 'graveyard' }],
  ['Exile', 'to exile', { zone: 'exile' }],
  ['Exile, face-down', 'to exile face-down', { zone: 'exile', faceDown: true }],
  ['Top of library', 'to the top of the library', { zone: 'library', at: 'top' }],
  ['Bottom of library', 'to the bottom of the library', { zone: 'library', at: 'bottom' }],
  ['Bottom, random order', 'to the bottom in a random order', { zone: 'library', at: 'bottom-random' }],
  ['Command zone', 'to the command zone', { zone: 'command' }],
];
const placeLabel = (from: Zone, label: string, to: Zone) => {
  if (to === 'graveyard') return from === 'hand' ? 'Discard' : from === 'battlefield' ? 'Graveyard (sacrifice, destroy)' : from === 'pending' ? 'Graveyard (countered)' : label;
  if (to === 'hand' && from === 'battlefield') return 'Hand (bounce)';
  return label;
};

/**
 * Every action for one card, a pile, or a selection. `order` is the rearranged top of the
 * library, committed together with the move so that a single undo restores both.
 */
export function CardSheet({ iids: all, pile = false, order, fromBottom = false, onClose, onDone }: {
  iids: string[]; pile?: boolean; order?: string[]; fromBottom?: boolean; onClose: () => void; onDone: (moved?: boolean, shuffled?: boolean) => void;
}) {
  const { session } = useStore();
  const g = session.game!;
  const present = all.filter((iid) => g.cards[iid]);
  const [howMany, setHowMany] = useState(1);
  const [thenShuffle, setThenShuffle] = useState(false);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [panel, setPanel] = useState<'counters' | 'attach' | 'copy' | null>(null);
  const [note, setNoteText] = useState(present[0] ? g.cards[present[0]].note : '');
  const [counterName, setCounterName] = useState('');
  const [copies, setCopies] = useState(1);
  if (!present.length) return null;

  const iids = pile && present.length > 1 ? present.slice(-Math.min(howMany, present.length)) : present;
  const n = iids.length;
  const first = iids[0];
  const c = g.cards[first];
  const zone = zoneOf(g, first);
  const f = faceOf(g, first);
  const def = g.defs[c.def];
  const back = def.faces.length > 1 ? def.faces[1] : null;
  const what = n === 1 ? f.name : `${n} cards`;
  const single = n === 1;
  const inPlay = zone === 'battlefield';

  const commit = (a: Action) => {
    store.act(a.verb, (d) => {
      if (order) (fromBottom ? reorderBottom : reorderTop)(d, order);
      a.run(d, iids);
      if (thenShuffle) shuffleLibrary(d);
    });
    store.toast(`${a.verb[0].toUpperCase()}${a.verb.slice(1)}${thenShuffle ? ', then shuffled' : ''}`);
    onDone(true, thenShuffle);
  };
  const press = (a: Action) => (single ? commit(a) : setConfirm(a));
  const act = (label: string, run: (d: Game) => void, done = true) => { store.act(label, run); if (done) onDone(); };

  const main: Action[] = [];
  if (zone === 'pending') {
    const to = usualZone(g, first);
    main.push({ label: single ? `Resolve to the ${to}` : 'Resolve each normally', verb: `resolve ${what}`, run: (d, x) => x.forEach((i) => move(d, [i], { zone: usualZone(d, i) })) });
  } else if (!inPlay && c.virtual === '') {
    const canCast = single && f.typeLine !== 'Land' && (!isLand(f) || /\/\//.test(f.typeLine));
    const tax = zone === 'command' && c.commander ? taxFor(g, first) : 0;
    if (single && isLand(f)) {
      main.push({ label: 'Play land', verb: `play ${what}`, run: (d, x) => move(d, x, { zone: 'battlefield' }) });
      main.push({ label: 'Play land tapped', verb: `play ${what} tapped`, run: (d, x) => move(d, x, { zone: 'battlefield', tapped: true }) });
    }
    if (canCast) main.push({ label: tax ? `Cast (+${tax} commander tax)` : 'Cast', verb: `cast ${what}`, run: (d, x) => cast(d, x) });
    if (single && back && !def.flipLayout) {
      main.push(isLand(back)
        ? { label: `Play ${back.name}`, verb: `play ${back.name}`, run: (d, x) => move(d, x, { zone: 'battlefield', face: 1 }) }
        : { label: `Cast ${back.name}`, verb: `cast ${back.name}`, run: (d, x) => cast(d, x, { face: 1 }) });
      if (isLand(back)) main.push({ label: `Play ${back.name} tapped`, verb: `play ${back.name} tapped`, run: (d, x) => move(d, x, { zone: 'battlefield', face: 1, tapped: true }) });
    }
  }
  const moves: Action[] = PLACE
    .filter(([, , to]) => (to.zone !== zone || zone === 'library') && !(to.zone === 'command' && !iids.some((i) => g.cards[i].commander)))
    .filter(([, , to]) => !(to.zone === 'battlefield' && zone === 'pending' && to.faceDown))
    .map(([label, phrase, to]) => ({ label: placeLabel(zone, label, to.zone), verb: `move ${what} ${phrase}`, run: (d, x) => move(d, x, to) }));
  if (zone !== 'pending' && !inPlay && single && !isLand(f)) moves.push({ label: 'Cast face-down', verb: `cast ${what} face-down`, run: (d, x) => cast(d, x, { faceDown: true }) });

  if (confirm) {
    return (
      <Sheet title={`${n} cards selected`} onClose={onClose}>
        <p className="confirm-text">{confirm.verb[0].toUpperCase() + confirm.verb.slice(1)}{thenShuffle ? ', then shuffle' : ''}?</p>
        <ol className="lines">{iids.map((i) => <li key={i}>{displayName(g, i)}</li>)}</ol>
        <button className="primary" onClick={() => commit(confirm)}>Confirm: {confirm.label}, {n} cards</button>
        <button onClick={() => setConfirm(null)}>Back</button>
      </Sheet>
    );
  }
  if (panel === 'attach') {
    const targets = g.zones.battlefield.filter((i) => !iids.includes(i));
    return (
      <Sheet title={`Attach ${what} to…`} onClose={onClose}>
        <p className="hint">For a card you don’t control, go back and use the public note, such as “on Alex’s Sol Ring”.</p>
        <button onClick={() => act(`detach ${what}`, (d) => attach(d, iids, ''))}>Nothing (detach)</button>
        {targets.map((t) => <button key={t} onClick={() => act(`attach ${what}`, (d) => attach(d, iids, t))}>{displayName(g, t)}{g.cards[t].note && ` (${g.cards[t].note})`}</button>)}
        <button onClick={() => setPanel(null)}>Back</button>
      </Sheet>
    );
  }
  if (panel === 'counters') {
    const names = [...new Set(['+1/+1', '-1/-1', 'loyalty', 'charge', ...iids.flatMap((i) => Object.keys(g.cards[i].counters))])];
    return (
      <Sheet title={`Counters on ${what}`} onClose={onDone.bind(null, false)}>
        {!single && <p className="hint">Each press changes all {n} selected cards.</p>}
        {names.map((name) => (
          <Stepper key={name} label={name} value={g.cards[first].counters[name] ?? 0} max={99999}
            onChange={(v) => store.act(`${name} counters on ${what}`, (d) => addCounters(d, iids, name, v - (g.cards[first].counters[name] ?? 0)))} />
        ))}
        <div className="row">
          <input aria-label="Other counter name" placeholder="Other counter" value={counterName} maxLength={40} onChange={(e) => setCounterName(e.target.value)} />
          <button disabled={!counterName.trim()} onClick={() => { store.act(`${counterName} counter on ${what}`, (d) => addCounters(d, iids, counterName, 1)); setCounterName(''); }}>Add</button>
        </div>
        <button className="primary" onClick={() => onDone()}>Done</button>
      </Sheet>
    );
  }

  const canReveal = zone === 'hand' || zone === 'library' || iids.some((i) => g.cards[i].faceDown);
  return (
    <Sheet title={single ? f.name : `${n} cards selected`} onClose={onClose}>
      {pile && present.length > 1 && <Stepper label={`How many of ${present.length}`} value={Math.min(howMany, present.length)} min={1} max={present.length} onChange={setHowMany} />}
      {inPlay && (
        <div className="row">
          <button className="primary" onClick={() => act(`tap ${what}`, (d) => setTapped(d, iids, true))}>Tap</button>
          <button className="primary" onClick={() => act(`untap ${what}`, (d) => setTapped(d, iids, false))}>Untap</button>
          <button onClick={() => setPanel('counters')}>Counters</button>
        </div>
      )}
      {main.map((a, i) => <button key={a.label} className={i === 0 ? 'primary' : ''} onClick={() => press(a)}>{a.label}</button>)}
      {inPlay && single && def.faces.length > 1 && <button onClick={() => act(`transform ${what}`, (d) => transform(d, iids))}>{def.flipLayout ? 'Flip' : 'Transform'} to {def.faces[1 - c.face].name}</button>}
      {canReveal && <button onClick={() => { store.reveal(iids); store.toast(`Showing ${what} to everyone`); onDone(); }}>Reveal {single ? '' : `${n} cards `}on iPad</button>}
      {(inPlay || zone === 'exile') && (iids.every((i) => g.cards[i].faceDown)
        ? <button onClick={() => act(`turn ${what} face-up`, (d) => setFaceDown(d, iids, false))}>Turn face-up for everyone</button>
        : <button onClick={() => act(`turn ${what} face-down`, (d) => setFaceDown(d, iids, true))}>Turn face-down</button>)}

      <h3>Move</h3>
      {!single && <p className="hint">Order matters in the library: number 1 ends up nearest the top.</p>}
      <Toggle label="Then shuffle library" on={thenShuffle} onChange={setThenShuffle} />
      <div className="options">{moves.map((a) => <button key={a.label} onClick={() => press(a)}>{a.label}</button>)}</div>

      {(inPlay || zone === 'pending' || zone === 'exile') && (
        <>
          <h3>Public note</h3>
          <div className="row">
            <input aria-label="Public note" value={note} maxLength={200} placeholder="Aura on Alex’s Sol Ring" onChange={(e) => setNoteText(e.target.value)} />
            <button onClick={() => act(`note on ${what}`, (d) => setNote(d, iids, note))}>Save</button>
          </div>
          {iids.some((i) => g.cards[i].faceDown) && <p className="hint">Everyone can read this note, so don’t name the hidden card.</p>}
        </>
      )}
      {(inPlay || zone === 'pending') && (
        <>
          <h3>More</h3>
          {inPlay && <button onClick={() => setPanel('attach')}>Attach to…</button>}
          {single && !c.faceDown && (
            <>
              <Stepper label="Copies" value={copies} min={1} max={50} onChange={setCopies} />
              <button onClick={() => act(`copy ${what}`, (d) => createCopies(d, first, copies))}>Create {copies} token {copies === 1 ? 'copy' : 'copies'}</button>
            </>
          )}
        </>
      )}
      {single && <div className="detail"><CardArt face={f} large flipped={def.flipLayout && c.face === 1} /><RulesText face={f} />{back && <RulesText face={def.faces[1 - c.face]} />}</div>}
      {single && !isPermanent(f) && zone === 'pending' && <p className="hint">Resolving sends this to the graveyard. Use Move for flashback, adventures, or buyback.</p>}
    </Sheet>
  );
}
