import { all, one, run, transaction, id, event, notifyOrder, notifyWorkspace } from './store.js';
import { fail } from '../middleware/validation.js';

export function recordRiderLocation(riderId, lat, lng) {
  transaction(() => {
    if (!one('SELECT id FROM riders WHERE id=?', riderId)) fail('Rider not found', 404, 'RIDER_NOT_FOUND');
    const now = Date.now();
    // Overwrite single current-location row (O(1) storage per rider) instead of appending history.
    run('UPDATE riders SET lat=?,lng=?,last_seen=? WHERE id=?', lat, lng, now, riderId);
    const activeOrders = all(
      "SELECT id FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP')",
      riderId
    );
    // Push live updates via in-process pub/sub without bloating the durable events table.
    for (const o of activeOrders) notifyOrder(o.id);
    notifyWorkspace({ kind: 'rider.location', id: riderId });
  });
}

export function findOffers(riderId) {
  if (!one('SELECT id FROM riders WHERE id=?', riderId)) fail('Rider not found', 404, 'RIDER_NOT_FOUND');
  return all(
    "SELECT id AS offer_id,order_id FROM offers WHERE rider_id=? AND state='PENDING' AND expires_at>?",
    riderId, Date.now()
  );
}

export function createRider({ name, capacity, lat, lng, id: customId = null, demo = 0 }) {
  const riderId = customId || 'rider-' + id().slice(0, 8);
  run('INSERT INTO riders VALUES(?,?,?,?,?,?,?)', riderId, name.trim(), capacity, lat, lng, Date.now(), demo ? 1 : 0);
  event(null, 'rider.created', { id: riderId });
  return one('SELECT * FROM riders WHERE id=?', riderId);
}

export function findRiders(user = null) {
  const now = Date.now();
  const rows = user && user.role === 'rider'
    ? all(
      `SELECT r.*, (SELECT COUNT(*) FROM orders o WHERE o.rider_id=r.id AND o.status IN ('READY','PICKED_UP')) AS load
       FROM riders r WHERE r.id=?`,
      user.id
    )
    : all(
      `SELECT r.*, (SELECT COUNT(*) FROM orders o WHERE o.rider_id=r.id AND o.status IN ('READY','PICKED_UP')) AS load
       FROM riders r ORDER BY r.name`
    );
  return rows.map(r => ({ ...r, online: r.last_seen > now - 60000 }));
}
