import { recordRiderLocation, findOffers, createRider, findRiders } from '../models/riders.js';
import { acceptOffer } from '../services/dispatch.js';
import { fail, coord, label } from '../middleware/validation.js';
import { assertSelfOrAdmin } from '../middleware/auth.js';

export function recordLocation(req, res) {
  assertSelfOrAdmin(req.user, req.params.id, 'Riders can only update their own location');
  const { lat, lng } = req.body || {};
  if (!coord(lat, lng)) fail('Valid latitude and longitude are required', 400, 'VALIDATION_ERROR');
  recordRiderLocation(req.params.id, lat, lng);
  res.json({ ok: true });
}

export function listOffers(req, res) {
  assertSelfOrAdmin(req.user, req.params.id, 'Riders can only view their own offers');
  res.json({ offers: findOffers(req.params.id) });
}

export function registerRider(req, res) {
  const { name, capacity, lat, lng } = req.body || {};
  if (!label(name) || !Number.isInteger(capacity) || capacity < 1 || capacity > 20 || !coord(lat, lng)) {
    fail('Provide a name, capacity from 1 to 20, and valid coordinates', 400, 'VALIDATION_ERROR');
  }
  res.status(201).json(createRider({ name, capacity, lat, lng }));
}

export function acceptRiderOffer(req, res) {
  assertSelfOrAdmin(req.user, req.params.id, 'Riders can only accept their own offers');
  res.json(acceptOffer(req.params.id, req.params.offerId));
}

export function listRiders(req, res) {
  res.json({ riders: findRiders(req.user) });
}
