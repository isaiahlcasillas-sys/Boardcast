import { ACTION_TTL_MS, type TableAction, type TableResult } from '../../shared/actions.ts';
import { newId } from '../game/random.ts';

export type Outcome = TableResult | { status: 'off' };
type Without<T> = T extends unknown ? Omit<T, 'id'> : never;
export type Request = Without<TableAction>;

/**
 * Sends one battlefield request and waits until the phone's board includes it. Retries reuse the
 * same ID, and stop once the request is too old to be applied.
 */
export async function sendAction(room: string, token: string, request: Request, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<Outcome> {
  const action = { ...request, id: newId() } as TableAction;
  const born = Date.now();
  const age = () => Date.now() - born;
  for (;;) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ACTION_TTL_MS + 2500 - age());
    try {
      const res = await fetcher(`/api/rooms/${room}/actions`, {
        method: 'POST', signal: ctl.signal, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ageMs: age() }),
      });
      if (res.status === 403) return { status: 'off' };
      if (res.ok) return (await res.json()) as TableResult;
    } catch { /* retry below */ } finally { clearTimeout(timer); }
    // An earlier try may have arrived, so the truth is unknown rather than "nothing happened".
    if (age() > ACTION_TTL_MS - 400) return { status: 'unconfirmed' };
    await new Promise((r) => setTimeout(r, 400));
  }
}

export const explain = (o: Outcome): string => {
  if (o.status === 'expired') return 'The phone didn’t answer, so nothing changed. Wake it and try again.';
  if (o.status === 'unconfirmed') return 'The phone didn’t confirm that. Check the board before trying again.';
  if (o.status === 'off') return 'Table controls were turned off on the phone.';
  if (o.status !== 'rejected') return '';
  return o.reason === 'moved' ? 'That card has already moved, so nothing changed.'
    : o.reason === 'late' ? 'The phone was asleep or offline, so that touch was cancelled. Try again.' : 'The game hasn’t started on the phone yet.';
};
