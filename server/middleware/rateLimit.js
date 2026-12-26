// Lightweight fixed-window rate limiter keyed by authenticated actor or client IP.
export function rateLimit(options = {}) {
  const buckets = new Map();
  let lastPrune = Date.now();

  return (req, res, next) => {
    if (req.path === '/health' || req.path === '/payments/webhook') return next();
    const windowMs = options.windowMs ?? Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);
    const max = options.max ?? Number(process.env.RATE_LIMIT_MAX || 6000);
    if (max <= 0) return next();

    const now = Date.now();
    if (now - lastPrune > windowMs) {
      lastPrune = now;
      for (const [k, b] of buckets) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const key = req.user?.id ? `u:${req.user.id}` : `ip:${req.ip || 'local'}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.set({
      'X-RateLimit-Limit': String(max),
      'X-RateLimit-Remaining': String(remaining),
      'X-RateLimit-Reset': String(Math.ceil(bucket.resetAt / 1000))
    });

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: `Rate limit exceeded. Retry in ${retryAfter}s.`
        }
      });
    }
    return next();
  };
}
