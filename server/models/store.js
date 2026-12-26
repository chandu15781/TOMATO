import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

const path = process.env.DATABASE_PATH || './data/tomato.sqlite';
if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

export const db = new DatabaseSync(path);
export const bus = new EventEmitter();
bus.setMaxListeners(0);

db.exec(`
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('customer','restaurant','rider','admin')),
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS riders (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, capacity INTEGER NOT NULL CHECK(capacity > 0),
    lat REAL NOT NULL, lng REAL NOT NULL, last_seen INTEGER NOT NULL, demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS riders_position ON riders(lat,lng,last_seen);
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, customer TEXT NOT NULL, restaurant TEXT NOT NULL,
    pickup_lat REAL NOT NULL, pickup_lng REAL NOT NULL, drop_lat REAL NOT NULL, drop_lng REAL NOT NULL,
    total REAL NOT NULL, status TEXT NOT NULL, rider_id TEXT REFERENCES riders(id),
    idem TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS orders_rider_status ON orders(rider_id,status);
  CREATE INDEX IF NOT EXISTS orders_created ON orders(created_at DESC);
  CREATE TABLE IF NOT EXISTS offers (
    id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), rider_id TEXT NOT NULL REFERENCES riders(id),
    state TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_pending_offer ON offers(order_id) WHERE state='PENDING';
  CREATE INDEX IF NOT EXISTS offers_rider_state ON offers(rider_id,state);
  CREATE TABLE IF NOT EXISTS dispatch_queue (
    order_id TEXT PRIMARY KEY,
    due_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS queue_due ON dispatch_queue(due_at);
  CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS events_order_seq ON events(order_id,seq);
  CREATE TABLE IF NOT EXISTS payment_events (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id),
    type TEXT NOT NULL,
    amount REAL,
    received_at INTEGER NOT NULL
  );
`);

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Non-destructive migrations for existing local SQLite databases.
ensureColumn('orders', 'customer_id', 'TEXT');
ensureColumn('orders', 'restaurant_id', 'TEXT');
ensureColumn('orders', 'payment_status', "TEXT NOT NULL DEFAULT 'PENDING'");
ensureColumn('orders', 'paid_amount', 'REAL');
ensureColumn('orders', 'paid_at', 'INTEGER');
ensureColumn('dispatch_queue', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id);
  CREATE INDEX IF NOT EXISTS orders_restaurant ON orders(restaurant_id);
`);

export const id = () => randomUUID();
export const one = (sql, ...args) => db.prepare(sql).get(...args);
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function notifyOrder(orderId, seq = null) {
  bus.emit('order', { orderId, seq });
  bus.emit('workspace', { changed: true, orderId, seq });
}

export function notifyWorkspace(extra = {}) {
  bus.emit('workspace', { changed: true, ...extra });
}

export function event(orderId, kind, payload) {
  const info = run(
    'INSERT INTO events(order_id,kind,payload,created_at) VALUES(?,?,?,?)',
    orderId, kind, JSON.stringify(payload), Date.now()
  );
  const seq = Number(info.lastInsertRowid);
  if (orderId) notifyOrder(orderId, seq);
  else notifyWorkspace({ seq });
  return seq;
}

export function ensureActor(actorId, role, name) {
  run(
    'INSERT OR IGNORE INTO users(id,role,name,created_at) VALUES(?,?,?,?)',
    actorId, role, name || actorId, Date.now()
  );
}

export function distanceKm(a, b, c, d) {
  const rad = Math.PI / 180;
  const h = Math.sin((c - a) * rad / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin((d - b) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function orderView(order) {
  if (!order) return null;
  const rider = order.rider_id
    ? one('SELECT id,name,lat,lng,last_seen FROM riders WHERE id=?', order.rider_id)
    : null;
  const km = rider
    ? distanceKm(
      rider.lat,
      rider.lng,
      order.status === 'PICKED_UP' ? order.drop_lat : order.pickup_lat,
      order.status === 'PICKED_UP' ? order.drop_lng : order.pickup_lng
    )
    : null;
  const eta = km === null || ['DELIVERED', 'CANCELLED'].includes(order.status)
    ? null
    : Math.max(1, Math.ceil((km / 18) * 60 + (order.status === 'PICKED_UP' ? 1 : 4)));
  const { fingerprint: _fp, idem: _idem, ...rest } = order;
  return {
    ...rest,
    rider,
    eta_minutes: eta
  };
}
