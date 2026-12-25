import { useState } from 'react';
import { cast, draw, groupCards, isLand, faceOf, move, setTapped, taxFor, usualZone, zoneOf } from '../game/engine.ts';
import { displayName } from '../game/project.ts';
import type { Zone } from '../game/types.ts';
import { CardArt } from '../ui/CardArt.tsx';
import { AttachOnEntry } from './Attach.tsx';
import { CardSheet } from './CardSheet.tsx';
import { Dig, Look, Search, Sift, startDig, type DigResult } from './Library.tsx';
import { Opening } from './Opening.tsx';
import { PairSheet, STATUS } from './Pair.tsx';
import { LibrarySheet, LifeSheet, MenuSheet, TokenSheet } from './Sheets.tsx';
import { store, useStore } from './store.ts';

type Tab = Exclude<Zone, 'library'>;
const TITLE: Record<Tab, string> = {
  hand: 'Hand', battlefield: 'Battlefield', pending: 'Pending spells', command: 'Command zone', graveyard: 'Graveyard', exile: 'Exile',
};
const EMPTY: Record<Tab, string> = {
  hand: 'Your hand is empty.', battlefield: 'Nothing on the battlefield yet.', pending: 'No spells waiting to resolve.',
  command: 'The command zone is empty.', graveyard: 'Your graveyard is empty.', exile: 'No exiled cards.',
};
type Overlay = { is: 'search' } | { is: 'look'; iids: string[]; bottom: boolean } | { is: 'sift'; kind: 'scry' | 'surveil'; iids: string[] } | { is: 'dig'; dig: DigResult } | null;
type Open = { is: 'cards'; iids: string[]; pile: boolean } | { is: 'library' | 'token' | 'life' | 'menu' | 'pair' } | null;

