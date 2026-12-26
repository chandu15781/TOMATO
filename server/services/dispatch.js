import { all, one, run, transaction, event, id, distanceKm, orderView } from '../models/store.js';

const getRadius = () => Number(process.env.DISPATCH_RADIUS_KM || 8);

export function enqueue(orderId, due = Date.now()) {
  run(
    'INSERT INTO dispatch_queue(order_id,due_at,attempts) VALUES(?,?,0) ON CONFLICT(order_id) DO UPDATE SET due_at=excluded.due_at',
    orderId, due
  );
}

export function dispatchTick() {
  const now = Date.now();
  const radius = getRadius();

  transaction(() => {
    // 1. Expire offers past their 30s acceptance deadline and re-queue their orders.
    const expired = all("SELECT * FROM offers WHERE state='PENDING' AND expires_at<=?", now);
    for (const offer of expired) {
      run("UPDATE offers SET state='EXPIRED' WHERE id=?", offer.id);
      enqueue(offer.order_id, now);
      event(offer.order_id, 'offer.expired', { offer_id: offer.id, rider_id: offer.rider_id });
    }

    // 2. Process due dispatch jobs (fair order: fewest attempts first, then earliest due_at).
    const jobs = all(
      'SELECT * FROM dispatch_queue WHERE due_at<=? ORDER BY attempts ASC, due_at ASC LIMIT 500',
      now
    );

    for (const job of jobs) {
      const order = one('SELECT * FROM orders WHERE id=?', job.order_id);
      if (
        !order ||
        order.status !== 'READY' ||
        order.rider_id ||
        one("SELECT id FROM offers WHERE order_id=? AND state='PENDING'", job.order_id)
      ) {
        run('DELETE FROM dispatch_queue WHERE order_id=?', job.order_id);
        continue;
      }

      const latDelta = radius / 111;
      const lngDelta = radius / (111 * Math.max(0.01, Math.cos((order.pickup_lat * Math.PI) / 180)));

      // Bounding-box filter via indexed (lat, lng, last_seen), capacity check includes pending offers.
      const candidates = all(
        `SELECT r.* FROM riders r
         WHERE r.last_seen > ?
           AND r.lat BETWEEN ? AND ?
           AND r.lng BETWEEN ? AND ?
           AND (
             (SELECT COUNT(*) FROM orders o WHERE o.rider_id=r.id AND o.status IN ('READY','PICKED_UP'))
             + (SELECT COUNT(*) FROM offers f WHERE f.rider_id=r.id AND f.state='PENDING' AND f.expires_at>?)
           ) < r.capacity
           AND NOT EXISTS (
             SELECT 1 FROM offers f WHERE f.order_id=? AND f.rider_id=r.id AND f.expires_at>?
           )`,
        now - 60000,
        order.pickup_lat - latDelta,
        order.pickup_lat + latDelta,
        order.pickup_lng - lngDelta,
        order.pickup_lng + lngDelta,
        now,
        order.id,
        now - 60000
      )
        .map(r => ({ ...r, distance: distanceKm(r.lat, r.lng, order.pickup_lat, order.pickup_lng) }))
        .filter(r => r.distance <= radius)
        .sort((a, b) => a.distance - b.distance);

      if (!candidates.length) {
        const nextAttempts = (job.attempts || 0) + 1;
        const backoffMs = Math.min(15000, 2000 + nextAttempts * 1000);
        run('UPDATE dispatch_queue SET due_at=?, attempts=? WHERE order_id=?', now + backoffMs, nextAttempts, order.id);
        continue;
      }

      const offerId = id();
      const rider = candidates[0];
      run("INSERT INTO offers(id,order_id,rider_id,state,expires_at) VALUES(?,?,?,'PENDING',?)", offerId, order.id, rider.id, now + 30000);
      run('DELETE FROM dispatch_queue WHERE order_id=?', order.id);
      event(order.id, 'offer.created', { offer_id: offerId, rider_id: rider.id, distance_km: Number(rider.distance.toFixed(3)) });
    }
  });
}

export function acceptOffer(riderId, offerId) {
  return transaction(() => {
    const offer = one('SELECT * FROM offers WHERE id=? AND rider_id=?', offerId, riderId);
    if (!offer) throw Object.assign(new Error('Offer not found'), { status: 404, code: 'OFFER_NOT_FOUND' });

    const order = one('SELECT * FROM orders WHERE id=?', offer.order_id);
    if (offer.state === 'ACCEPTED' && order.rider_id === riderId) return orderView(order);

    const now = Date.now();
    if (offer.state !== 'PENDING' || offer.expires_at <= now || order.status !== 'READY' || order.rider_id) {
      throw Object.assign(new Error('Offer is no longer available'), { status: 409, code: 'OFFER_EXPIRED' });
    }

    const rider = one('SELECT * FROM riders WHERE id=?', riderId);
    const occupied = one("SELECT COUNT(*) AS n FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP')", riderId).n;
    if (!rider || rider.last_seen <= now - 60000 || occupied >= rider.capacity) {
      throw Object.assign(new Error('Rider unavailable or at capacity'), { status: 409, code: 'RIDER_UNAVAILABLE' });
    }

    run("UPDATE offers SET state='ACCEPTED' WHERE id=?", offerId);
    run('UPDATE orders SET rider_id=?,updated_at=? WHERE id=?', riderId, now, order.id);
    event(order.id, 'rider.assigned', { rider_id: riderId, offer_id: offerId });
    return orderView(one('SELECT * FROM orders WHERE id=?', order.id));
  });
}
