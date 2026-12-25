import { useMemo, useState } from 'react';
import { defOf, digUntil, faceOf, finishDig, isLand, isPermanent, libraryType, manaValue, reorderBottom, reorderTop, shuffleLibrary, sift, type RestTo } from '../game/engine.ts';
import type { CardDef, Destination, Game } from '../game/types.ts';
import { Symbols } from '../ui/CardArt.tsx';
import { CardSheet } from './CardSheet.tsx';
import { store, useStore } from './store.ts';
import { normalize } from '../game/scryfall.ts';

export const FILTERS: [string, RegExp][] = [
  ['Basic land', /Basic.*Land/], ['Land', /Land/], ['Creature', /Creature/], ['Artifact', /Artifact/],
  ['Enchantment', /Enchantment/], ['Instant', /Instant/], ['Sorcery', /Sorcery/], ['Planeswalker', /Planeswalker/],
];

/** Alphabetical and grouped by card, so the list says nothing about the library's order. */
export function Search({ onClose }: { onClose: () => void }) {
  const { session } = useStore();
  const g = session.game!;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [want, setWant] = useState<Record<string, number>>({});
  const [acting, setActing] = useState(false);

  const all = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const iid of g.zones.library) by.set(g.cards[iid].def, [...(by.get(g.cards[iid].def) ?? []), iid]);
    return [...by].map(([key, iids]) => {
      const def = g.defs[key];
      return { key, iids, def, type: def.faces.map((f) => f.typeLine).join(' // '), haystack: normalize(`${def.name} ${def.faces.map((f) => f.typeLine).join(' ')}`) };
    }).sort((a, b) => a.def.name.localeCompare(b.def.name));
  }, [g]);
  const words = normalize(query).split(' ').filter(Boolean);
  const re = FILTERS.find(([n]) => n === filter)?.[1];
  const rows = all.filter((r) => words.every((w) => r.haystack.includes(w)) && (!re || re.test(r.type)));
  const chosen = all.flatMap((r) => r.iids.slice(0, Math.min(want[r.key] ?? 0, r.iids.length)));
  const set = (key: string, n: number) => {
    // Close the iOS keyboard, which would cover the buttons at the bottom.
    (document.activeElement as HTMLElement | null)?.blur();
    setWant({ ...want, [key]: n });
  };

  return (
    <div className="overlay search" role="dialog" aria-label="Search library">
      <header><h1>Search library <small>{g.zones.library.length}</small></h1></header>
      <div className="search-tools">
        <div className="row"><input type="search" aria-label="Name or type" placeholder="Name or type" value={query} onChange={(e) => setQuery(e.target.value)} autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <button className="hide-keyboard" onClick={() => (document.activeElement as HTMLElement | null)?.blur()}>Done</button></div>
        <div className="chips">{FILTERS.map(([n]) => <button key={n} aria-pressed={filter === n} onClick={() => setFilter(filter === n ? '' : n)}>{n}</button>)}</div>
      </div>
      <ul className="results">
        {rows.map((r) => {
          const n = Math.min(want[r.key] ?? 0, r.iids.length);
          return (
            <li key={r.key} className={n ? 'picked' : ''}>
              <button className="result" aria-pressed={n > 0} aria-label={r.def.name} onClick={() => set(r.key, n ? 0 : 1)}>
                <b>{n ? '✓ ' : ''}{r.def.name}{r.iids.length > 1 && ` ×${r.iids.length}`}</b>
                <span>{r.type || 'Text card'} <Symbols text={r.def.faces[0].manaCost} /></span>
              </button>
              {n > 0 && r.iids.length > 1 && (
                <span className="mini-step">
                  <button aria-label={`One fewer ${r.def.name}`} onClick={() => set(r.key, n - 1)}>−</button>{n}
                  <button aria-label={`One more ${r.def.name}`} disabled={n >= r.iids.length} onClick={() => set(r.key, n + 1)}>+</button>
                </span>
              )}
            </li>
          );
        })}
        {!rows.length && <p className="empty">No matching cards in your library.</p>}
      </ul>
      <footer>
        {chosen.length > 0 && <button className="primary wide" onClick={() => setActing(true)}>Move or reveal {chosen.length} {chosen.length === 1 ? 'card' : 'cards'}…</button>}
        <button onClick={onClose}>Close, no shuffle</button>
        <button onClick={() => { store.act('shuffle library', (d) => shuffleLibrary(d)); store.toast('Library shuffled'); onClose(); }}>Shuffle and close</button>
      </footer>
      {acting && <CardSheet iids={chosen} onClose={() => setActing(false)} onDone={(moved) => { setActing(false); if (moved) setWant({}); }} />}
    </div>
  );
}

