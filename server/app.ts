import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ACTION_TTL_MS, isRefusals, isTableAction, type TableAction, type TableResult } from '../shared/actions.ts';
import { isBoardLink } from '../shared/join.ts';
import { isDeckId, type MoxfieldError } from '../shared/moxfield.ts';
import { isPublicSnapshot, type PublicSnapshot } from '../shared/snapshot.ts';
import { moxfieldClient, type MoxfieldAccess } from './moxfield.ts';

interface Queued {
  action: TableAction;
  born: number;
  /** When the phone last picked it up, or 0. */
  sent: number;
  result: TableResult | null;
}
interface Room {
  viewerHash: Buffer;
  tableHash: Buffer | null;
  actions: Map<string, Queued>;
  /** Wakes requests that are waiting for something in this room to change. */
  waiting: Set<() => void>;
  /** Only the phone's newest request for actions counts. */
  phonePoll: number;
  snapshot: PublicSnapshot | null;
  phoneSeen: number;
  /** When any screen last asked for the board, or 0. */
  boardSeen: number;
  touched: number;
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 200;
const MAX_QUEUE = 60;
/** How long a board request waits for news, so changes show up at once. */
const BOARD_HOLD_MS = 900;
/** Boards ask about once a second while they are open. */
const BOARD_ON_MS = 8000;
const PHONE_HOLD_MS = 10_000;
/** Extra time for the phone to publish a board with an action it has picked up. */
const CONFIRM_MS = 1500;
const TOKEN = /^[\w-]{43}$/;

const hash = (s: string) => createHash('sha256').update(s).digest();
const token = () => randomBytes(32).toString('base64url');
/**
 * The room ID is derived from the controller token. After a restart wipes memory, only the
 * phone can prove it owns a room ID; somebody holding the board link cannot claim it.
 */
export const roomIdFor = (controller: string) => hash(`room:${controller}`).toString('base64url').slice(0, 22);

const isTableToken = (v: unknown): v is string => v === '' || (typeof v === 'string' && TOKEN.test(v));

const STATUS: Record<MoxfieldError, number> = { no_access: 503, refused: 502, not_found: 404, busy: 429, unreachable: 502, unreadable: 502 };
const IMPORTS_PER_MINUTE = 6;

export function createApp({ production = false, moxfield = { userAgent: '' } }: { production?: boolean; moxfield?: MoxfieldAccess } = {}) {
  const rooms = new Map<string, Room>();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    if (production) {
      res.setHeader('Content-Security-Policy', [
        "default-src 'self'", "img-src 'self' data: https://cards.scryfall.io",
        "connect-src 'self' https://api.scryfall.com https://cards.scryfall.io", "style-src 'self' 'unsafe-inline'",
        "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
      ].join('; '));
      if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    next();
  });

  const api = express.Router();
  app.use('/api', api);
  api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  api.get('/health', (_req, res) => { res.json({ ok: true }); });

  // --- Deck import. Passes the deck through to the phone; nothing is kept, and rooms never see it.

