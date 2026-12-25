import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { isPublicSnapshot, type PublicSnapshot } from '../shared/snapshot.ts';

interface Room {
  viewerHash: Buffer;
  snapshot: PublicSnapshot | null;
  phoneSeen: number;
  touched: number;
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 200;
const TOKEN = /^[\w-]{43}$/;

const hash = (s: string) => createHash('sha256').update(s).digest();
const token = () => randomBytes(32).toString('base64url');
/**
 * The room ID is derived from the controller token. After a restart wipes memory, only the
 * phone can prove it owns a room ID; somebody holding the board link cannot claim it.
 */
export const roomIdFor = (controller: string) => hash(`room:${controller}`).toString('base64url').slice(0, 22);

export function createApp({ production = false } = {}) {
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

  const bearer = (req: Request) => /^Bearer ([\w-]{43})$/.exec(req.get('authorization') ?? '')?.[1] ?? '';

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
  const addRoom = (id: string, viewer: string) => {
    const now = Date.now();
    for (const [key, r] of rooms) if (now - r.touched > DAY) rooms.delete(key);
    if (rooms.size >= MAX_ROOMS) return false;
    rooms.set(id, { viewerHash: hash(viewer), snapshot: null, phoneSeen: now, touched: now });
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
    if (typeof viewer !== 'string' || !TOKEN.test(viewer)) return void res.status(400).json({ error: 'invalid' });
    const id = req.params.id as string;
    if (!rooms.has(id) && !addRoom(id, viewer)) return void res.status(503).json({ error: 'server_full' });
    res.json({ revision: rooms.get(id)!.snapshot?.revision ?? 0 });
  });

  api.post('/rooms/:id/heartbeat', controllerOnly, (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    room.phoneSeen = Date.now();
    res.json({ revision: room.snapshot?.revision ?? 0 });
  });

  api.put('/rooms/:id/board', controllerOnly, express.json({ limit: '1mb' }), (req, res) => {
    const room = withRoom(req, res);
    if (!room) return;
    if (!isPublicSnapshot(req.body)) return void res.status(400).json({ error: 'invalid_snapshot' });
    const current = room.snapshot?.revision ?? 0;
    if (req.body.revision < current) return void res.status(409).json({ error: 'stale', revision: current });
    // An equal revision is a retry of a request whose reply got lost.
    if (req.body.revision > current) room.snapshot = req.body;
    room.phoneSeen = Date.now();
    res.json({ revision: room.snapshot!.revision });
  });

  api.delete('/rooms/:id', controllerOnly, (req, res) => {
    rooms.delete(req.params.id as string);
    res.status(204).end();
  });

  api.get('/rooms/:id/board', (req, res) => {
    const t = bearer(req);
    if (!t) return void res.status(403).json({ error: 'forbidden' });
    const room = withRoom(req, res);
    if (!room) return;
    if (!timingSafeEqual(hash(t), room.viewerHash)) return void res.status(403).json({ error: 'forbidden' });
    const revision = room.snapshot?.revision ?? 0;
    const unchanged = revision > 0 && req.get('x-have-revision') === String(revision);
    res.json({ revision, phoneAgeMs: Date.now() - room.phoneSeen, ...(unchanged ? {} : { snapshot: room.snapshot }) });
  });

  api.use((_req, res) => { res.status(404).json({ error: 'not_found' }); });
  // Parser errors can quote the body, so neither log nor echo them.
  api.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.status ?? 500).json({ error: 'bad_request' });
  });

  return { app, rooms };
}