/** The top or bottom N cards only. Rearranging is a draft until it is saved or cards are moved. */
export function Look({ iids, bottom, onClose }: { iids: string[]; bottom: boolean; onClose: () => void }) {
  const { session } = useStore();
  const g = session.game!;
  const [order, setOrder] = useState(iids);
  const [picked, setPicked] = useState<string[]>([]);
  const [acting, setActing] = useState(false);
  const cards = order.filter((iid) => g.zones.library.includes(iid));
  const afterAction = (moved = false, shuffledAfter = false) => {
    setActing(false);
    setPicked([]);
    if (shuffledAfter) return onClose();
    if (!moved) return;
    // A card put on the other end is still in the library, so keep only what is still at this end.
    const library = store.view.session.game!.zones.library;
    if (bottom) return setOrder(library.slice(library.findLastIndex((iid) => !cards.includes(iid)) + 1));
    const end = library.findIndex((iid) => !cards.includes(iid));
    setOrder(library.slice(0, end < 0 ? library.length : end));
  };
  const selection = picked.filter((iid) => cards.includes(iid));
  const offset = bottom ? g.zones.library.length - cards.length : 0;
  const changed = cards.some((iid, i) => g.zones.library[offset + i] !== iid);
  const swap = (i: number, j: number) => {
    const next = [...cards];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
  };
  return (
    <div className="overlay" role="dialog" aria-label={bottom ? 'Bottom of library' : 'Top of library'}>
      <header><h1>{bottom ? 'Bottom' : 'Top'} {cards.length} of library</h1><p className="hint">Only you can see this. {bottom ? 'The last card is the very bottom.' : 'The first card is the top.'}</p></header>
      <ol className="results">
        {cards.map((iid, i) => {
          const f = faceOf(g, iid);
          const at = selection.indexOf(iid);
          return (
            <li key={iid} className={at >= 0 ? 'picked' : ''}>
              <button className="result" aria-pressed={at >= 0} aria-label={f.name} onClick={() => setPicked(at >= 0 ? selection.filter((x) => x !== iid) : [...selection, iid])}>
                <b>{at >= 0 ? `✓${at + 1} ` : ''}{i + 1}. {f.name}</b><span>{f.typeLine} <Symbols text={f.manaCost} /></span>
              </button>
              <span className="mini-step">
                <button aria-label={`Move ${f.name} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}>↑</button>
                <button aria-label={`Move ${f.name} down`} disabled={i === cards.length - 1} onClick={() => swap(i, i + 1)}>↓</button>
              </span>
            </li>
          );
        })}
        {!cards.length && <p className="empty">All of these cards have been moved.</p>}
      </ol>
      <footer>
        {selection.length > 0 && <button className="primary wide" onClick={() => setActing(true)}>Move or reveal {selection.length} {selection.length === 1 ? 'card' : 'cards'}…</button>}
        {changed && <button onClick={onClose}>Discard new order</button>}
        <button className={selection.length ? '' : 'primary'} onClick={() => {
          if (changed) { store.act(`reorder ${bottom ? 'bottom' : 'top'} of library`, (d) => (bottom ? reorderBottom : reorderTop)(d, cards)); store.toast('New order saved'); }
          onClose();
        }}>{changed ? 'Save order' : 'Done'}</button>
      </footer>
      {acting && <CardSheet iids={selection} order={cards} fromBottom={bottom} onClose={() => setActing(false)} onDone={afterAction} />}
    </div>
  );
}

/** Scry or surveil: each card stays on top or leaves. Nothing happens until it is finished, as one undo step. */
export function Sift({ iids, kind, onClose }: { iids: string[]; kind: 'scry' | 'surveil'; onClose: () => void }) {
  const g = useStore().session.game!;
  const [order, setOrder] = useState(iids);
  const [away, setAway] = useState<string[]>([]);
  const place = kind === 'scry' ? 'bottom' : 'graveyard';
  const label = kind === 'scry' ? 'Bottom' : 'Graveyard';
  const swap = (i: number, j: number) => { const next = [...order]; [next[i], next[j]] = [next[j], next[i]]; setOrder(next); };
  const top = order.filter((i) => !away.includes(i));
  const gone = order.filter((i) => away.includes(i));
  const finish = () => {
    store.act(`${kind} ${iids.length}`, (d) => sift(d, top, gone, place));
    store.toast(`${top.length} on top, ${gone.length} ${kind === 'scry' ? 'on the bottom' : 'in the graveyard'}`);
    onClose();
  };
  return (
    <div className="overlay sift" role="dialog" aria-label={`${kind === 'scry' ? 'Scry' : 'Surveil'} ${iids.length}`}>
      <header><h1>{kind === 'scry' ? 'Scry' : 'Surveil'} {iids.length}</h1><p className="hint">Only you can see this. Choose for each card. The first card is the top.</p></header>
      <ol className="results">
        {order.map((iid, i) => {
          const f = faceOf(g, iid);
          const out = away.includes(iid);
          return (
            <li key={iid} className={out ? 'away' : ''}>
              <div className="sift-card"><b>{f.name}</b> <Symbols text={f.manaCost} /><span>{f.typeLine}{f.pt && ` ${f.pt}`}</span><p><Symbols text={f.text} /></p></div>
              <div className="row">
                <button aria-pressed={!out} aria-label={`Keep ${f.name} on top`} onClick={() => setAway(away.filter((x) => x !== iid))}>Top</button>
                <button aria-pressed={out} aria-label={`Put ${f.name} ${kind === 'scry' ? 'on the bottom' : 'in the graveyard'}`} onClick={() => { if (!out) setAway([...away, iid]); }}>{label}</button>
                {iids.length > 1 && <button className="short" aria-label={`Move ${f.name} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}>↑</button>}
                {iids.length > 1 && <button className="short" aria-label={`Move ${f.name} down`} disabled={i === order.length - 1} onClick={() => swap(i, i + 1)}>↓</button>}
              </div>
            </li>
          );
        })}
      </ol>
      <footer><button onClick={onClose}>Cancel</button><button className="primary" onClick={finish}>Finish: {top.length} top, {gone.length} {label.toLowerCase()}</button></footer>
    </div>
  );
}

