const test = require('node:test');
const assert = require('node:assert/strict');
const { RedisRateLimiter, rateLimit } = require('../src/rate-limit');

test('Redis limiter uses hashed subjects and reports retry time', async () => {
  let args;
  const limiter = new RedisRateLimiter({ eval: async (_script, options) => { args = options; return [11, 4500]; } });
  const result = await limiter.check('auth', '127.0.0.1', 10, 60000);
  assert.equal(result.allowed, false);
  assert.equal(result.retryAfter, 5);
  assert.ok(!args.keys[0].includes('127.0.0.1'));
  assert.deepEqual(args.arguments, ['60000']);
});

test('limiter returns 429 and fails closed when Redis fails', async () => {
  let status, headers = {}, body;
  const res = { set(k, v) { headers[k] = v; return this; }, status(v) { status = v; return this; }, json(v) { body = v; return this; } };
  await rateLimit({ check: async () => ({ allowed: false, retryAfter: 8 }) }, 'auth', 1, 1000)({ ip: 'x' }, res, () => assert.fail());
  assert.equal(status, 429); assert.equal(headers['Retry-After'], '8');
  await rateLimit({ check: async () => { throw new Error('offline'); } }, 'auth', 1, 1000)({ ip: 'x' }, res, () => assert.fail());
  assert.equal(status, 503); assert.equal(body.error, 'Service temporarily unavailable');
});
