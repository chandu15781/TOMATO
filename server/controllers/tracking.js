import { bus, one, orderView } from '../models/store.js';
import { getOrder, assertOrderAccess } from '../models/orders.js';

function stream(req, res, orderId = null) {
  if (orderId) {
    const order = getOrder(orderId);
    assertOrderAccess(req.user, order);
  }

  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders();

  const send = (name, data, seq) => {
    if (res.writableEnded) return;
    res.write((seq ? `id: ${seq}\n` : '') + `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  let cursor = Number(req.get('Last-Event-ID')) || one('SELECT COALESCE(MAX(seq),0) n FROM events').n;
  send('snapshot', orderId ? orderView(getOrder(orderId)) : { connected: true }, cursor);

  const onOrder = payload => {
    if (!orderId || payload.orderId !== orderId) return;
    if (payload.seq) cursor = Math.max(cursor, payload.seq);
    send('update', orderView(getOrder(orderId)), payload.seq || undefined);
  };

  const onWorkspace = payload => {
    if (orderId) return;
    if (payload.seq) cursor = Math.max(cursor, payload.seq);
    send('update', { changed: true }, payload.seq || undefined);
  };

  if (orderId) bus.on('order', onOrder);
  else bus.on('workspace', onWorkspace);

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': heartbeat\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    bus.off('order', onOrder);
    bus.off('workspace', onWorkspace);
  });
}

export const trackOrder = (req, res) => stream(req, res, req.params.id);
export const liveWorkspace = (req, res) => stream(req, res);
