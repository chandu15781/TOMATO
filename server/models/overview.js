import { all, orderView } from './store.js';
import { findRiders } from './riders.js';
export function workspaceOverview() {
  const riders=findRiders();
  const counts=Object.fromEntries(all('SELECT status,COUNT(*) n FROM orders GROUP BY status').map(r=>[r.status,r.n]));
  const recent=all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 8').map(orderView);
  const active=all("SELECT * FROM orders WHERE status IN ('READY','PICKED_UP') ORDER BY created_at DESC LIMIT 30").map(orderView);
  const activity=all("SELECT * FROM events WHERE order_id IS NOT NULL AND kind IN ('order.status','rider.assigned','offer.created') ORDER BY seq DESC LIMIT 6")
    .map(e=>({...e,payload:JSON.parse(e.payload)}));
  return {riders,counts,recent,active,activity,now:Date.now()};
}
