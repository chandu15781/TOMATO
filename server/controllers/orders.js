import { createOrderRecord, updateOrderStatus, findOrders, getOrder, orderView, assertOrderAccess } from '../models/orders.js';
import { event, one, run } from '../models/store.js';
import { fail, coord, label } from '../middleware/validation.js';

export function createOrder(req, res) {
  const key = req.get('Idempotency-Key');
  if (!label(key)) fail('An Idempotency-Key header is required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  const { customer, restaurant, pickup, dropoff, total, restaurant_id } = req.body || {};
  const customerName = label(customer) ? customer : (req.user?.name || req.user?.id);
  if (
    !label(customerName) ||
    !label(restaurant) ||
    !coord(pickup?.lat, pickup?.lng) ||
    !coord(dropoff?.lat, dropoff?.lng) ||
    !Number.isFinite(total) ||
    total <= 0 ||
    total > 100000
  ) {
    fail('Provide customer, restaurant, valid pickup and dropoff coordinates, and a positive total', 400, 'VALIDATION_ERROR');
  }
  if (restaurant_id !== undefined && restaurant_id !== null && !label(restaurant_id)) {
    fail('restaurant_id must be a non-empty string', 400, 'VALIDATION_ERROR');
  }
  const customerId = req.user?.role === 'customer' ? req.user.id : (label(req.body?.customer_id) ? req.body.customer_id : req.user?.id || null);
  const result = createOrderRecord(key, {
    customer: customerName,
    restaurant,
    pickup,
    dropoff,
    total,
    customer_id: customerId,
    restaurant_id: restaurant_id || null
  });
  res.status(result.created ? 201 : 200).json(result.order);
}

export function changeStatus(req, res) {
  res.json(updateOrderStatus(req.params.id, req.body?.status, req.user));
}

export function readOrder(req, res) {
  const order = getOrder(req.params.id);
  assertOrderAccess(req.user, order);
  res.json(orderView(order));
}

export function listOrders(req, res) {
  res.json(findOrders(req.query, req.user));
}

export function demoPayOrder(req, res) {
  if (process.env.DEMO_MODE === 'false') fail('Demo payments are disabled', 404, 'NOT_FOUND');
  const order = getOrder(req.params.id);
  assertOrderAccess(req.user, order);
  if (order.payment_status === 'SUCCEEDED') return res.json(orderView(order));
  const now = Date.now();
  run("UPDATE orders SET payment_status='SUCCEEDED',paid_amount=?,paid_at=?,updated_at=? WHERE id=?", order.total, now, now, order.id);
  event(order.id, 'payment.succeeded', { event_id: 'demo-pay-' + now, amount: order.total });
  return res.json(orderView(one('SELECT * FROM orders WHERE id=?', order.id)));
}
