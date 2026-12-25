import { useMemo, useState } from 'react';
import { faceOf, reorderTop, shuffleLibrary } from '../game/engine.ts';
import { Symbols } from '../ui/CardArt.tsx';
import { CardSheet } from './CardSheet.tsx';
import { store, useStore } from './store.ts';
import { normalize } from '../game/scryfall.ts';

const FILTERS: [string, RegExp][] = [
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

/** The top N cards only. Rearranging is a draft until it is saved or cards are moved. */
export function Look({ iids, onClose }: { iids: string[]; onClose: () => void }) {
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
    // A card put on the bottom is still in the library, so keep only what is still on top.
    const library = store.view.session.game!.zones.library;
    const end = library.findIndex((iid) => !cards.includes(iid));
    setOrder(library.slice(0, end < 0 ? library.length : end));
  };
  const selection = picked.filter((iid) => cards.includes(iid));
  const changed = cards.some((iid, i) => g.zones.library[i] !== iid);
  const swap = (i: number, j: number) => {
    const next = [...cards];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
  };
  return (
    <div className="overlay" role="dialog" aria-label="Top of library">
      <header><h1>Top {cards.length} of library</h1><p className="hint">Only you can see this. The first card is the top.</p></header>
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
          if (changed) { store.act('reorder top of library', (d) => reorderTop(d, cards)); store.toast('New order saved'); }
          onClose();
        }}>{changed ? 'Save order' : 'Done'}</button>
      </footer>
      {acting && <CardSheet iids={selection} order={cards} onClose={() => setActing(false)} onDone={afterAction} />}
    </div>
  );
}
