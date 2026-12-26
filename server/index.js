import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import api from './routes/api.js';
import { docs } from './views/docs.js';
import { notFound, errorHandler } from './middleware/errors.js';
import { dispatchTick } from './services/dispatch.js';
import { seedDemo, moveDemoRiders, acceptDemoOffers, advanceDemo } from './demo.js';
import { openapi } from './openapi.js';
import { db } from './models/store.js';

const app = express();
const demo = process.env.DEMO_MODE !== 'false';
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);

// Respect reverse-proxy headers (Render/Railway/Fly/Nginx) for accurate client IP rate limiting.
app.set('trust proxy', 1);

if (!demo) {
  if (!process.env.JWT_SECRET) {
    console.warn('WARNING: JWT_SECRET is not set while DEMO_MODE=false. Set a strong secret in production.');
  }
  if (!process.env.PAYMENT_WEBHOOK_SECRET) {
    console.warn('WARNING: PAYMENT_WEBHOOK_SECRET is not set. Payment webhooks will fail closed.');
  }
}

// Lightweight CORS support for browser clients and cross-origin API testers.
app.use((req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,Idempotency-Key,X-Signature,Last-Event-ID'
  });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

// Capture exact raw bytes so payment webhook HMAC verification matches the signed payload.
app.use(express.json({
  limit: '64kb',
  verify: (req, _res, buf) => { req.rawBody = buf; }
}));

app.use('/api', api);
app.get('/openapi.json', (_req, res) => res.json(openapi));
app.get('/docs', (_req, res) => res.type('html').send(docs()));

if (existsSync(resolve('dist'))) {
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (req, res, next) => (req.path.startsWith('/api/') ? next() : res.sendFile(resolve('dist/index.html'))));
}

app.use(notFound);
app.use(errorHandler);

if (demo) seedDemo();

const worker = setInterval(() => {
  try {
    dispatchTick();
    if (demo) acceptDemoOffers();
  } catch (e) {
    console.error('Dispatch:', e.message);
  }
}, 1000);

const motion = demo
  ? setInterval(() => {
    try {
      advanceDemo();
      moveDemoRiders();
    } catch (e) {
      console.error('Demo:', e.message);
    }
  }, 5000)
  : null;

const server = app.listen(port, host, () => {
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  console.log(`Tomato listening on http://${displayHost}:${server.address().port} (bound to ${host})`);
});

let closing = false;
function close() {
  if (closing) return;
  closing = true;
  clearInterval(worker);
  if (motion) clearInterval(motion);
  server.close(() => {
    try { db.close(); } catch { /* already closed */ }
    process.exit(0);
  });
}

process.on('SIGINT', close);
process.on('SIGTERM', close);
