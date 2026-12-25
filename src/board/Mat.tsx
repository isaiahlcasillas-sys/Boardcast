import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { PublicCard } from '../../shared/snapshot.ts';
import { camera, emptyLayout, fitView, keyOf, loadLayout, moveItem, movesWith, place, saveLayout, sizeOf, type Item, type Point, type Saved } from './layout.ts';

export const membersOf = (c: PublicCard) => (c.hidden ? [c.id] : c.members);
const toItem = (c: PublicCard): Item => ({ members: membersOf(c), land: !c.hidden && c.kind === 'land', attachedTo: c.attachedTo });

export interface MatControl { fit(): void; reset(): void }

/** The battlefield: every card at its own place, movable only while `arranging`. */
export function Mat({ room, cards, arranging, control, children }: {
  room: string; cards: PublicCard[]; arranging: boolean; control: { current: MatControl | null }; children: (c: PublicCard, width: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  const [saved, setSaved] = useState<Saved>(() => loadLayout(room));
  const [drag, setDrag] = useState<{ key: string; pointer: number; from: Point; by: Point } | null>(null);
  const items = useMemo(() => cards.map(toItem), [cards]);

  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => { if (el.clientWidth && el.clientHeight) setArea({ w: el.clientWidth, h: el.clientHeight }); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const now = useMemo(() => (area ? place(saved, items, area) : null), [saved, items, area]);
  const commit = (s: Saved) => { setSaved(s); saveLayout(room, s); };
  // Remember where new cards were put.
  useEffect(() => { if (now && now.saved !== saved) commit(now.saved); });
  useEffect(() => { if (!arranging) setDrag(null); }, [arranging]);
  control.current = {
    fit: () => { if (now && area && now.saved.manual) commit({ ...now.saved, view: fitView(items, now.at, area) }); },
    reset: () => commit(emptyLayout()),
  };

  const cam = now && area ? camera(now.view, area) : null;
  const moving = drag ? movesWith(items, drag.key) : null;
  const events = (key: string) => (!arranging || !cam || !now || !area ? {} : {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if ((drag && items.some((i) => keyOf(i) === drag.key)) || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ key, pointer: e.pointerId, from: { x: e.clientX, y: e.clientY }, by: { x: 0, y: 0 } });
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag?.pointer === e.pointerId) setDrag({ ...drag, by: { x: (e.clientX - drag.from.x) / cam.scale, y: (e.clientY - drag.from.y) / cam.scale } });
    },
    onPointerUp: (e: PointerEvent) => {
      if (drag?.pointer !== e.pointerId) return;
      if (Math.hypot(drag.by.x, drag.by.y) * cam.scale > 4) commit(moveItem(now, items, drag.key, drag.by, area));
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
  });

  return (
    <div className={`mat ${arranging ? 'arranging' : ''}`} ref={ref}>
      {cam && now && cards.map((c, i) => {
        const key = keyOf(items[i]);
        const p = now.at.get(key);
        if (!p) return null;
        const by = moving?.has(key) ? drag!.by : { x: 0, y: 0 };
        const w = sizeOf(items[i]).w * cam.scale;
        const style = {
          '--w': `${w}px`, transform: `translate(${(p.x + by.x - cam.visible.x) * cam.scale}px, ${(p.y + by.y - cam.visible.y) * cam.scale}px)`,
        } as CSSProperties;
        return <div key={key} className={`spot ${moving?.has(key) ? 'moving' : ''} ${items[i].land ? 'land-spot' : ''}`} style={style} {...events(key)}>{children(c, w)}</div>;
      })}
    </div>
  );
}
