const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyMembership } = require('../membership');
test('membership verification sends authenticated room and user identity', async () => {
  let request;
  const result = await verifyMembership('http://api:3002', 'secret', 'room', 'user', async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ allowed: true }) }; });
  assert.equal(result, true);
  assert.equal(request.url, 'http://api:3002/internal/membership/check');
  assert.equal(request.options.headers.authorization, 'Bearer secret');
  assert.deepEqual(JSON.parse(request.options.body), { roomId: 'room', userId: 'user' });
});
test('membership service failures do not grant access', async () => {
  await assert.rejects(verifyMembership('http://api', 'secret', 'room', 'user', async () => ({ ok: false })), /unavailable/);
  assert.equal(await verifyMembership('http://api', 'secret', 'room', 'user', async () => ({ ok: true, json: async () => ({ allowed: false }) })), false);
});
