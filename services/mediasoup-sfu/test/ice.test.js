const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { iceServers } = require('../ice');
const { loadConfig } = require('../config');

test('TURN credentials expire and use the configured shared secret', () => {
  const config = { stunUrls: ['stun:example.test'], turnUrls: ['turn:example.test'], turnSecret: 's'.repeat(32), turnTtl: 3600 };
  const result = iceServers(config, 'socket-id', 1000000);
  assert.equal(result[1].username, '4600:socket-id');
  assert.equal(result[1].credential, createHmac('sha1', config.turnSecret).update(result[1].username).digest('base64'));
});
test('TURN configuration rejects a missing shared secret', () => {
  const prior = process.env.TURN_URLS;
  const previousSecret = process.env.TURN_SECRET;
  process.env.TURN_URLS = 'turn:example.test'; delete process.env.TURN_SECRET;
  try { assert.throws(() => loadConfig(), /TURN_SECRET/); }
  finally { if (prior === undefined) delete process.env.TURN_URLS; else process.env.TURN_URLS = prior; if (previousSecret === undefined) delete process.env.TURN_SECRET; else process.env.TURN_SECRET = previousSecret; }
});
