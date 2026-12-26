import { randomUUID } from 'node:crypto';
import { ensureActor, transaction } from '../models/store.js';
import { createRider } from '../models/riders.js';
import { signToken } from '../services/auth.js';
import { fail, coord } from '../middleware/validation.js';

function checkCount(value, name) {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0 || value > 500) {
    fail(`${name} must be an integer between 0 and 500`, 400, 'VALIDATION_ERROR');
  }
  return value;
}

export function createEvalActors(req, res) {
  if (process.env.ENABLE_EVAL_HOOKS !== 'true') {
    fail('Eval hooks are disabled', 404, 'NOT_FOUND');
  }

  const body = req.body || {};
  const riderCount = checkCount(body.riders, 'riders');
  const restaurantCount = checkCount(body.restaurants, 'restaurants');
  const customerCount = checkCount(body.customers, 'customers');
  const capacity = body.rider_capacity === undefined ? 2 : body.rider_capacity;

  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 20) {
    fail('rider_capacity must be an integer between 1 and 20', 400, 'VALIDATION_ERROR');
  }

  const near = body.near || { lat: 37.774, lng: -122.421 };
  if (!coord(near?.lat, near?.lng)) {
    fail('near must contain valid lat and lng coordinates', 400, 'VALIDATION_ERROR');
  }

  const result = transaction(() => {
    const riders = [];
    const restaurants = [];
    const customers = [];

    for (let i = 0; i < riderCount; i++) {
      const riderId = `eval-rider-${randomUUID().slice(0, 8)}`;
      const angle = (i / Math.max(1, riderCount)) * Math.PI * 2;
      const lat = near.lat + Math.sin(angle) * 0.0015;
      const lng = near.lng + Math.cos(angle) * 0.0015;
      const name = `Eval Rider ${i + 1}`;
      createRider({ id: riderId, name, capacity, lat, lng, demo: 0 });
      ensureActor(riderId, 'rider', name);
      riders.push({ id: riderId, token: signToken({ sub: riderId, role: 'rider', name }), capacity });
    }

    for (let i = 0; i < restaurantCount; i++) {
      const restaurantId = `eval-rest-${randomUUID().slice(0, 8)}`;
      const name = `Eval Restaurant ${i + 1}`;
      ensureActor(restaurantId, 'restaurant', name);
      restaurants.push({ id: restaurantId, token: signToken({ sub: restaurantId, role: 'restaurant', name }) });
    }

    for (let i = 0; i < customerCount; i++) {
      const customerId = `eval-cust-${randomUUID().slice(0, 8)}`;
      const name = `Eval Customer ${i + 1}`;
      ensureActor(customerId, 'customer', name);
      customers.push({ id: customerId, token: signToken({ sub: customerId, role: 'customer', name }) });
    }

    return { riders, restaurants, customers };
  });

  res.status(201).json(result);
}