  const loadDeck = moxfieldClient(moxfield);
  let imports = new Map<string, number>();
  let minute = 0;
  // The ID travels in the body, because hosts log request paths and an unlisted deck's link is private.
  api.post('/moxfield', express.json({ limit: '1kb' }), async (req, res) => {
    const id: unknown = req.body?.id;
    if (!isDeckId(id)) return void res.status(400).json({ error: 'not_found' });
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) { minute = now; imports = new Map(); }
    const used = (imports.get(req.ip ?? '') ?? 0) + 1;
    imports.set(req.ip ?? '', used);
    const result = moxfield.userAgent && used > IMPORTS_PER_MINUTE ? 'busy' : await loadDeck(id);
    if (typeof result === 'string') return void res.status(STATUS[result]).json({ error: result });
    res.json(result);
  });

  const bearer = (req: Request) => /^Bearer ([\w-]{43})$/.exec(req.get('authorization') ?? '')?.[1] ?? '';

  // --- Board-first pairing: see shared/join.ts. Links wait here briefly, and only until collected.

  const JOIN_MS = 2 * 60_000;
  const joins = new Map<string, { link: string; until: number }>();
  const joinKey = (req: Request, res: Response) => {
    const now = Date.now();
    for (const [key, j] of joins) if (j.until < now) joins.delete(key);
    const t = bearer(req);
    if (!t) res.status(403).json({ error: 'forbidden' });
    return t && hash(t).toString('base64url');
  };
  api.put('/join', express.json({ limit: '1kb' }), (req, res) => {
    const key = joinKey(req, res);
    if (!key) return;
    const link: unknown = req.body?.link;
    if (!isBoardLink(link)) return void res.status(400).json({ error: 'invalid' });
    if (!joins.has(key) && joins.size >= MAX_ROOMS) return void res.status(503).json({ error: 'server_full' });
    joins.set(key, { link, until: Date.now() + JOIN_MS });
    res.json({ ok: true });
  });
  api.get('/join', (req, res) => {
    const key = joinKey(req, res);
    if (!key) return;
    const found = joins.get(key);
    // Kept a little longer, in case this reply gets lost.
    if (found) found.until = Math.min(found.until, Date.now() + 10_000);
    res.json({ link: found?.link ?? null });
  });

  /** Authenticate before the body is parsed, so strangers cannot make the server read big payloads. */
  const controllerOnly = (req: Request, res: Response, next: NextFunction) => {
    const t = bearer(req);
    if (!t || roomIdFor(t) !== req.params.id) return void res.status(403).json({ error: 'forbidden' });
    next();
  };
  const withRoom = (req: Request, res: Response): Room | undefined => {
    const room = rooms.get(req.params.id as string);
    if (!room) return void res.status(404).json({ error: 'room_not_found' });
    room.touched = Date.now();
    return room;
  };
  const wake = (room: Room) => { for (const fn of [...room.waiting]) fn(); };
  /** Resolves when `ready` is true, time runs out, or the caller hangs up. */
  const hold = (room: Room, res: Response, ms: number, ready: () => boolean) => new Promise<void>((resolve) => {
    if (ready() || ms <= 0) return resolve();
    const finish = () => { clearTimeout(timer); room.waiting.delete(check); res.off('close', finish); resolve(); };
    const check = () => { if (ready()) finish(); };
    const timer = setTimeout(finish, ms);
    room.waiting.add(check);
    res.on('close', finish);
  });
  const addRoom = (id: string, viewer: string, table = '') => {
    const now = Date.now();
    for (const [key, r] of rooms) if (now - r.touched > DAY) rooms.delete(key);
    if (rooms.size >= MAX_ROOMS) return false;
    rooms.set(id, { viewerHash: hash(viewer), tableHash: table ? hash(table) : null, actions: new Map(), waiting: new Set(), phonePoll: 0, snapshot: null, phoneSeen: now, boardSeen: 0, touched: now });
    return true;
  };

  api.post('/rooms', (_req, res) => {
    const controller = token();
    const viewer = token();
    const id = roomIdFor(controller);
    if (!addRoom(id, viewer)) return void res.status(503).json({ error: 'server_full' });
    res.status(201).json({ id, controller, viewer });
  });

  // The phone re-creates its room with the same credentials after a restart.
  api.post('/rooms/:id/restore', controllerOnly, express.json({ limit: '1kb' }), (req, res) => {
    const viewer = req.body?.viewer;
    const table = req.body?.table ?? '';
    if (typeof viewer !== 'string' || !TOKEN.test(viewer) || !isTableToken(table)) return void res.status(400).json({ error: 'invalid' });
    const id = req.params.id as string;
    if (!rooms.has(id) && !addRoom(id, viewer, table)) return void res.status(503).json({ error: 'server_full' });
    res.json({ revision: rooms.get(id)!.snapshot?.revision ?? 0 });
  });

  api.post('/rooms/:id/heartbeat', controllerOnly, (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    room.phoneSeen = Date.now();
    res.json({ revision: room.snapshot?.revision ?? 0, boardOn: Date.now() - room.boardSeen < BOARD_ON_MS });
  });

  api.put('/rooms/:id/board', controllerOnly, express.json({ limit: '1mb' }), (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    if (!isPublicSnapshot(req.body)) return void res.status(400).json({ error: 'invalid_snapshot' });
    const current = room.snapshot?.revision ?? 0;
    if (req.body.revision < current) return void res.status(409).json({ error: 'stale', revision: current });
    // An equal revision is a retry of a request whose reply got lost.
    if (req.body.revision > current) {
      room.snapshot = req.body;
      for (const id of req.body.applied) {
        const queued = room.actions.get(id);
        if (queued) queued.result = { status: 'applied' };
      }
      wake(room);
    }
    room.phoneSeen = Date.now();
    res.json({ revision: room.snapshot!.revision });
  });

  api.delete('/rooms/:id', controllerOnly, (req, res) => {
    const room = rooms.get(req.params.id as string);
    rooms.delete(req.params.id as string);
    if (room) wake(room);
    res.status(204).end();
  });

  api.get('/rooms/:id/board', async (req, res) => {
    const t = bearer(req);
    if (!t) return void res.status(403).json({ error: 'forbidden' });
    const room = withRoom(req, res);
    if (!room) return;
    if (!timingSafeEqual(hash(t), room.viewerHash)) return void res.status(403).json({ error: 'forbidden' });
    room.boardSeen = Date.now();
    const known = () => !!room.snapshot && req.get('x-have-revision') === String(room.snapshot.revision);
    await hold(room, res, known() ? BOARD_HOLD_MS : 0, () => !known());
    const revision = room.snapshot?.revision ?? 0;
    const unchanged = known();
    res.json({ revision, phoneAgeMs: Date.now() - room.phoneSeen, ...(unchanged ? {} : { snapshot: room.snapshot }) });
  });

  // --- Table controls: the iPad asks, the phone decides.

  /** The phone turns table controls on with a credential of its own making, or off with ''. */
  api.put('/rooms/:id/table', controllerOnly, express.json({ limit: '1kb' }), (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    const table = req.body?.table;
    if (!isTableToken(table)) return void res.status(400).json({ error: 'invalid' });
    const next = table ? hash(table) : null;
    if (!(next && room.tableHash && timingSafeEqual(next, room.tableHash))) {
      for (const q of room.actions.values()) q.result ??= { status: q.sent ? 'unconfirmed' : 'expired' };
      wake(room);
    }
    room.tableHash = next;
    res.json({ ok: true });
  });

  const tableOnly = (req: Request, res: Response, next: NextFunction) => {
    const t = bearer(req);
    if (!t) return void res.status(403).json({ error: 'forbidden' });
    const room = withRoom(req, res);
    if (!room) return;
    if (!room.tableHash || !timingSafeEqual(hash(t), room.tableHash)) return void res.status(403).json({ error: 'forbidden' });
    next();
  };

  /** Answers once the phone's board includes the action, or it is clear that it won't. */
  api.post('/rooms/:id/actions', tableOnly, express.json({ limit: '64kb' }), async (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    const action: unknown = req.body?.action;
    const age: unknown = req.body?.ageMs;
    if (!isTableAction(action) || typeof age !== 'number' || !(age >= 0)) return void res.status(400).json({ error: 'invalid' });
    const now = Date.now();
    for (const [id, q] of room.actions) if (now - q.born > 60_000) room.actions.delete(id);
    if (room.snapshot?.applied.includes(action.id)) return void res.json({ status: 'applied' });
    let q = room.actions.get(action.id);
    if (!q) {
      if (age > ACTION_TTL_MS) return void res.json({ status: 'expired' });
      if ([...room.actions.values()].filter((x) => !x.result).length >= MAX_QUEUE) return void res.status(429).json({ error: 'busy' });
      q = { action, born: now - age, sent: 0, result: null };
      room.actions.set(action.id, q);
      wake(room);
    }
    const queued = q;
    await hold(room, res, queued.born + ACTION_TTL_MS - Date.now(), () => !!queued.result);
    if (!queued.result && !queued.sent) queued.result = { status: 'expired' };
    if (!queued.result) await hold(room, res, queued.born + ACTION_TTL_MS + CONFIRM_MS - Date.now(), () => !!queued.result);
    res.json(queued.result ?? { status: 'unconfirmed' });
  });

  api.post('/rooms/:id/actions/next', controllerOnly, express.json({ limit: '16kb' }), async (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    const refused: unknown = req.body?.refused;
    if (!isRefusals(refused)) return void res.status(400).json({ error: 'invalid' });
    const arrived = Date.now();
    room.phoneSeen = arrived;
    for (const { id, reason } of refused) {
      const q = room.actions.get(id);
      if (q) q.result ??= { status: 'rejected', reason };
    }
    const turn = ++room.phonePoll;
    wake(room);
    // Offered again after a second, in case the last reply never reached the phone.
    const due = () => [...room.actions.values()].filter((q) => !q.result && Date.now() - q.born < ACTION_TTL_MS && Date.now() - q.sent > 1000);
    await hold(room, res, PHONE_HOLD_MS, () => due().length > 0 || room.phonePoll !== turn);
    if (res.destroyed) return;
    const now = Date.now();
    const actions = room.phonePoll === turn ? due() : [];
    for (const q of actions) q.sent = now;
    res.json({ actions: actions.map((q) => ({ action: q.action, ageMs: now - q.born })), heldMs: now - arrived });
  });

  api.use((_req, res) => { res.status(404).json({ error: 'not_found' }); });
  // Parser errors can quote the body, so neither log nor echo them.
  api.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.status ?? 500).json({ error: 'bad_request' });
  });

  return { app, rooms };
}
