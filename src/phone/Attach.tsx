import { useEffect, useRef, useState } from 'react';
import { attach, faceOf, groupCards, isAttachable } from '../game/engine.ts';
import { displayName } from '../game/project.ts';
import type { Game } from '../game/types.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { store, useStore } from './store.ts';

/** What the cards can go on, creatures first. A pile counts once: one card of it becomes the target. */
const targetsFor = (g: Game, iids: string[]) => {
  const piles = groupCards(g, g.zones.battlefield.filter((i) => !iids.includes(i) && !iids.includes(g.cards[i].attachedTo)));
  // Face-down permanents are nearly always creatures.
  const isCreature = (i: string) => g.cards[i].faceDown || /\bCreature\b/.test(faceOf(g, i).typeLine);
  return { creatures: piles.filter((p) => isCreature(p[0])), others: piles.filter((p) => !isCreature(p[0])) };
};

/** Equipment only goes on creatures; an Aura may enchant anything. */
export const asksForTarget = (g: Game, iid: string) => {
  if (!g.zones.battlefield.includes(iid) || !isAttachable(g, iid) || g.cards[iid].attachedTo) return false;
  const { creatures, others } = targetsFor(g, [iid]);
  return creatures.length > 0 || (others.length > 0 && /\bAura\b/.test(faceOf(g, iid).typeLine));
};

export function AttachSheet({ iids, entered = false, onClose, onBack, onDone }: {
  iids: string[]; entered?: boolean; onClose: () => void; onBack: () => void; onDone: () => void;
}) {
  const g = useStore().session.game!;
  const what = iids.length === 1 ? displayName(g, iids[0]) : `${iids.length} cards`;
  const { creatures, others } = targetsFor(g, iids);
  const choose = (target: string) => {
    store.act(target ? `attach ${what}` : `detach ${what}`, (d) => attach(d, iids, target));
    store.toast(target ? `${what} is on ${displayName(g, target)}` : `${what} detached`);
    onDone();
  };
  const option = (pile: string[]) => {
    const target = pile[pile.length - 1];
    const c = g.cards[target];
    const extra = [c.faceDown ? 'face-down' : faceOf(g, target).pt, pile.length > 1 && `one of ${pile.length}`, c.tapped && 'tapped', c.note].filter(Boolean).join(', ');
    return <button key={target} className="target" onClick={() => choose(target)}><b>{displayName(g, target)}</b>{extra && <small>{extra}</small>}</button>;
  };
  return (
    <Sheet title={`Attach ${what} to…`} onClose={onClose}>
      {entered && <button onClick={onBack}>Not now</button>}
      {iids.some((i) => g.cards[i].attachedTo) && <button onClick={() => choose('')}>Nothing (detach)</button>}
      {creatures.length > 0 && <><h3>Creatures</h3>{creatures.map(option)}</>}
      {others.length > 0 && <><h3>Other permanents</h3>{others.map(option)}</>}
      {!creatures.length && !others.length && <p className="empty">Nothing else is on the battlefield.</p>}
      <p className="hint">For a card you don’t control, use this card’s public note, such as “on Alex’s Sol Ring”.</p>
      {!entered && <button onClick={onBack}>Back</button>}
    </Sheet>
  );
}

/** Asks where Equipment and Auras go as soon as they reach the battlefield, however they got there. */
export function AttachOnEntry() {
  const { session } = useStore();
  const g = session.game!;
  const before = useRef({ field: g.zones.battlefield, history: session.history.length });
  const [queue, setQueue] = useState<string[]>([]);
  useEffect(() => {
    const { field, history } = before.current;
    before.current = { field: g.zones.battlefield, history: session.history.length };
    // Undo also brings cards back, with whatever they were attached to.
    if (g.zones.battlefield === field || session.history.length < history) return;
    const entered = g.zones.battlefield.filter((i) => !field.includes(i) && asksForTarget(g, i));
    if (entered.length) setQueue((q) => [...q, ...entered]);
  }, [g, session.history.length]);

  const next = queue.find((i) => asksForTarget(g, i));
  if (!next) return null;
  const skip = () => setQueue([]);
  return <AttachSheet key={next} iids={[next]} entered onClose={skip} onBack={skip} onDone={() => setQueue((q) => q.filter((i) => i !== next))} />;
}
