const { createHash } = require('node:crypto');

const SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

class RedisRateLimiter {
  constructor(client) { this.client = client; }
  async check(bucket, subject, limit, windowMs) {
    const digest = createHash('sha256').update(subject).digest('hex');
    const [count, ttl] = await this.client.eval(SCRIPT, { keys: [`ratelimit:${bucket}:${digest}`], arguments: [String(windowMs)] });
    return { allowed: count <= limit, retryAfter: Math.max(1, Math.ceil(ttl / 1000)) };
  }
}

function rateLimit(limiter, bucket, limit, windowMs) {
  return async (req, res, next) => {
    if (!limiter) return next();
    try {
      const result = await limiter.check(bucket, req.ip, limit, windowMs);
      if (!result.allowed) return res.set('Retry-After', String(result.retryAfter)).status(429).json({ error: 'Too many requests' });
      next();
    } catch (error) {
      console.error('Rate limiter unavailable:', error.message);
      res.status(503).json({ error: 'Service temporarily unavailable' });
    }
  };
}
module.exports = { RedisRateLimiter, rateLimit };
