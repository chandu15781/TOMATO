import { all, one, run, transaction, id, event, orderView } from './store.js';
import { fail } from '../middleware/validation.js';
import { enqueue } from '../services/dispatch.js';

export { orderView } from './store.js';

export const getOrder = key => one('SELECT * FROM orders WHERE id=?', key) || fail('Order not found', 404, 'ORDER_NOT_FOUND');

export const transitions = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: []
};

export function canAccessOrder(user, order) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'customer') return !order.customer_id || order.customer_id === user.id;
  if (user.role === 'restaurant') return !order.restaurant_id || order.restaurant_id === user.id;
  if (user.role === 'rider') {
    if (order.rider_id === user.id) return true;
    const pendingOffer = one(
      "SELECT id FROM offers WHERE order_id=? AND rider_id=? AND state='PENDING' AND expires_at>?",
      order.id, user.id, Date.now()
    );
    return Boolean(pendingOffer);
  }
  return false;
}

export function assertOrderAccess(user, order) {
  if (!canAccessOrder(user, order)) {
    fail('You do not have access to this order', 403, 'FORBIDDEN');
  }
}

export function createOrderRecord(key, { customer, restaurant, pickup, dropoff, total, customer_id = null, restaurant_id = null }) {
  const fingerprint = JSON.stringify([
    customer.trim(),
    restaurant.trim(),
    pickup.lat,
    pickup.lng,
    dropoff.lat,
    dropoff.lng,
    total,
    customer_id,
    restaurant_id
  ]);
  return transaction(() => {
    const existing = one('SELECT * FROM orders WHERE idem=?', key);
    if (existing) {
      if (existing.customer_id && customer_id && existing.customer_id !== customer_id) {
        fail('Idempotency key already used by another account', 409, 'IDEMPOTENCY_CONFLICT');
      }
      if (existing.fingerprint !== fingerprint) {
        fail('Idempotency key used with different order data', 409, 'IDEMPOTENCY_CONFLICT');
      }
      return { order: orderView(existing), created: false };
    }
    const orderId = 'TM-' + id().slice(0, 8).toUpperCase();
    const now = Date.now();
    run(
      `INSERT INTO orders(
        id,customer,restaurant,pickup_lat,pickup_lng,drop_lat,drop_lng,
        total,status,rider_id,idem,fingerprint,created_at,updated_at,
        customer_id,restaurant_id,payment_status
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      orderId, customer.trim(), restaurant.trim(),
      pickup.lat, pickup.lng, dropoff.lat, dropoff.lng,
      total, 'PLACED', null, key, fingerprint, now, now,
      customer_id, restaurant_id, 'PENDING'
    );
    event(orderId, 'order.status', { status: 'PLACED' });
    return { order: orderView(getOrder(orderId)), created: true };
  });
}

function assertTransitionRole(user, order, status) {
  if (!user || user.role === 'admin') return;
  if (status === 'ACCEPTED' || status === 'READY') {
    if (user.role !== 'restaurant') {
      fail('Only a restaurant or admin can mark an order ACCEPTED or READY', 403, 'FORBIDDEN');
    }
    return;
  }
  if (status === 'PICKED_UP' || status === 'DELIVERED') {
    if (user.role !== 'rider') {
      fail('Only the assigned rider or admin can mark an order PICKED_UP or DELIVERED', 403, 'FORBIDDEN');
    }
    return;
  }
  if (status === 'CANCELLED') {
    if (user.role === 'customer') {
      if (!['PLACED', 'ACCEPTED'].includes(order.status)) {
        fail('Customers can only cancel orders before they are ready', 409, 'ILLEGAL_TRANSITION');
      }
      return;
    }
    if (user.role === 'restaurant') return;
    fail('Riders cannot cancel orders', 403, 'FORBIDDEN');
  }
}

export function updateOrderStatus(orderId, status, user = null) {
  const validStatuses = Object.keys(transitions);
  if (typeof status !== 'string' || !validStatuses.includes(status)) {
    fail(`Status must be one of: ${validStatuses.join(', ')}`, 400, 'INVALID_STATUS');
  }
  const requirePayment = process.env.REQUIRE_PAYMENT_FOR_ACCEPT !== 'false';

  return transaction(() => {
    const order = getOrder(orderId);
    if (user && user.role !== 'admin') assertOrderAccess(user, order);

    if (order.status === status) return orderView(order);
    if (!transitions[order.status]?.includes(status)) {
      fail(`Illegal order transition from ${order.status} to ${status}`, 409, 'ILLEGAL_TRANSITION');
    }
    assertTransitionRole(user, order, status);

    if (status === 'ACCEPTED' && requirePayment && order.payment_status !== 'SUCCEEDED') {
      fail('Payment must succeed before an order can be accepted', 402, 'PAYMENT_REQUIRED');
    }
    if (status === 'PICKED_UP' && !order.rider_id) {
      fail('A rider must accept the order first', 409, 'RIDER_REQUIRED');
    }

    const now = Date.now();
    const bindRestaurantId = !order.restaurant_id && user?.role === 'restaurant' ? user.id : order.restaurant_id;
    const freedRider = (status === 'CANCELLED' || status === 'DELIVERED') && Boolean(order.rider_id);

    if (status === 'CANCELLED') {
      run("UPDATE offers SET state='CANCELLED' WHERE order_id=? AND state='PENDING'", order.id);
      run('DELETE FROM dispatch_queue WHERE order_id=?', order.id);
      run(
        'UPDATE orders SET status=?,rider_id=NULL,restaurant_id=?,updated_at=? WHERE id=?',
        status, bindRestaurantId, now, order.id
      );
    } else {
      run(
        'UPDATE orders SET status=?,restaurant_id=?,updated_at=? WHERE id=?',
        status, bindRestaurantId, now, order.id
      );
    }

    if (status === 'READY') enqueue(order.id, now);
    if (freedRider) run('UPDATE dispatch_queue SET due_at=? WHERE due_at>?', now, now);
    event(order.id, 'order.status', { status, actor: user?.id || null });
    return orderView(getOrder(order.id));
  });
}

export function findOrders(query, user = null) {
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit) || 20));
  const offset = Math.max(0, Number.parseInt(query.offset) || 0);
  const status = String(query.status || '');
  const q = '%' + String(query.q || '').slice(0, 120) + '%';

  const clauses = ["(?='' OR status=?)", '(id LIKE ? OR customer LIKE ? OR restaurant LIKE ?)'];
  const args = [status, status, q, q, q];

  if (user && user.role !== 'admin') {
    if (user.role === 'customer') {
      clauses.push('customer_id=?');
      args.push(user.id);
    } else if (user.role === 'restaurant') {
      clauses.push('(restaurant_id=? OR restaurant_id IS NULL)');
      args.push(user.id);
    } else if (user.role === 'rider') {
      clauses.push('rider_id=?');
      args.push(user.id);
    }
  }

  const where = ' WHERE ' + clauses.join(' AND ');
  const rows = all('SELECT * FROM orders' + where + ' ORDER BY created_at DESC LIMIT ? OFFSET ?', ...args, limit, offset);
  return {
    orders: rows.map(orderView),
    total: one('SELECT COUNT(*) n FROM orders' + where, ...args).n
  };
}

export function readOrderTimeline(orderId) {
  const order = getOrder(orderId);
  const timeline = all('SELECT kind,payload,created_at FROM events WHERE order_id=? ORDER BY seq', orderId)
    .map(e => ({ ...e, payload: JSON.parse(e.payload) }));
  return { order: orderView(order), timeline };
}
