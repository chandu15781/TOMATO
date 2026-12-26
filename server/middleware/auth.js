import { verifyToken } from '../services/auth.js';
import { fail } from './validation.js';

function extractToken(req) {
  const header = req.get('Authorization') || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  if (typeof req.query?.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export function requireAuth(req, _res, next) {
  const token = extractToken(req);
  if (!token) return next(Object.assign(new Error('Authentication token required'), { status: 401, code: 'UNAUTHORIZED' }));
  try {
    const claims = verifyToken(token);
    req.user = { id: claims.sub, role: claims.role, name: claims.name || claims.sub };
    return next();
  } catch (err) {
    return next(Object.assign(new Error(err.message || 'Invalid authentication token'), { status: 401, code: 'UNAUTHORIZED' }));
  }
}

export function requireRole(...allowed) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(Object.assign(new Error('Authentication token required'), { status: 401, code: 'UNAUTHORIZED' }));
    }
    if (!allowed.includes(req.user.role)) {
      return next(Object.assign(new Error(`Role '${req.user.role}' is not permitted for this action`), { status: 403, code: 'FORBIDDEN' }));
    }
    return next();
  };
}

export function assertSelfOrAdmin(user, resourceId, message = 'Forbidden') {
  if (user.role === 'admin' || user.id === resourceId) return;
  fail(message, 403, 'FORBIDDEN');
}
