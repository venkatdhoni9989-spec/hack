export function createRateLimiter({ maxRequests = 30, windowMs = 60_000, keyPrefix = 'global' } = {}) {
  const buckets = new Map();

  // Periodic cleanup of expired buckets to prevent memory growth
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => now - t < windowMs);
      if (fresh.length === 0) buckets.delete(key);
      else buckets.set(key, fresh);
    }
  }, Math.max(windowMs, 30_000));
  if (cleanupTimer.unref) cleanupTimer.unref();

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const identity = req.user ? `user:${req.user.id}` : `ip:${req.ip}`;
    const key = `${keyPrefix}:${identity}`;
    const existing = buckets.get(key) || [];
    const recent = existing.filter((t) => now - t < windowMs);

    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.ceil((windowMs - (now - recent[0])) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      return res.status(429).json({
        error: 'Too many requests. Please slow down and try again shortly.',
        retryAfterSeconds: Math.max(1, retryAfterSec),
      });
    }

    recent.push(now);
    buckets.set(key, recent);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - recent.length)));
    next();
  };
}

export function sanitizeTextInput(text, maxLength = 2000) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLength);
}
