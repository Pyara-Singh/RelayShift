const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

test('meeting creation validates input and persists a generated code', async () => {
  let saved;
  const pool = { query: async (sql, values) => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'owner' }] };
    saved = values; return { rows: [{ id: values[0], join_code: values[1], title: values[2] }] };
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/v1/meetings`;
  try {
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${'a'.repeat(43)}` };
    const anonymous = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(anonymous.status, 401);
    const invalid = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ title: ' ' }) });
    assert.equal(invalid.status, 400);
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ title: ' Design review ' }) });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.title, 'Design review');
    assert.match(body.join_code, /^[A-Za-z0-9_-]{16}$/);
    assert.equal(saved[0], body.id);
    assert.equal(saved[3], 'owner');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('authenticated users can exchange a meeting code for a scoped token', async () => {
  const oldSecret = process.env.JOIN_TOKEN_SECRET;
  process.env.JOIN_TOKEN_SECRET = 'x'.repeat(32);
  const pool = { query: async (sql) => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'guest' }] };
    if (sql.startsWith('SELECT m.id, m.join_code')) return { rows: [{ id: 'meeting-id', join_code: 'abcdefghijklmnop', role: 'participant', display_name: 'Guest' }] };
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/meeting-joins`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${'a'.repeat(43)}` }, body: JSON.stringify({ code: 'abcdefghijklmnop' }) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.meetingId, 'meeting-id');
    assert.equal(body.role, 'participant');
    const { verifyJoinToken } = require('../../../packages/contracts/join-token');
    assert.equal(verifyJoinToken(body.token, process.env.JOIN_TOKEN_SECRET, body.roomId).role, 'participant');
  } finally {
    if (oldSecret === undefined) delete process.env.JOIN_TOKEN_SECRET; else process.env.JOIN_TOKEN_SECRET = oldSecret;
    await new Promise(resolve => server.close(resolve));
  }
});

test('join is denied when the authenticated user is not a member', async () => {
  const oldSecret = process.env.JOIN_TOKEN_SECRET;
  process.env.JOIN_TOKEN_SECRET = 'x'.repeat(32);
  const pool = { query: async sql => sql.startsWith('SELECT user_id') ? { rows: [{ user_id: 'outsider' }] } : { rows: [] } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/meeting-joins`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${'a'.repeat(43)}` }, body: JSON.stringify({ code: 'abcdefghijklmnop' }) });
    assert.equal(response.status, 404);
  } finally {
    if (oldSecret === undefined) delete process.env.JOIN_TOKEN_SECRET; else process.env.JOIN_TOKEN_SECRET = oldSecret;
    await new Promise(resolve => server.close(resolve));
  }
});

