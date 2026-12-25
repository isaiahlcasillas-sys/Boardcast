import type { BoardResponse, PublicSnapshot } from '../../shared/snapshot.ts';

export type BoardStatus = 'connecting' | 'live' | 'reconnecting' | 'waiting' | 'invalid';
export interface BoardView { snapshot: PublicSnapshot | null; status: BoardStatus; phoneAgeMs: number;
  /** The latest snapshot arrived on joining or after a gap, so nothing in it counts as just played. */
  quiet: boolean;
  /** The server knows this board and its phone, even if no game has started. */
  paired: boolean;
}

export const POLL_MS = 1000;
/** The server holds each request until something changes, so ask again almost at once. */
const AGAIN_MS = 50;
export const STALE_MS = 4000;

/** "#roomId.viewerToken", plus ".tableToken" on the iPad with table controls. Stays in the address, so a reload keeps working. */
export function parseLink(hash: string) {
  const m = /^#([\w-]{22})\.([\w-]{43})(?:\.([\w-]{43}))?$/.exec(hash);
  return m && { id: m[1], viewer: m[2], table: m[3] ?? '' };
}

/** Read-only: one GET at a time, so an old reply can never land on top of a newer one. */
export class Poller {
  view: BoardView = { snapshot: null, status: 'connecting', phoneAgeMs: 0, quiet: true, paired: false };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private request: AbortController | null = null;
  private lastOk = Date.now();
  private stopped = false;

  constructor(private link: { id: string; viewer: string }, private onChange: (v: BoardView) => void, private fetcher: typeof fetch = (...a) => fetch(...a)) {}

  private emit(p: Partial<BoardView>) { this.view = { ...this.view, ...p }; this.onChange(this.view); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.request?.abort(); }
  pause() { clearTimeout(this.timer); this.request?.abort(); this.request = null; }

  /** Drops any request in flight and gets the current board without waiting for a change. */
  now = (): Promise<void> => this.ask(false);

  private ask = async (hold: boolean): Promise<void> => {
    if (this.stopped) return;
    this.pause();
    const ctl = new AbortController();
    let next = POLL_MS;
    this.request = ctl;
    const timeout = setTimeout(() => ctl.abort(), 5000);
    try {
      const res = await this.fetcher(`/api/rooms/${this.link.id}/board`, {
        signal: ctl.signal, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit',
        headers: { Authorization: `Bearer ${this.link.viewer}`, ...(hold && this.view.snapshot && { 'X-Have-Revision': String(this.view.snapshot.revision) }) },
      });
      const json = await res.json();
      if (this.request !== ctl) return;
      if (res.status === 403) this.emit({ status: 'invalid' });
      else if (res.status === 404 && json.error === 'room_not_found') this.emit({ status: 'waiting', paired: false });
      else if (!res.ok) throw new Error('unavailable');
      else {
        const r = json as BoardResponse;
        if (r.revision > 0) next = AGAIN_MS;
        const quiet = this.view.status !== 'live' || Date.now() - this.lastOk > STALE_MS;
        this.lastOk = Date.now();
        // No snapshot yet after a restart: keep showing the last board until the phone republishes.
        if (r.snapshot) this.emit({ snapshot: r.snapshot, status: 'live', phoneAgeMs: r.phoneAgeMs, quiet, paired: true });
        else this.emit({ status: r.revision > 0 ? 'live' : 'waiting', phoneAgeMs: r.phoneAgeMs, paired: true });
      }
    } catch {
      if (this.request !== ctl) return;
      if (Date.now() - this.lastOk > STALE_MS) this.emit({ status: 'reconnecting' });
    } finally { clearTimeout(timeout); }
    if (this.request === ctl && !this.stopped) this.timer = setTimeout(() => void this.ask(true), next);
  };
}