export interface DigSpec { kind: 'cascade' | 'discover' | 'type'; title: string; match: (def: CardDef) => boolean }
export interface DigResult extends DigSpec { passed: string[]; hit: string; pubs: string[] }
export const cascade = (n: number): DigSpec => ({ kind: 'cascade', title: `Cascade from ${n}`, match: (d) => !isLand(d.faces[0]) && !d.textOnly && manaValue(d) < n });
export const discover = (n: number): DigSpec => ({ kind: 'discover', title: `Discover ${n}`, match: (d) => !isLand(d.faces[0]) && !d.textOnly && manaValue(d) <= n });
export const untilType = (name: string): DigSpec => {
  const re = FILTERS.find(([f]) => f === name)?.[1];
  const type = libraryType;
  return {
    kind: 'type', title: `Reveal until: ${name}`,
    match: name === 'Nonland' ? (d) => !!type(d) && !isLand(d.faces[0]) : name === 'Permanent' ? (d) => isPermanent(d.faces[0])
      : name === 'Instant or sorcery' ? (d) => /Instant|Sorcery/.test(type(d)) : re ? (d) => re.test(type(d)) : (d) => normalize(type(d)).split(' ').includes(normalize(name)),
  };
};
/** The cards are shown on the iPad at once, but stay in the library until the player finishes. */
export function startDig(g: Game, spec: DigSpec): DigResult {
  const { passed, hit } = digUntil(g, spec.match);
  // The board shows at most 100 reveals, so the card that matters goes first.
  return { ...spec, passed, hit, pubs: store.reveal([...(hit ? [hit] : []), ...passed]) };
}

