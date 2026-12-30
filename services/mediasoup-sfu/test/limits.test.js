const test = require('node:test');
const assert = require('node:assert/strict');
const { EventLimiter, ResourceQuota } = require('../limits');
test('event limiter caps a time window and recovers in the next window', () => {
  let now = 0;
  const limiter = new EventLimiter(2, 1000, () => now);
  assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
  now = 1000;
  assert.equal(limiter.allow(), true);
});
test('pending resource creation counts toward the per-peer limit', () => {
  const quota = new ResourceQuota();
  assert.equal(quota.reserve(1, 2), true);
  assert.equal(quota.reserve(1, 2), false);
  quota.release();
  assert.equal(quota.reserve(1, 2), true);
});