export function Game() {
  const { session, status } = useStore();
  const g = session.game!;
  const [tab, setTab] = useState<Tab>('hand');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [open, setOpen] = useState<Open>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const close = () => setOpen(null);
  const stopPicking = () => { setPicking(false); setPicked([]); };
  const go = (t: Tab) => { setTab(t); setOverlay(null); stopPicking(); };

  const top = (
    <header className="topbar">
      <div className="life">
        <button aria-label="Lose 1 life" onClick={() => store.act('life change', (d) => { d.life -= 1; }, 'life')}>−</button>
        <button className="total" aria-label={`Life ${g.life}. Open life and counters`} onClick={() => setOpen({ is: 'life' })}>{g.life}</button>
        <button aria-label="Gain 1 life" onClick={() => store.act('life change', (d) => { d.life += 1; }, 'life')}>+</button>
      </div>
      <button className={`sync ${status}`} aria-label={`Board: ${STATUS[status].short}. Open pairing`} onClick={() => setOpen({ is: 'pair' })}><i />Board: {STATUS[status].short}</button>
      <button aria-label="Game menu" onClick={() => setOpen({ is: 'menu' })}>☰</button>
    </header>
  );
  const sheets = open && (
    open.is === 'cards' ? <CardSheet iids={open.iids} pile={open.pile} onClose={close} onDone={() => { close(); stopPicking(); }} />
    : open.is === 'pair' ? <PairSheet onClose={close} />
      : open.is === 'life' ? <LifeSheet onClose={close} />
        : open.is === 'menu' ? <MenuSheet onClose={close} />
          : open.is === 'token' ? <TokenSheet onClose={close} />
            : (
              <LibrarySheet onClose={close} onSearch={() => { close(); setOverlay({ is: 'search' }); }}
                onLook={(n, bottom) => { close(); setOverlay({ is: 'look', bottom, iids: bottom ? g.zones.library.slice(-n) : g.zones.library.slice(0, n) }); }}
                onSift={(kind, n) => { close(); setOverlay({ is: 'sift', kind, iids: g.zones.library.slice(0, n) }); }}
                onDig={(spec) => { close(); setOverlay({ is: 'dig', dig: startDig(g, spec) }); }} />
            )
  );

  if (g.phase !== 'playing') return <div className="game">{top}<Opening onPair={() => setOpen({ is: 'pair' })} />{sheets}</div>;

  const zone = g.zones[tab];
  // Newest first for piles, so the top of the graveyard comes first.
  const ordered = tab === 'graveyard' || tab === 'exile' ? [...zone].reverse() : zone;
  const groups = groupCards(g, ordered, session.grouped && tab === 'battlefield' && !picking);
  if (tab === 'battlefield') {
    const rank = (iid: string) => (isLand(faceOf(g, iid)) && !g.cards[iid].faceDown ? 2 : /Creature/.test(faceOf(g, iid).typeLine) ? 0 : 1);
    groups.sort((a, b) => rank(a[0]) - rank(b[0]));
  }
  // Undo or a move elsewhere can take a picked card out of this zone.
  const selection = picked.filter((iid) => zone.includes(iid));

  return (
    <div className="game">
      {top}
      {session.reveals.length > 0 && (
        <div className="reveal-bar" role="status">
          <span><b>Everyone can see:</b> {session.reveals.map((r) => g.defs[r.def].faces[r.face].name).join(', ')}</span>
          <button onClick={() => store.endReveal()}>End reveal</button>
        </div>
      )}
      {session.topCard && g.zones.library.length > 0 && (
        <button className="top-card" onClick={() => setOpen({ is: 'cards', iids: [g.zones.library[0]], pile: false })}>
          <span>Top of library{session.topCard === 'all' ? ', everyone sees it' : ', only you see it'}</span><b>{displayName(g, g.zones.library[0])}</b>
        </button>
      )}
      <main className="zone" key={tab}>
        <div className="zone-head">
          <h1>{TITLE[tab]} <small>{zone.length}</small></h1>
          {tab === 'battlefield' && !picking && (
            <>
              <button onClick={() => setOpen({ is: 'token' })}>+ Token</button>
              <button onClick={() => store.act('untap all', (d) => setTapped(d, d.zones.battlefield, false))}>Untap all</button>
            </>
          )}
          {zone.length > 0 && <button aria-pressed={picking} onClick={() => (picking ? stopPicking() : setPicking(true))}>{picking ? 'Cancel' : 'Select'}</button>}
        </div>
        {!zone.length && <p className="empty">{EMPTY[tab]}</p>}
        <div className={`grid ${tab === 'hand' ? 'hand-row' : ''}`}>
          {groups.map((iids) => (
            <Tile key={iids[0]} iids={iids} zone={tab} order={picking ? selection.indexOf(iids[0]) + 1 : null}
              onOpen={() => (picking
                ? setPicked(selection.includes(iids[0]) ? selection.filter((x) => x !== iids[0]) : [...selection, iids[0]])
                : setOpen({ is: 'cards', iids, pile: true }))} />
          ))}
        </div>
      </main>

      {picking ? (
        <nav className="pickbar" aria-label="Selection">
          <b role="status">{selection.length} selected</b>
          <button onClick={() => setPicked(selection.length === zone.length ? [] : ordered)}>{selection.length === zone.length ? 'None' : 'All'}</button>
          {tab === 'battlefield' && (
            <>
              <button disabled={!selection.length} onClick={() => { store.act(`tap ${selection.length} cards`, (d) => setTapped(d, selection, true)); stopPicking(); }}>Tap</button>
              <button disabled={!selection.length} onClick={() => { store.act(`untap ${selection.length} cards`, (d) => setTapped(d, selection, false)); stopPicking(); }}>Untap</button>
            </>
          )}
          <button className="primary" disabled={!selection.length} onClick={() => setOpen({ is: 'cards', iids: selection, pile: false })}>Actions</button>
        </nav>
      ) : (
        <div className="controls">
          <nav className="zones" aria-label="Zones">
            <button onClick={() => setOpen({ is: 'library' })}><b>{g.zones.library.length}</b>Library</button>
            {(['pending', 'command', 'graveyard', 'exile'] as const).map((z) => (
              <button key={z} aria-current={tab === z} className={z === 'pending' && g.zones.pending.length ? 'alert' : ''} onClick={() => go(z)}>
                <b>{g.zones[z].length}</b>{z === 'command' ? 'Command' : z === 'pending' ? 'Pending' : TITLE[z]}
              </button>
            ))}
          </nav>
          <nav className="dock" aria-label="Main actions">
            <button onClick={() => {
              if (!g.zones.library.length) return store.toast('Your library is empty');
              const name = displayName(g, g.zones.library[0]);
              store.act('draw a card', (d) => draw(d, 1));
              store.toast(`Drew ${name}`);
              go('hand');
            }}><i>↧</i>Draw</button>
            <button aria-current={tab === 'hand'} onClick={() => go('hand')}><i>{g.zones.hand.length}</i>Hand</button>
            <button aria-current={tab === 'battlefield'} onClick={() => go('battlefield')}><i>{g.zones.battlefield.length}</i>Battlefield</button>
            <button onClick={() => { stopPicking(); setOverlay({ is: 'search' }); }}><i>⌕</i>Search</button>
            <button disabled={!session.history.length} onClick={() => store.undo()}><i>↶</i>Undo</button>
          </nav>
        </div>
      )}
      {overlay?.is === 'search' && <Search onClose={() => setOverlay(null)} />}
      {overlay?.is === 'look' && <Look iids={overlay.iids} bottom={overlay.bottom} onClose={() => setOverlay(null)} />}
      {overlay?.is === 'sift' && <Sift iids={overlay.iids} kind={overlay.kind} onClose={() => setOverlay(null)} />}
      {overlay?.is === 'dig' && <Dig dig={overlay.dig} onClose={() => setOverlay(null)} />}
      {sheets}
      <AttachOnEntry />
    </div>
  );
}