const REST: [string, RestTo][] = [
  ['Bottom, random order', { zone: 'library', at: 'bottom-random' }], ['Graveyard', { zone: 'graveyard' }], ['Exile', { zone: 'exile' }], ['Hand', { zone: 'hand' }],
  ['Shuffle into library', 'shuffle'], ['Leave on top, same order', 'stay'],
];
const HIT: [string, Destination | 'cast' | 'rest'][] = [
  ['Hand', { zone: 'hand' }], ['Battlefield', { zone: 'battlefield' }], ['Battlefield, tapped', { zone: 'battlefield', tapped: true }], ['Cast', 'cast'],
  ['Graveyard', { zone: 'graveyard' }], ['Exile', { zone: 'exile' }], ['With the rest', 'rest'],
];

export function Dig({ dig, onClose }: { dig: DigResult; onClose: () => void }) {
  const g = useStore().session.game!;
  const [hitTo, setHitTo] = useState(0);
  const [restTo, setRestTo] = useState(0);
  const name = dig.hit ? faceOf(g, dig.hit).name : '';
  const hit = dig.hit ? faceOf(g, dig.hit) : null;
  const n = dig.passed.length;
  const others = `${n} other ${n === 1 ? 'card' : 'cards'}`;
  const finish = (to: Destination | 'cast' | 'rest', rest: RestTo, done: string) => {
    store.act(dig.title.toLowerCase(), (d) => finishDig(d, { hit: dig.hit, hitTo: to, passed: dig.passed, restTo: rest }));
    store.endReveal(dig.pubs);
    store.toast(done);
    onClose();
  };
  const bottom = REST[0][1];
  return (
    <div className="overlay" role="dialog" aria-label={dig.title}>
      <header><h1>{dig.title}</h1><p className="hint">Everyone can see these cards on the iPad. Nothing moves until you choose.</p></header>
      <div className="results dig">
        {hit ? <section className="panel found"><h2>Found: {hit.name} <Symbols text={hit.manaCost} /></h2><p>{hit.typeLine}{hit.pt && ` ${hit.pt}`}</p><p><Symbols text={hit.text} /></p></section>
          : <p className="panel warn">No matching card. Your whole library is revealed.</p>}
        {dig.kind === 'type' && hit && <><h3>Put {hit.name} into</h3><div className="options">{HIT.map(([label], i) => <button key={label} aria-pressed={hitTo === i} onClick={() => setHitTo(i)}>{label}</button>)}</div></>}
        {(dig.kind === 'type' || !hit) && n > 0 && <><h3>Put the {hit ? others : 'cards'} into</h3><div className="options">{REST.map(([label], i) => <button key={label} aria-pressed={restTo === i} onClick={() => setRestTo(i)}>{label}</button>)}</div></>}
        {n > 0 && <details><summary>{others} revealed</summary><ol className="lines">{dig.passed.map((i) => <li key={i}>{defOf(g, i).name}</li>)}</ol></details>}
      </div>
      <footer>
        {dig.kind !== 'type' && hit ? (
          <>
            <button className="primary wide" onClick={() => finish('cast', bottom, `Cast ${name}`)}>Cast {name}</button>
            {dig.kind === 'discover'
              ? <button onClick={() => finish({ zone: 'hand' }, bottom, `${name} is in your hand`)}>Put it in hand</button>
              : <button onClick={() => finish('rest', bottom, 'All of them went to the bottom')}>Don’t cast it</button>}
          </>
        ) : <button className="primary wide" onClick={() => finish(hit ? HIT[hitTo][1] : 'rest', REST[restTo][1], 'Done')}>Finish</button>}
        <button onClick={() => { store.endReveal(dig.pubs); onClose(); }}>Cancel, put all back</button>
      </footer>
    </div>
  );
}
