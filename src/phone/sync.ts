import type { PublicSnapshot } from '../../shared/snapshot.ts';
import type { Pairing } from '../game/types.ts';

export type SyncStatus = 'connecting' | 'synced' | 'sending' | 'offline' | 'restoring' | 'rejected';

export interface SyncHost {
  pairing(): Pairing | null;
  setPairing(p: Pairing): void;
  snapshot(): PublicSnapshot | null;
  /** The server holds a newer revision than this phone; continue numbering after it. */
  raiseRevision(serverRevision: number): void;
  onStatus(s: SyncStatus): void;
  /** Whether a screen is showing this phone's board right now. */
  onBoard?(on: boolean): void;
}

const HEARTBEAT_MS = 5000;
/** Before the first game, so that a newly connected board shows up quickly. */
const PAIRING_MS = 1500;
const RETRY_MS = 2000;

/**
 * Keeps the server's copy equal to the phone's latest snapshot. One request at a time, always
 * carrying the newest state, so a slow connection skips intermediate boards.
 */
export class Syncer {
  private acked = 0;
  /** The table credential the server knows about; null when that is uncertain. */
  private tableAcked: string | null = null;
  private busy = false;
  private again = false;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private host: SyncHost, private fetcher: typeof fetch = (...a) => fetch(...a)) {}

  /** Call after every change, on resume, and when the network returns. */
  kick = () => {
    if (this.stopped) return;
    if (this.busy) { this.again = true; return; }
    clearTimeout(this.timer);
    void this.run();
  };
  stop() { this.stopped = true; clearTimeout(this.timer); }

  private async call(method: string, path: string, pairing: Pairing | null, body?: unknown) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10_000);
    try {
      const res = await this.fetcher(`/api/rooms${path}`, {
        method, signal: ctl.signal, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit',
        headers: { ...(pairing && { Authorization: `Bearer ${pairing.controller}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      // A proxy error page is not an answer from the room server.
      if (json === null || res.status >= 500 || (res.status === 404 && json.error !== 'room_not_found')) throw new Error('unavailable');
      return { status: res.status, json };
    } finally { clearTimeout(timer); }
  }

  private async run() {
    this.busy = true;
    this.again = false;
    let delay = HEARTBEAT_MS;
    try {
      await this.step();
    } catch {
      this.host.onStatus('offline');
      delay = RETRY_MS;
    }
    if (delay === HEARTBEAT_MS && !this.host.snapshot()) delay = PAIRING_MS;
    this.busy = false;
    if (this.stopped) return;
    if (this.again && delay !== RETRY_MS) this.kick();
    else this.timer = setTimeout(this.kick, delay);
  }

  private async step() {
    let pairing = this.host.pairing();
    if (!pairing) {
      this.host.onStatus('connecting');
      const { status, json } = await this.call('POST', '', null);
      if (status !== 201) throw new Error('create failed');
      pairing = json as Pairing;
      this.acked = 0;
      this.tableAcked = '';
      this.host.setPairing(pairing);
    }
    for (let i = 0; i < 4; i++) {
      pairing = this.host.pairing() ?? pairing;
      const snapshot = this.host.snapshot();
      const path = `/${pairing.id}`;
      const dirty = !!snapshot && snapshot.revision > this.acked;
      if (dirty && i === 0 && this.acked > 0) this.host.onStatus('sending');
      const table = pairing.table ?? '';
      if (table !== this.tableAcked) {
        const r = await this.call('PUT', `${path}/table`, pairing, { table });
        if (r.status === 200) { this.tableAcked = table; }
        else if (r.status !== 404) { this.host.onStatus('rejected'); return; }
      }
      const { status, json } = dirty
        ? await this.call('PUT', `${path}/board`, pairing, snapshot)
        : await this.call('POST', `${path}/heartbeat`, pairing);
      if (status === 404) {
        this.host.onStatus('restoring');
        this.acked = 0;
        const r = await this.call('POST', `${path}/restore`, pairing, { viewer: pairing.viewer, table });
        if (r.status !== 200) throw new Error('restore failed');
        this.tableAcked = null; // confirm it on the next pass
        continue;
      }
      if (status === 409) { this.host.raiseRevision(json.revision); continue; }
      if (status !== 200) { this.host.onStatus('rejected'); return; }
      if (typeof json.boardOn === 'boolean') this.host.onBoard?.(json.boardOn);
      this.acked = json.revision;
      const latest = this.host.snapshot();
      if (latest && latest.revision < this.acked) { this.host.raiseRevision(this.acked); continue; }
      if (latest && latest.revision > this.acked) { this.again = true; return; }
      this.host.onStatus('synced');
      return;
    }
    throw new Error('did not settle');
  }

  /** Forget the room on the server, so an old board link stops working. */
  async forget(pairing: Pairing) {
    this.acked = 0;
    this.tableAcked = null;
    await this.fetcher(`/api/rooms/${pairing.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${pairing.controller}` } }).catch(() => {});
  }
}