/** A card or pile, with the most likely action as a one-tap button underneath. */
function Tile({ iids, zone, order, onOpen }: { iids: string[]; zone: Tab; order: number | null; onOpen: () => void }) {
  const g = store.view.session.game!;
  const iid = iids[0];
  const c = g.cards[iid];
  const f = faceOf(g, iid);
  // Act on the end of a pile, so the rest keeps its place and ID on the board.
  const one = iids[iids.length - 1];
  const name = f.name;
  const attached = Object.values(g.cards).filter((x) => x.attachedTo === iid).length;

  const quick = ((): [string, () => void] | null => {
    if (order !== null) return null;
    if (zone === 'battlefield') return [`${c.tapped ? 'Untap' : 'Tap'}${iids.length > 1 ? ' 1' : ''}`, () => store.act(`${c.tapped ? 'untap' : 'tap'} ${name}`, (d) => setTapped(d, [one], !c.tapped))];
    if (zone === 'pending') {
      const to = usualZone(g, iid);
      return ['Resolve', () => { store.act(`resolve ${name}`, (d) => move(d, [iid], { zone: usualZone(d, iid) })); store.toast(`${name} resolved to the ${to}`); }];
    }
    if (zone === 'hand' && isLand(f)) return ['Play', () => { store.act(`play ${name}`, (d) => move(d, [iid], { zone: 'battlefield' })); store.toast(`Played ${name}`); }];
    if (zone === 'hand' || zone === 'command') {
      const tax = c.commander && zoneOf(g, iid) === 'command' ? taxFor(g, iid) : 0;
      return [tax ? `Cast +${tax}` : 'Cast', () => { store.act(`cast ${name}`, (d) => cast(d, [iid])); store.toast(`${name} is pending${tax ? `. Commander tax: ${tax}` : ''}`); }];
    }
    return null;
  })();

  return (
    <div className={`tile ${c.tapped ? 'tapped' : ''} ${order ? 'picked' : ''}`}>
      <button className="tile-card" aria-label={`${name}${iids.length > 1 ? ` ×${iids.length}` : ''}${c.tapped ? ', tapped' : ''}`} aria-pressed={order === null ? undefined : order > 0} onClick={onOpen}>
        <CardArt face={f} flipped={g.defs[c.def].flipLayout && c.face === 1} />
        {order ? <span className="order">{order}</span> : null}
        <span className="badges">
          {iids.length > 1 && <em className="count">×{iids.length}</em>}
          {c.commander && <em>Commander</em>}
          {c.faceDown && <em className="secret">Face-down</em>}
          {c.virtual && <em>{c.virtual}</em>}
          {Object.entries(c.counters).map(([k, n]) => <em key={k} className="counter">{k} ×{n}</em>)}
          {c.attachedTo && <em>on {g.cards[c.attachedTo] ? displayName(g, c.attachedTo) : '?'}</em>}
          {attached > 0 && <em>{attached} attached</em>}
          {c.note && <em className="note">{c.note}</em>}
        </span>
      </button>
      <span className="tile-name">{name}</span>
      {quick && <button className="quick" aria-label={`${quick[0]} ${name}`} onClick={quick[1]}>{quick[0]}</button>}
    </div>
  );
}
