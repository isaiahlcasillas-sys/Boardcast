import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.ts';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 3000;
const { app } = createApp({ production: !dev, moxfield: { userAgent: process.env.MOXFIELD_USER_AGENT?.trim() ?? '' } });
const server = createServer(app);

if (dev) {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const client = path.join(path.dirname(fileURLToPath(import.meta.url)), 'client');
  app.use('/assets', express.static(path.join(client, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(client, { index: false, maxAge: 0 }));
  app.get(['/', '/board'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(client, 'index.html'));
  });
}

server.listen(port, '0.0.0.0', () => {
  console.log(`Boardcast ${dev ? '(dev) ' : ''}is running`);
  console.log(`  This computer:  http://localhost:${port}`);
  for (const nets of Object.values(networkInterfaces()))
    for (const n of nets ?? []) if (n.family === 'IPv4' && !n.internal) console.log(`  Phone and iPad: http://${n.address}:${port}`);
});
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: PORT=3001 npm start` : `Server error: ${e.code}`);
  process.exit(1);
});
process.on('SIGTERM', () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
