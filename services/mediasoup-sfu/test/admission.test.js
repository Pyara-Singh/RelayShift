const test = require('node:test');
const assert = require('node:assert/strict');
const { consumeJoinToken } = require('../admission');
test('join token reservation is atomic and expires with the token', async () => {
  const used = new Set();
  const redis = { set: async (key, value, options) => { assert.equal(value, 'used'); assert.deepEqual(options, { NX: true, EX: 30 }); if (used.has(key)) return null; used.add(key); return 'OK'; } };
  const claims = { jti: 'unique-id', exp: 1030 };
  assert.equal(await consumeJoinToken(redis, claims, 1000000), true);
  assert.equal(await consumeJoinToken(redis, claims, 1000000), false);
  assert.equal(await consumeJoinToken(redis, claims, 1030000), false);
});
