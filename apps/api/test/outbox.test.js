const test = require('node:test');
const assert = require('node:assert/strict');
const { publishBatch } = require('../src/outbox');

test('outbox publishes event identity then marks the row in a transaction', async () => {
  const queries = [], messages = [];
  const client = { query: async (sql, args) => { queries.push({ sql, args }); return sql.startsWith('SELECT') ? { rows: [{ id: '42', event_type: 'member.added', meeting_id: 'm', actor_id: 'a', subject_id: 's', created_at: new Date('2026-01-01T00:00:00Z') }] } : {}; }, release() {} };
  const count = await publishBatch({ connect: async () => client }, { xAdd: async (...args) => messages.push(args) });
  assert.equal(count, 1);
  assert.equal(messages[0][2].eventId, '42');
  assert.match(queries[1].sql, /SKIP LOCKED/);
  assert.deepEqual(queries[2].args, ['42']);
  assert.equal(queries[3].sql, 'COMMIT');
});

test('outbox rolls back when stream publication fails', async () => {
  const queries = [];
  const client = { query: async sql => { queries.push(sql); return sql.startsWith('SELECT') ? { rows: [{ id: '1', event_type: 'meeting.created', meeting_id: 'm', actor_id: 'a', created_at: new Date() }] } : {}; }, release() {} };
  await assert.rejects(publishBatch({ connect: async () => client }, { xAdd: async () => { throw new Error('offline'); } }), /offline/);
  assert.equal(queries.at(-1), 'ROLLBACK');
  assert.ok(!queries.some(sql => sql.startsWith('UPDATE')));
});
