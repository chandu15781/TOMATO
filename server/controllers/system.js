import { signToken } from '../services/auth.js';
import { fail } from '../middleware/validation.js';

export const health = (_req, res) => res.json({ status: 'ok' });

export function demoToken(_req, res) {
  if (process.env.DEMO_MODE === 'false') {
    fail('Demo auth is disabled', 404, 'NOT_FOUND');
  }
  const token = signToken({ sub: 'demo-admin', role: 'admin', name: 'Tomato Operations' }, 86400);
  res.json({ token, role: 'admin', id: 'demo-admin' });
}
