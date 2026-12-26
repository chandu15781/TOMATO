import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const WEBHOOK_SECRET = 'whsec_aiopen_r2_test';

function signWebhook(rawBody, secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

async function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      DEMO_MODE: 'false',
      DATABASE_PATH: ':memory:',
      ENABLE_EVAL_HOOKS: 'true',
      PAYMENT_WEBHOOK_SECRET: WEBHOOK_SECRET,
      JWT_SECRET: 'test-jwt-secret',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const base = await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Server exited ${code}: ${output}`)));
  });

  return { child, base };
}

test('full contract: eval actors, JWT RBAC, payment webhooks, state machine, dispatch, SSE, AI support', async () => {
  const { child, base } = await startServer();
  try {
    async function call(path, { method, body, rawBody, headers = {}, token = null } = {}) {
      const m = method || (body !== undefined || rawBody !== undefined ? 'POST' : 'GET');
      const payload = rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined);
      const res = await fetch(base + '/api' + path, {
        method: m,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers
        },
        ...(payload !== undefined ? { body: payload } : {})
      });
      return { status: res.status, headers: res.headers, data: await res.json() };
    }

    // 1. Auth required on protected routes
    const unauth = await call('/orders');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.data.error.code, 'UNAUTHORIZED');

    // 2. Eval actors hook returns exact shape
    const actors = await call('/eval/actors', {
      body: { riders: 2, restaurants: 1, customers: 2, near: { lat: 37.774, lng: -122.421 }, rider_capacity: 2 }
    });
    assert.equal(actors.status, 201);
    assert.equal(actors.data.riders.length, 2);
    assert.equal(actors.data.restaurants.length, 1);
    assert.equal(actors.data.customers.length, 2);
    assert.equal(actors.data.riders[0].capacity, 2);

    const rider1 = actors.data.riders[0];
    const rider2 = actors.data.riders[1];
    const restaurant = actors.data.restaurants[0];
    const customer1 = actors.data.customers[0];
    const customer2 = actors.data.customers[1];

    // 3. Role enforcement: rider cannot create order
    const riderCreate = await call('/orders', {
      body: { customer: 'Bad', restaurant: 'Kitchen', pickup: { lat: 37.774, lng: -122.421 }, dropoff: { lat: 37.78, lng: -122.414 }, total: 24 },
      headers: { 'Idempotency-Key': 'forbidden-key' },
      token: rider1.token
    });
    assert.equal(riderCreate.status, 403);

    // 4. Idempotent order creation
    const orderBody = {
      customer: 'Aarav Sharma',
      restaurant: 'Biryani Darbar',
      restaurant_id: restaurant.id,
      pickup: { lat: 37.774, lng: -122.421 },
      dropoff: { lat: 37.78, lng: -122.414 },
      total: 24.5
    };
    const created = await call('/orders', { body: orderBody, headers: { 'Idempotency-Key': 'order-1' }, token: customer1.token });
    assert.equal(created.status, 201);
    assert.equal(created.data.status, 'PLACED');
    assert.equal(created.data.total, 24.5);
    assert.equal(created.data.payment_status, 'PENDING');

    const duplicate = await call('/orders', { body: orderBody, headers: { 'Idempotency-Key': 'order-1' }, token: customer1.token });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.id, created.data.id);

    const orderId = created.data.id;

    // 5. Ownership check: customer2 cannot read customer1's order
    const crossRead = await call('/orders/' + orderId, { token: customer2.token });
    assert.equal(crossRead.status, 403);

    // 6. Payment gate: cannot ACCEPT before payment.succeeded
    const unpaidAccept = await call('/orders/' + orderId + '/status', { body: { status: 'ACCEPTED' }, token: restaurant.token });
    assert.equal(unpaidAccept.status, 402);
    assert.equal(unpaidAccept.data.error.code, 'PAYMENT_REQUIRED');

    // 7. Webhook security: forged signature rejected
    const webhookBody = { id: 'evt_pay_1', type: 'payment.succeeded', data: { order_id: orderId, amount: 24.5 } };
    const rawWebhook = JSON.stringify(webhookBody);

    const forged = await call('/payments/webhook', {
      rawBody: rawWebhook,
      headers: { 'X-Signature': signWebhook(rawWebhook, 'wrong_secret') }
    });
    assert.equal(forged.status, 401);

    // 8. Webhook security: replayed stale timestamp rejected
    const staleTs = Math.floor(Date.now() / 1000) - 600;
    const stale = await call('/payments/webhook', {
      rawBody: rawWebhook,
      headers: { 'X-Signature': signWebhook(rawWebhook, WEBHOOK_SECRET, staleTs) }
    });
    assert.equal(stale.status, 401);
    assert.equal(stale.data.error.code, 'SIGNATURE_EXPIRED');

    // 9. Webhook amount mismatch rejected
    const badAmountRaw = JSON.stringify({ id: 'evt_bad_amt', type: 'payment.succeeded', data: { order_id: orderId, amount: 1.0 } });
    const badAmount = await call('/payments/webhook', {
      rawBody: badAmountRaw,
      headers: { 'X-Signature': signWebhook(badAmountRaw) }
    });
    assert.equal(badAmount.status, 400);
    assert.equal(badAmount.data.error.code, 'AMOUNT_MISMATCH');

    // 10. Valid webhook succeeds & duplicate event ID is idempotent
    const paid = await call('/payments/webhook', {
      rawBody: rawWebhook,
      headers: { 'X-Signature': signWebhook(rawWebhook) }
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.data.duplicate, false);
    assert.equal(paid.data.payment_status, 'SUCCEEDED');

    const replaySameId = await call('/payments/webhook', {
      rawBody: rawWebhook,
      headers: { 'X-Signature': signWebhook(rawWebhook) }
    });
    assert.equal(replaySameId.status, 200);
    assert.equal(replaySameId.data.duplicate, true);

    // 11. Illegal transition rejected (and customer cannot accept legal transition)
    const illegal = await call('/orders/' + orderId + '/status', { body: { status: 'DELIVERED' }, token: restaurant.token });
    assert.equal(illegal.status, 409);

    const customerAccept = await call('/orders/' + orderId + '/status', { body: { status: 'ACCEPTED' }, token: customer1.token });
    assert.equal(customerAccept.status, 403);

    // 12. Valid restaurant transitions -> READY triggers async dispatch
    const acceptedOrder = await call('/orders/' + orderId + '/status', { body: { status: 'ACCEPTED' }, token: restaurant.token });
    assert.equal(acceptedOrder.status, 200);
    assert.equal(acceptedOrder.data.status, 'ACCEPTED');

    const readyOrder = await call('/orders/' + orderId + '/status', { body: { status: 'READY' }, token: restaurant.token });
    assert.equal(readyOrder.status, 200);

    // Rider cannot read another rider's offers
    const forbiddenOffers = await call('/riders/' + rider1.id + '/offers', { token: rider2.token });
    assert.equal(forbiddenOffers.status, 403);

    // Poll until one of the riders gets an offer
    let targetRider = null;
    let offers = [];
    for (let i = 0; i < 30 && !offers.length; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      for (const candidate of [rider1, rider2]) {
        const res = await call('/riders/' + candidate.id + '/offers', { token: candidate.token });
        if (res.data.offers.length) {
          targetRider = candidate;
          offers = res.data.offers;
          break;
        }
      }
    }
    assert.equal(offers.length, 1);

    const assigned = await call(`/riders/${targetRider.id}/offers/${offers[0].offer_id}/accept`, { body: {}, token: targetRider.token });
    assert.equal(assigned.status, 200);
    assert.equal(assigned.data.rider_id, targetRider.id);

    // 13. SSE live tracking with query token receives snapshot and instant location update
    const controller = new AbortController();
    const tracking = await fetch(`${base}/api/orders/${orderId}/track?token=${encodeURIComponent(customer1.token)}`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)])
    });
    assert.equal(tracking.status, 200);
    const reader = tracking.body.getReader();
    const decoder = new TextDecoder();
    const firstChunk = decoder.decode((await reader.read()).value);
    assert.match(firstChunk, /event: snapshot/);

    await call('/riders/' + targetRider.id + '/location', { body: { lat: 37.775, lng: -122.420 }, token: targetRider.token });

    let streamText = '';
    while (!streamText.includes('event: update')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      streamText += decoder.decode(chunk.value);
    }
    controller.abort();
    assert.match(streamText, /event: update/);
    assert.match(streamText, /"eta_minutes":/);

    // 14. Rider completes delivery
    const picked = await call('/orders/' + orderId + '/status', { body: { status: 'PICKED_UP' }, token: targetRider.token });
    assert.equal(picked.data.status, 'PICKED_UP');
    const delivered = await call('/orders/' + orderId + '/status', { body: { status: 'DELIVERED' }, token: targetRider.token });
    assert.equal(delivered.data.status, 'DELIVERED');

    // 15. Support endpoint uses grounded tools and distinguishes questions
    const supportWhere = await call('/support/ask', { body: { order_id: orderId, question: 'Where is my order?' }, token: customer1.token });
    assert.equal(supportWhere.status, 200);
    assert.equal(supportWhere.data.status, 'DELIVERED');
    assert.equal(supportWhere.data.reason, 'completed');
    assert.ok(supportWhere.data.tool_calls.length >= 3);

    const supportPay = await call('/support/ask', { body: { order_id: orderId, question: 'Has my payment gone through?' }, token: customer1.token });
    assert.match(supportPay.data.answer, /succeeded/i);

    const crossSupport = await call('/support/ask', { body: { order_id: orderId, question: 'Where is my order?' }, token: customer2.token });
    assert.equal(crossSupport.status, 403);
  } finally {
    child.kill();
    await once(child, 'exit').catch(() => {});
  }
});

test('eval hooks disabled when ENABLE_EVAL_HOOKS is false, and rate limiter enforces 429', async () => {
  const { child, base } = await startServer({ ENABLE_EVAL_HOOKS: 'false', RATE_LIMIT_MAX: '2', RATE_LIMIT_WINDOW_MS: '60000' });
  try {
    const r1 = await fetch(base + '/api/eval/actors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r1.status, 404);
    assert.equal(r1.headers.get('x-ratelimit-limit'), '2');

    const r2 = await fetch(base + '/api/orders');
    assert.equal(r2.status, 401);

    const r3 = await fetch(base + '/api/orders');
    assert.equal(r3.status, 429);
    const body = await r3.json();
    assert.equal(body.error.code, 'RATE_LIMITED');
  } finally {
    child.kill();
    await once(child, 'exit').catch(() => {});
  }
});
