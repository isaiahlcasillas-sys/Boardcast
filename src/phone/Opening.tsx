import { useState } from 'react';
import { bottomOpening, draw, faceOf, keep, mulligan } from '../game/engine.ts';
import { CardArt, RulesText } from '../ui/CardArt.tsx';
import { Sheet, Stepper } from '../ui/Sheet.tsx';
import { store, useStore } from './store.ts';

export function Opening({ onPair }: { onPair: () => void }) {
  const { session } = useStore();
  const g = session.game!;
  const [picked, setPicked] = useState<string[]>([]);
  const [detail, setDetail] = useState('');
  const bottoming = g.phase === 'bottom';
  const chosen = picked.filter((iid) => g.zones.hand.includes(iid));
  const need = Math.min(g.toBottom, g.zones.hand.length);
  const tap = (iid: string) => {
    if (!bottoming) return setDetail(iid);
    setPicked(chosen.includes(iid) ? chosen.filter((x) => x !== iid) : chosen.length < need ? [...chosen, iid] : chosen);
  };
  return (
    <>
      <main className="zone">
        <div className="zone-head"><h1>{bottoming ? `Bottom ${need} ${need === 1 ? 'card' : 'cards'}` : 'Opening hand'} <small>{g.zones.hand.length}</small></h1></div>
        <p className="hint">{bottoming
          ? 'Tap cards in order. The last one you tap becomes the very bottom card.'
          : g.mulligans === 0 ? 'Your first mulligan is free.' : `${g.mulligans} ${g.mulligans === 1 ? 'mulligan' : 'mulligans'} taken. Keep, then bottom ${g.toBottom}.`}</p>
        <div className="grid hand-row">
          {g.zones.hand.map((iid) => {
            const at = chosen.indexOf(iid);
            return (
              <div key={iid} className={`tile ${at >= 0 ? 'picked' : ''}`}>
                <button className="tile-card" aria-label={faceOf(g, iid).name} aria-pressed={bottoming ? at >= 0 : undefined} onClick={() => tap(iid)}>
                  <CardArt face={faceOf(g, iid)} />{at >= 0 && <span className="order">{at + 1}</span>}
                </button>
                <span className="tile-name">{faceOf(g, iid).name}</span>
              </div>
            );
          })}
        </div>
        <button className="wide pair-now" onClick={onPair}>Open or copy the iPad board link</button>
        <details className="adjust"><summary>Adjust for unusual effects</summary>
          <Stepper label="Cards to bottom" value={g.toBottom} max={g.zones.hand.length} onChange={(v) => store.act('cards to bottom', (d) => { d.toBottom = v; if (d.phase === 'bottom' && v === 0) d.phase = 'playing'; })} />
          <button onClick={() => store.act('draw an extra card', (d) => draw(d, 1))}>Draw an extra card</button>
          <p className="hint">After you keep, every normal action works too, such as putting a Leyline onto the battlefield.</p>
        </details>
      </main>
      <div className="controls opening">
        {bottoming
          ? <button className="primary" disabled={chosen.length !== need} onClick={() => { store.act('bottom opening cards', (d) => bottomOpening(d, chosen)); setPicked([]); }}>Put {chosen.length} of {need} on the bottom</button>
          : <><button onClick={() => store.act('mulligan', (d) => mulligan(d))}>Mulligan</button><button className="primary" onClick={() => store.act('keep hand', keep)}>Keep hand</button></>}
        <button disabled={!session.history.length} onClick={() => store.undo()}>Undo</button>
      </div>
      {detail && g.cards[detail] && <Sheet title={faceOf(g, detail).name} onClose={() => setDetail('')}><div className="detail"><CardArt face={faceOf(g, detail)} large /><RulesText face={faceOf(g, detail)} /></div></Sheet>}
    </>
  );
}
