import { createServer } from 'node:http';
import { config } from './config.ts';
import { openDatabase } from './db/database.ts';
import { createApp, createServices } from './app.ts';

const db = openDatabase(config.dbFile);
const services = createServices(db, config);
const server = createServer(createApp(services, config));

server.on('error', (error: NodeJS.ErrnoException) => {
  const reason = error.code === 'EADDRINUSE' ? 'the port is already in use (is Docker running?)' : error.message;
  console.error(`❌ Cannot start on port ${config.port}: ${reason}`);
  process.exit(1);
});

server.listen(config.port, () => {
  console.log(`HookBin running on http://localhost:${config.port}`);
});

const cleanup = setInterval(() => {
  const removed = services.binService.removeExpiredBins();
  if (removed) console.log(`🧹 Removed ${removed} expired bin(s)`);
}, 10 * 60_000);
cleanup.unref();

function shutdown(signal: string): void {
  console.log(`${signal} received, shutting down…`);
  clearInterval(cleanup);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeAllConnections();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
