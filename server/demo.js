import { all, one, run, transaction, id, event, notifyOrder, notifyWorkspace } from './models/store.js';
import { enqueue, acceptOffer } from './services/dispatch.js';

const names = ['Aarav Sharma','Priya Nair','Rohan Verma','Ananya Iyer','Karthik Reddy','Sneha Kulkarni','Vikram Singh','Meera Joshi','Arjun Patel','Divya Menon','Siddharth Rao','Kavya Deshmukh','Rahul Gupta','Pooja Bhatt','Nikhil Jain','Riya Chatterjee','Manish Yadav','Aditi Malhotra'];
const places = ['Dakshin Spice','Punjab Rasoi','Biryani Darbar','Malabar Kitchen','Tandoor Junction','Udupi Bhavan','Dilli Chaat House','Royal Curry Co.'];

export function seedDemo() {
  if (one('SELECT COUNT(*) n FROM riders').n || one('SELECT COUNT(*) n FROM orders').n) return;
  const now = Date.now();
  transaction(() => {
    names.forEach((name, i) => {
      const lat = 37.774 + Math.sin(i * 2.4) * 0.019;
      const lng = -122.421 + Math.cos(i * 2.4) * 0.031;
      run('INSERT INTO riders(id,name,capacity,lat,lng,last_seen,demo) VALUES(?,?,?,?,?,?,1)', 'rider-' + (i + 1), name, 2, lat, lng, now);
    });
    for (let i = 0; i < 42; i++) {
      const status = i < 5 ? 'PICKED_UP' : i < 9 ? 'READY' : i < 12 ? 'ACCEPTED' : 'DELIVERED';
      const orderId = 'TM-' + String(1042 - i);
      const lat = 37.774 + Math.sin(i * 1.9) * 0.014;
      const lng = -122.421 + Math.cos(i * 1.9) * 0.023;
      const rider = i < 5 ? 'rider-' + (i + 1) : null;
      const created = now - (i * 3 + 2) * 60000;
      const total = 18.5 + (i % 7) * 3.25;
      run(
        `INSERT INTO orders(
          id,customer,restaurant,pickup_lat,pickup_lng,drop_lat,drop_lng,
          total,status,rider_id,idem,fingerprint,created_at,updated_at,
          payment_status,paid_amount,paid_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId,
        ['Vihaan Kapoor', 'Ishita Banerjee', 'Devansh Mishra', 'Neha Agarwal', 'Ritesh Pandey'][i % 5],
        places[i % places.length],
        lat, lng, lat + 0.007, lng + 0.006,
        total, status, rider, 'demo-' + i, 'demo', created, created + 60000,
        'SUCCEEDED', total, created
      );
      if (status === 'READY') enqueue(orderId);
      event(orderId, 'order.status', { status });
    }
  });
}

export function moveDemoRiders() {
  const riders = all('SELECT * FROM riders WHERE demo=1');
  const now = Date.now();
  transaction(() => {
    for (const r of riders) {
      const target = one("SELECT * FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP') ORDER BY created_at LIMIT 1", r.id);
      const targetLat = target?.status === 'READY' ? target.pickup_lat : target?.drop_lat;
      const targetLng = target?.status === 'READY' ? target.pickup_lng : target?.drop_lng;
      const phase = now / 30000 + names.indexOf(r.name);
      const lat = target ? (r.lat * 0.94 + targetLat * 0.06) : r.lat + Math.sin(phase) * 0.00004;
      const lng = target ? (r.lng * 0.94 + targetLng * 0.06) : r.lng + Math.cos(phase) * 0.00004;
      run('UPDATE riders SET lat=?,lng=?,last_seen=? WHERE id=?', lat, lng, now, r.id);
      if (target) notifyOrder(target.id);
    }
    notifyWorkspace({ kind: 'demo.motion' });
  });
}

export function acceptDemoOffers() {
  for (const f of all("SELECT f.* FROM offers f JOIN riders r ON r.id=f.rider_id WHERE f.state='PENDING' AND r.demo=1")) {
    try { acceptOffer(f.rider_id, f.id); } catch { /* The next worker tick handles expiry. */ }
  }
}

let lastCreated = 0;
export function advanceDemo() {
  const now = Date.now();
  transaction(() => {
    for (const o of all("SELECT * FROM orders WHERE idem LIKE 'demo-%' AND status IN ('PLACED','ACCEPTED','READY','PICKED_UP')")) {
      const age = now - o.updated_at;
      const next = o.status === 'PLACED' && age > 8000 ? 'ACCEPTED'
        : o.status === 'ACCEPTED' && age > 15000 ? 'READY'
        : o.status === 'READY' && o.rider_id && age > 25000 ? 'PICKED_UP'
        : o.status === 'PICKED_UP' && age > 90000 ? 'DELIVERED'
        : null;
      if (!next) continue;
      run('UPDATE orders SET status=?,updated_at=? WHERE id=?', next, now, o.id);
      if (next === 'READY') enqueue(o.id);
      event(o.id, 'order.status', { status: next });
    }
    if (now - lastCreated > 30000) {
      lastCreated = now;
      const key = id();
      const lat = 37.774 + Math.sin(now / 50000) * 0.012;
      const lng = -122.421 + Math.cos(now / 50000) * 0.018;
      const orderId = 'TM-' + key.slice(0, 8).toUpperCase();
      run(
        `INSERT INTO orders(
          id,customer,restaurant,pickup_lat,pickup_lng,drop_lat,drop_lng,
          total,status,rider_id,idem,fingerprint,created_at,updated_at,
          payment_status,paid_amount,paid_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId, 'City customer', places[Math.floor(now / 30000) % places.length],
        lat, lng, lat + 0.004, lng + 0.005, 24.5, 'PLACED', null, 'demo-live-' + key, 'demo', now, now,
        'SUCCEEDED', 24.5, now
      );
      event(orderId, 'order.status', { status: 'PLACED' });
    }
  });
}