test('audit history is only returned to the meeting owner', async () => {
  let isOwner = false;
  const pool = { query: async sql => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'user' }] };
    if (sql.startsWith('SELECT id FROM meetings')) return { rowCount: isOwner ? 1 : 0 };
    if (sql.startsWith('SELECT id, actor_id')) return { rows: [{ event_type: 'meeting.created' }] };
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/meetings/00000000-0000-4000-8000-000000000001/audit-events`;
    const options = { headers: { authorization: `Bearer ${'a'.repeat(43)}` } };
    assert.equal((await fetch(url, options)).status, 404);
    isOwner = true;
    const response = await fetch(url, options);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).events[0].event_type, 'meeting.created');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('participant removal requires authentication and an owner-authorized database result', async () => {
  let allowed = false;
  const pool = { query: async sql => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'actor' }] };
    if (sql.startsWith('WITH removed')) return { rowCount: allowed ? 1 : 0, rows: allowed ? [{ user_id: 'participant' }] : [] };
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/meetings/00000000-0000-4000-8000-000000000001/members/00000000-0000-4000-8000-000000000002`;
    assert.equal((await fetch(url, { method: 'DELETE' })).status, 401);
    const options = { method: 'DELETE', headers: { authorization: `Bearer ${'a'.repeat(43)}` } };
    assert.equal((await fetch(url, options)).status, 404);
    allowed = true;
    assert.equal((await fetch(url, options)).status, 204);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('meeting list requires authentication and uses the session user', async () => {
  let queryValues;
  const pool = { query: async (sql, values) => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'member-1' }] };
    if (sql.startsWith('SELECT m.id')) { queryValues = values; return { rows: [{ title: 'Team', role: 'participant' }] }; }
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/meetings`;
    assert.equal((await fetch(url)).status, 401);
    const response = await fetch(url, { headers: { authorization: `Bearer ${'a'.repeat(43)}` } });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).meetings[0].role, 'participant');
    assert.deepEqual(queryValues, ['member-1']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('notification read status is scoped to the session user', async () => {
  let values;
  const pool = { query: async (sql, args) => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'recipient' }] };
    if (sql.startsWith('UPDATE notifications')) { values = args; return { rowCount: 0 }; }
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/notifications/7/read`, { method: 'POST', headers: { authorization: `Bearer ${'a'.repeat(43)}` } });
    assert.equal(response.status, 404);
    assert.deepEqual(values, ['7', 'recipient']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('chat rejects non-members and stores authorized messages', async () => {
  let member = false;
  const pool = { query: async (sql, args) => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'sender' }] };
    if (sql.startsWith('WITH saved AS (INSERT INTO chat_messages')) return member ? { rowCount: 1, rows: [{ id: args[0], body: args[2], display_name: 'Sender' }] } : { rowCount: 0, rows: [] };
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/chat/abcdefghijklmnop`;
    const options = { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${'a'.repeat(43)}` }, body: JSON.stringify({ text: ' Hello ' }) };
    assert.equal((await fetch(url, options)).status, 404);
    member = true;
    const response = await fetch(url, options);
    assert.equal(response.status, 201);
    assert.equal((await response.json()).body, 'Hello');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('internal membership check requires service credentials and reports database membership', async () => {
  const previous = process.env.INTERNAL_API_SECRET;
  process.env.INTERNAL_API_SECRET = 's'.repeat(32);
  const pool = { query: async (_sql, args) => ({ rowCount: args[1] === '00000000-0000-4000-8000-000000000001' ? 1 : 0 }) };
  const server = createApp(pool).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/internal/membership/check`;
    const body = JSON.stringify({ roomId: 'abcdefghijklmnop', userId: '00000000-0000-4000-8000-000000000001' });
    assert.equal((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${'s'.repeat(32)}` }, body });
    assert.equal((await response.json()).allowed, true);
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_API_SECRET; else process.env.INTERNAL_API_SECRET = previous;
    await new Promise(resolve => server.close(resolve));
  }
});

test('ending a meeting requires the owner and only changes an active meeting', async () => {
  let allowed = false;
  const events = [];
  const pool = { query: async sql => {
    if (sql.startsWith('SELECT user_id')) return { rows: [{ user_id: 'actor' }] };
    if (sql.startsWith('WITH ended')) return { rowCount: allowed ? 1 : 0, rows: allowed ? [{ join_code: 'abcdefghijklmnop' }] : [] };
    throw new Error('Unexpected query');
  } };
  const server = createApp(pool, null, { publishRealtimeEvent: async event => events.push(event) }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/meetings/00000000-0000-4000-8000-000000000001/end`;
    const options = { method: 'POST', headers: { authorization: `Bearer ${'a'.repeat(43)}` } };
    assert.equal((await fetch(url, options)).status, 404);
    allowed = true;
    assert.equal((await fetch(url, options)).status, 204);
    assert.deepEqual(events, [{ type: 'meeting.ended', roomId: 'abcdefghijklmnop' }]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('health checks share a short-lived cached database result', async () => {
  let checks = 0;
  const pool = { query: async () => { checks += 1; return { rows: [] }; } };
  const server = createApp(pool, null, { healthCheckCacheMs: 10000 }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/health`;
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await fetch(url)).status, 200);
    assert.equal(checks, 1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
