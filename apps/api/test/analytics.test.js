const test = require('node:test');
const assert = require('node:assert/strict');
const { processMessage, handleMessage } = require('../src/analytics');
const valid = { eventId: '42', type: 'meeting.created', meetingId: '00000000-0000-4000-8000-000000000001', actorId: '00000000-0000-4000-8000-000000000002', createdAt: '2026-01-01T00:00:00Z' };

test('analytics stores idempotently before acknowledging', async () => {
  const calls = [];
  const pool = { query: async (sql, values) => { calls.push('insert'); assert.match(sql, /ON CONFLICT \(event_id\) DO NOTHING/); assert.equal(values[0], '42'); } };
  const redis = { xAck: async (_stream, _group, id) => { calls.push(`ack:${id}`); } };
  await processMessage(pool, redis, { id: '1-0', message: valid });
  assert.deepEqual(calls, ['insert', 'ack:1-0']);
});

test('analytics leaves failed events unacknowledged', async () => {
  let acked = false;
  await assert.rejects(processMessage({ query: async () => { throw new Error('database unavailable'); } }, { xAck: async () => { acked = true; } }, { id: '1-0', message: valid }), /database unavailable/);
  assert.equal(acked, false);
});

test('invalid events are atomically moved to dead letter', async () => {
  let call;
  const redis = { eval: async (script, args) => { call = { script, args }; } };
  await handleMessage({}, redis, { id: '1-0', message: { eventId: 'invalid' } });
  assert.match(call.script, /XADD/);
  assert.match(call.script, /XACK/);
  assert.equal(call.args.keys[1], 'lesgomeet:analytics:dead-letter');
  assert.equal(call.args.arguments[1], '1-0');
});
