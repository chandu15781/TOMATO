// Local load simulator. Run against a DEMO_MODE=false ENABLE_EVAL_HOOKS=true instance.
import { createHmac, randomUUID } from 'node:crypto';

const base = process.env.API_URL || 'http://127.0.0.1:3000/api';
const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
const orderCount = Number(process.env.SIM_ORDERS || 200);
const riderCount = Number(process.env.SIM_RIDERS || 100);

function signWebhook(rawBody) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', webhookSecret).update(`${ts}.`).update(rawBody).digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function request(path, body, headers = {}, token = null) {
  const raw = body ? JSON.stringify(body) : undefined;
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    ...(raw ? { body: raw } : {})
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${data.error?.message || res.status}`);
  return data;
}

async function batches(items, fn, size = 20) {
  const results = [];
  for (let i = 0; i < items.length; i += size) {
    results.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  }
  return results;
}

const actors = await request('/eval/actors', {
  riders: riderCount,
  restaurants: 1,
  customers: 1,
  near: { lat: 37.774, lng: -122.421 },
  rider_capacity: 2
});

const restaurant = actors.restaurants[0];
const customer = actors.customers[0];
const riders = actors.riders;

const orders = await batches(Array.from({ length: orderCount }, (_, i) => i), async i => {
  const lat = 37.774 + Math.sin(i) * 0.01;
  const lng = -122.421 + Math.cos(i) * 0.015;
  const total = 24;
  const o = await request(
    '/orders',
    {
      customer: 'Sim customer ' + i,
      restaurant: 'Sim kitchen',
      restaurant_id: restaurant.id,
      pickup: { lat, lng },
      dropoff: { lat: lat + 0.004, lng: lng + 0.004 },
      total
    },
    { 'Idempotency-Key': randomUUID() },
    customer.token
  );
  const hookPayload = { id: 'evt_' + randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: total } };
  const rawHook = JSON.stringify(hookPayload);
  await request('/payments/webhook', hookPayload, { 'X-Signature': signWebhook(rawHook) });
  await request('/orders/' + o.id + '/status', { status: 'ACCEPTED' }, {}, restaurant.token);
  await request('/orders/' + o.id + '/status', { status: 'READY' }, {}, restaurant.token);
  return o;
});

const assigned = new Map();
const started = Date.now();

for (let tick = 0; tick < 24; tick++) {
  await batches(riders, async (r, i) => {
    await request(
      '/riders/' + r.id + '/location',
      { lat: 37.774 + Math.sin(i * 2.4 + tick * 0.08) * 0.018, lng: -122.421 + Math.cos(i * 2.4 + tick * 0.08) * 0.025 },
      {},
      r.token
    );
    const { offers } = await request('/riders/' + r.id + '/offers', null, {}, r.token);
    for (const offer of offers) {
      try {
        await request('/riders/' + r.id + '/offers/' + offer.offer_id + '/accept', {}, {}, r.token);
        assigned.set(offer.order_id, { riderToken: r.token, time: Date.now() });
      } catch (e) {
        console.warn(e.message);
      }
    }
  });

  for (const [orderId, info] of assigned) {
    if (Date.now() - info.time > 30000) {
      await request('/orders/' + orderId + '/status', { status: 'DELIVERED' }, {}, info.riderToken);
      assigned.delete(orderId);
    } else if (Date.now() - info.time > 10000) {
      await request('/orders/' + orderId + '/status', { status: 'PICKED_UP' }, {}, info.riderToken);
    }
  }
  console.log('Tick', tick + 1, 'elapsed', Math.round((Date.now() - started) / 1000) + 's', 'in progress', assigned.size);
  await new Promise(resolve => setTimeout(resolve, 5000));
}

console.log('Created', orders.length, 'orders and', riders.length, 'riders.');
