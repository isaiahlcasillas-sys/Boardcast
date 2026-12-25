import type { Delivery, Refusal, TableAction } from '../../shared/actions.ts';
import type { Pairing } from '../game/types.ts';

export interface InboxHost {
  /** Null when there is no game or another tab is in charge. */
  pairing(): Pairing | null;
  handle(action: TableAction, ageMs: number): Refusal | null;
}

/** Collects battlefield requests from the iPad while this page is awake. */
export class Inbox {
  private request: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private refused: { id: string; reason: Refusal }[] = [];

  constructor(private host: InboxHost, private fetcher: typeof fetch = (...a) => fetch(...a)) {}

  /** Starts over with a new request: the old one may have died while the phone slept. */
  kick = () => {
    clearTimeout(this.timer);
    this.request?.abort();
    this.request = null;
    if (this.host.pairing()?.table) void this.run();
  };

  private async run() {
    const p = this.host.pairing();
    if (!p?.table) return;
    const ctl = new AbortController();
    this.request = ctl;
    const timeout = setTimeout(() => ctl.abort(), 20_000);
    const refused = this.refused;
    let wait = 1500;
    try {
      const sent = Date.now();
      const res = await this.fetcher(`/api/rooms/${p.id}/actions/next`, {
        method: 'POST', signal: ctl.signal, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit',
        headers: { Authorization: `Bearer ${p.controller}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ refused }),
      });
      if (!res.ok) throw new Error('unavailable');
      const d = (await res.json()) as Delivery;
      if (this.request !== ctl) return;
      this.refused = [];
      // Time not accounted for by the server was spent in transit, or with this phone asleep.
      const transit = Date.now() - sent - d.heldMs;
      for (const { action, ageMs } of d.actions) {
        const reason = this.host.handle(action, ageMs + transit);
        if (reason) this.refused.push({ id: action.id, reason });
      }
      wait = 0;
    } catch { /* offline, or the room is being restored */ } finally { clearTimeout(timeout); }
    if (this.request === ctl) this.timer = setTimeout(() => void this.run(), wait);
  }
}
