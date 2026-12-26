import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const dir = mkdtempSync(join(tmpdir(), 'tomato-test-'));
process.env.DATABASE_PATH = join(dir, 'test.sqlite');

const { db, one, run, all } = await import('../server/db.js');
const { dispatchTick, enqueue, acceptOffer } = await import('../server/dispatch.js');
const { updateOrderStatus } = await import('../server/models/orders.js');

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function reset() {
  db.exec('DELETE FROM payment_events; DELETE FROM events; DELETE FROM dispatch_queue; DELETE FROM offers; DELETE FROM orders; DELETE FROM riders; DELETE FROM users;');
}

function rider(riderId, lat, capacity = 1, seen = Date.now()) {
  run('INSERT INTO riders(id,name,capacity,lat,lng,last_seen,demo) VALUES(?,?,?,?,?,?,0)', riderId, riderId, capacity, lat, -122.42, seen);
}

function order(orderId, status = 'READY') {
  const now = Date.now();
  run(
    `INSERT INTO orders(
      id,customer,restaurant,pickup_lat,pickup_lng,drop_lat,drop_lng,
      total,status,rider_id,idem,fingerprint,created_at,updated_at,payment_status
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    orderId, 'Customer', 'Restaurant', 37.77, -122.42, 37.78, -122.41,
    20, status, null, orderId, orderId, now, now, 'SUCCEEDED'
  );
  if (status === 'READY') enqueue(orderId);
}

function race(riderId, offerId) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../server/accept-worker.js', import.meta.url), {
      workerData: { rider: riderId, offer: offerId }
    });
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

test('parallel acceptance is idempotent and assigns one rider', async () => {
  reset();
  rider('r1', 37.77);
  rider('r2', 37.771);
  order('o1');
  dispatchTick();
  const offer = one("SELECT * FROM offers WHERE state='PENDING'");
  assert.equal(offer.rider_id, 'r1');

  const results = await Promise.all(Array.from({ length: 8 }, () => race('r1', offer.id)));
  assert.ok(results.every(r => r.ok && r.rider === 'r1'));
  assert.equal(one("SELECT COUNT(*) n FROM offers WHERE state='ACCEPTED'").n, 1);
  assert.equal(one("SELECT rider_id FROM orders WHERE id='o1'").rider_id, 'r1');
  assert.throws(() => acceptOffer('r2', offer.id), { status: 404 });
});

test('reservations and assignments never exceed capacity', () => {
  reset();
  rider('r1', 37.77, 2);
  for (let i = 0; i < 12; i++) order('o' + i);
  dispatchTick();
  const offers = all("SELECT * FROM offers WHERE state='PENDING'");
  assert.equal(offers.length, 2);
  for (const f of offers) acceptOffer(f.rider_id, f.id);
  dispatchTick();
  assert.equal(one("SELECT COUNT(*) n FROM orders WHERE rider_id='r1'").n, 2);
  assert.equal(one("SELECT COUNT(*) n FROM offers WHERE state='PENDING'").n, 0);
});

test('expired offers cannot be accepted and the next rider is offered', () => {
  reset();
  rider('r1', 37.77);
  rider('r2', 37.771);
  order('o1');
  dispatchTick();
  const first = one("SELECT * FROM offers WHERE state='PENDING'");
  run('UPDATE offers SET expires_at=? WHERE id=?', Date.now() - 1, first.id);
  assert.throws(() => acceptOffer(first.rider_id, first.id), { status: 409 });
  dispatchTick();
  const second = one("SELECT * FROM offers WHERE state='PENDING'");
  assert.equal(second.rider_id, 'r2');
});

test('offline riders are excluded', () => {
  reset();
  rider('offline', 37.77, 1, Date.now() - 61000);
  order('o1');
  dispatchTick();
  assert.equal(one('SELECT COUNT(*) n FROM offers').n, 0);
  assert.equal(one('SELECT COUNT(*) n FROM dispatch_queue').n, 1);
});

test('cancelling an assigned ready order clears rider and frees capacity', () => {
  reset();
  rider('r1', 37.77, 1);
  order('o1');
  order('o2');
  dispatchTick();
  const first = one("SELECT * FROM offers WHERE state='PENDING'");
  acceptOffer(first.rider_id, first.id);
  updateOrderStatus(first.order_id, 'CANCELLED');
  const cancelled = one('SELECT * FROM orders WHERE id=?', first.order_id);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.rider_id, null);
  dispatchTick();
  const nextOffer = one("SELECT * FROM offers WHERE state='PENDING'");
  assert.ok(nextOffer);
  assert.equal(nextOffer.rider_id, 'r1');
});

test('burst of 300 orders and 100 riders assigns zero duplicates and obeys capacity', () => {
  reset();
  for (let i = 0; i < 100; i++) {
    rider(`r${i}`, 37.77 + Math.sin(i * 2.4) * 0.01, 2);
  }
  for (let i = 0; i < 300; i++) {
    order(`o${i}`);
  }
  dispatchTick();
  const offers = all("SELECT * FROM offers WHERE state='PENDING'");
  assert.equal(offers.length, 200);
  const distinctOrders = new Set(offers.map(o => o.order_id));
  assert.equal(distinctOrders.size, 200);
  for (const f of offers) acceptOffer(f.rider_id, f.id);
  const maxLoad = one('SELECT MAX(c) AS m FROM (SELECT COUNT(*) AS c FROM orders WHERE rider_id IS NOT NULL GROUP BY rider_id)').m;
  assert.equal(maxLoad, 2);
});
