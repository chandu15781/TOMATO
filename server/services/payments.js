import { createHmac, timingSafeEqual } from 'node:crypto';
import { one, run, transaction, event } from '../models/store.js';
import { fail } from '../middleware/validation.js';

export function parseSignatureHeader(header) {
  if (typeof header !== 'string' || !header.trim()) return null;
  let timestamp = null;
  let signature = null;
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === 't' && /^\d+$/.test(val)) timestamp = Number(val);
    if (key === 'v1' && /^[0-9a-fA-F]{64}$/.test(val)) signature = val.toLowerCase();
  }
  if (timestamp === null || !signature) return null;
  return { timestamp, signature };
}

export function verifyWebhookSignature(rawBody, header) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET || '';
  if (!secret) fail('Payment webhook secret is not configured', 500, 'WEBHOOK_CONFIG_ERROR');

  const parsed = parseSignatureHeader(header);
  if (!parsed) fail('Missing or malformed X-Signature header', 401, 'INVALID_SIGNATURE');

  const tolerance = Number(process.env.WEBHOOK_TOLERANCE_SECONDS || 300);
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - parsed.timestamp) > tolerance) {
    fail('Webhook signature timestamp outside tolerance window', 401, 'SIGNATURE_EXPIRED');
  }

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody || '');
  const expectedHex = createHmac('sha256', secret)
    .update(`${parsed.timestamp}.`)
    .update(bodyBuf)
    .digest('hex');

  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(parsed.signature, 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    fail('Invalid webhook signature', 401, 'INVALID_SIGNATURE');
  }
  return true;
}

export function processPaymentWebhook(payload) {
  const eventId = payload?.id;
  const type = payload?.type;
  const orderId = payload?.data?.order_id;
  const amount = payload?.data?.amount;

  if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 160) {
    fail('Webhook event id is required', 400, 'INVALID_EVENT');
  }
  if (typeof type !== 'string' || !type.trim()) {
    fail('Webhook event type is required', 400, 'INVALID_EVENT');
  }
  if (typeof orderId !== 'string' || !orderId.trim()) {
    fail('Webhook data.order_id is required', 400, 'INVALID_EVENT');
  }
  if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
    fail('Webhook data.amount must be a non-negative number', 400, 'INVALID_EVENT');
  }

  return transaction(() => {
    const existing = one('SELECT * FROM payment_events WHERE id=?', eventId);
    if (existing) {
      return { ok: true, duplicate: true, event_id: eventId, order_id: existing.order_id };
    }

    const order = one('SELECT * FROM orders WHERE id=?', orderId);
    if (!order) fail('Order not found', 404, 'ORDER_NOT_FOUND');

    const now = Date.now();
    if (type === 'payment.succeeded') {
      if (amount !== undefined && Math.abs(Number(amount) - Number(order.total)) > 0.01) {
        fail('Payment amount does not match order total', 400, 'AMOUNT_MISMATCH');
      }
      run(
        'INSERT INTO payment_events(id,order_id,type,amount,received_at) VALUES(?,?,?,?,?)',
        eventId, orderId, type, amount ?? order.total, now
      );
      if (order.payment_status !== 'SUCCEEDED') {
        run(
          "UPDATE orders SET payment_status='SUCCEEDED',paid_amount=?,paid_at=?,updated_at=? WHERE id=?",
          amount ?? order.total, now, now, orderId
        );
        event(orderId, 'payment.succeeded', { event_id: eventId, amount: amount ?? order.total });
      }
      return { ok: true, duplicate: false, event_id: eventId, order_id: orderId, payment_status: 'SUCCEEDED' };
    }

    if (type === 'payment.failed') {
      run(
        'INSERT INTO payment_events(id,order_id,type,amount,received_at) VALUES(?,?,?,?,?)',
        eventId, orderId, type, amount ?? null, now
      );
      if (order.payment_status !== 'SUCCEEDED') {
        run("UPDATE orders SET payment_status='FAILED',updated_at=? WHERE id=?", now, orderId);
        event(orderId, 'payment.failed', { event_id: eventId });
      }
      return { ok: true, duplicate: false, event_id: eventId, order_id: orderId, payment_status: order.payment_status === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED' };
    }

    run(
      'INSERT INTO payment_events(id,order_id,type,amount,received_at) VALUES(?,?,?,?,?)',
      eventId, orderId, type, amount ?? null, now
    );
    return { ok: true, duplicate: false, ignored: true, event_id: eventId, order_id: orderId };
  });
}
