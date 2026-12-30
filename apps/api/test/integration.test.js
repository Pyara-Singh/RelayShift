const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { createApp } = require('../src/app');

test('PostgreSQL meeting lifecycle and transactional outbox', { skip: !process.env.INTEGRATION_DATABASE_URL }, async () => {
  const pool = new Pool({ connectionString: process.env.INTEGRATION_DATABASE_URL });
  const client = await pool.connect();
  await client.query('BEGIN');
  const app = createApp({ query: (...args) => client.query(...args) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const suffix = randomUUID();
  const password = 'integration-password-123';
  async function request(path, body, token) {
    return fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  }
  try {
    for (const name of ['host', 'guest']) {
      const response = await request('/v1/auth/register', { email: `${name}-${suffix}@example.test`, password, displayName: name });
      assert.equal(response.status, 201);
    }
    const login = await request('/v1/auth/login', { email: `host-${suffix}@example.test`, password });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const created = await request('/v1/meetings', { title: 'Integration meeting' }, token);
    assert.equal(created.status, 201);
    const meeting = await created.json();
    const invite = await request(`/v1/meetings/${meeting.id}/members`, { email: `guest-${suffix}@example.test` }, token);
    assert.equal(invite.status, 201);
    const chat = await request(`/v1/chat/${meeting.join_code}`, { text: 'Hello' }, token);
    assert.equal(chat.status, 201);
    const history = await fetch(`${base}/v1/chat/${meeting.join_code}`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await history.json()).messages[0].body, 'Hello');
    const events = await client.query('SELECT event_type FROM outbox_events WHERE meeting_id = $1 ORDER BY id', [meeting.id]);
    assert.deepEqual(events.rows.map(row => row.event_type), ['meeting.created', 'member.added']);
    const audit = await client.query('SELECT event_type FROM audit_events WHERE meeting_id = $1 ORDER BY id', [meeting.id]);
    assert.deepEqual(audit.rows.map(row => row.event_type), ['meeting.created', 'member.added']);
    assert.equal((await request(`/v1/meetings/${meeting.id}/end`, {}, token)).status, 204);
    const afterEnd = await client.query('SELECT status FROM meetings WHERE id = $1', [meeting.id]);
    assert.equal(afterEnd.rows[0].status, 'ended');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
