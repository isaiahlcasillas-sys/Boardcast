import { id, int, is, list, shape, str } from './snapshot.ts';

/** Everything the table-control link can ask for. The phone decides and applies it. */
export type TableAction =
  | { id: string; type: 'tap'; cards: string[]; tapped: boolean }
  | { id: string; type: 'untapAll' }
  | { id: string; type: 'counter'; cards: string[]; name: string; delta: number };

export type Refusal = 'moved' | 'late' | 'not_playing';
export type TableResult =
  /** The published board includes the action. */
  | { status: 'applied' }
  | { status: 'rejected'; reason: Refusal }
  /** The phone never picked it up, and never will. */
  | { status: 'expired' }
  /** The phone picked it up but no board with it arrived in time. */
  | { status: 'unconfirmed' };

export interface Delivery { actions: { action: TableAction; ageMs: number }[]; heldMs: number }

/** Older than this and an action is dropped, never applied late. */
export const ACTION_TTL_MS = 5000;

const cards = (v: unknown) => list(id, 1000)(v) && (v as string[]).length > 0;
const kinds = [
  shape({ id, type: is('tap'), cards, tapped: is(true, false) }),
  shape({ id, type: is('untapAll') }),
  shape({ id, type: is('counter'), cards, name: (v) => str(40)(v) && (v as string).trim() !== '', delta: (v) => int(-100, 100)(v) && v !== 0 }),
];
export const isTableAction = (v: unknown): v is TableAction => kinds.some((k) => k(v));
export const isRefusals = (v: unknown): v is { id: string; reason: Refusal }[] =>
  list(shape({ id, reason: is('moved', 'late', 'not_playing') }), 100)(v);
