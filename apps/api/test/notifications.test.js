const test = require('node:test');
const assert = require('node:assert/strict');
const { handleNotification } = require('../src/notifications');
const event = { eventId: '42', type: 'member.added', meetingId: '00000000-0000-4000-8000-000000000001', actorId: '00000000-0000-4000-8000-000000000002', subjectId: '00000000-0000-4000-8000-000000000003', createdAt: '2026-01-01T00:00:00Z' };

test('membership notification is stored idempotently before acknowledgment', async () => {
  const calls = [];
  await handleNotification({ query: async (sql, values) => { assert.match(sql, /ON CONFLICT \(event_id\) DO NOTHING/); assert.equal(values[1], event.subjectId); calls.push('insert'); } }, { xAck: async () => calls.push('ack') }, { id: '1-0', message: event });
  assert.deepEqual(calls, ['insert', 'ack']);
});

test('invalid membership events go to dead letter', async () => {
  let target;
  await handleNotification({}, { eval: async (_script, options) => { target = options.keys[1]; } }, { id: '1-0', message: { ...event, subjectId: '' } });
  assert.equal(target, 'lesgomeet:notifications:dead-letter');
});
