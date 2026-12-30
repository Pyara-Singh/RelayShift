const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { createClient } = require('redis');
const { createApp } = require('../src/app');
const { publishBatch } = require('../src/outbox');
const { handleNotification } = require('../src/notifications');
const { handleMessage } = require('../src/analytics');

test('PostgreSQL outbox delivers to Redis analytics and notification consumers', { skip: !process.env.INTEGRATION_DATABASE_URL || !process.env.INTEGRATION_REDIS_URL, timeout: 30000 }, async () => {
  const suffix = randomUUID().replaceAll('-', '');
  const schema = `test_${suffix}`;
  const stream = `test:${suffix}:events`;
  assert.match(schema, /^test_[a-f0-9]{32}$/);
  const pool = new Pool({ connectionString: process.env.INTEGRATION_DATABASE_URL });
  const client = await pool.connect();
  const redis = createClient({ url: process.env.INTEGRATION_REDIS_URL, disableOfflineQueue: true });
  redis.on('error', () => {});
  let createdSchema = false, createdStream = false, server;
  try {
    await redis.connect();
    await client.query(`CREATE SCHEMA "${schema}"`); createdSchema = true;
    await client.query(`SET search_path TO "${schema}"`);
    const dir = path.join(__dirname, '../migrations');
    for (const file of (await readdir(dir)).filter(name => name.endsWith('.sql')).sort()) await client.query(await readFile(path.join(dir, file), 'utf8'));
    const wrappedPool = { query: (...args) => client.query(...args), connect: async () => ({ query: (...args) => client.query(...args), release() {} }) };
    const streamClient = { xAdd: (_key, ...args) => redis.xAdd(stream, ...args), xAck: (_key, ...args) => redis.xAck(stream, ...args), eval: (script, options) => redis.eval(script, { ...options, keys: options.keys.map(key => key === 'lesgomeet:events' ? stream : `test:${suffix}:${key}`) }) };
    if (await redis.exists(stream)) throw new Error('Generated test stream already exists');
    await redis.xGroupCreate(stream, 'analytics', '0', { MKSTREAM: true }); createdStream = true;
    await redis.xGroupCreate(stream, 'notifications', '0');
    server = createApp(wrappedPool).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    async function post(route, body, token) {
      return fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    }
    const password = 'integration-password-123';
    for (const name of ['host', 'guest']) assert.equal((await post('/v1/auth/register', { email: `${name}@example.test`, password, displayName: name })).status, 201);
    const host = await (await post('/v1/auth/login', { email: 'host@example.test', password })).json();
    const guest = await (await post('/v1/auth/login', { email: 'guest@example.test', password })).json();
    const meeting = await (await post('/v1/meetings', { title: 'Test' }, host.token)).json();
    assert.equal((await post(`/v1/meetings/${meeting.id}/members`, { email: 'guest@example.test' }, host.token)).status, 201);
    assert.equal(await publishBatch(wrappedPool, streamClient), 2);
    for (const [group, handler] of [['analytics', handleMessage], ['notifications', handleNotification]]) {
      const batches = await redis.xReadGroup(group, 'test', { key: stream, id: '>' }, { COUNT: 10 });
      for (const entry of batches[0].messages) await handler(wrappedPool, streamClient, entry);
    }
    const notes = await fetch(`${base}/v1/notifications`, { headers: { authorization: `Bearer ${guest.token}` } });
    const body = await notes.json();
    assert.equal(body.notifications.length, 1);
    assert.equal(body.notifications[0].event_type, 'member.added');
    assert.equal(Number((await client.query('SELECT count(*) FROM analytics_events')).rows[0].count), 2);
    assert.equal(Number((await client.query('SELECT count(*) FROM outbox_events WHERE published_at IS NULL')).rows[0].count), 0);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (redis.isOpen) { if (createdStream) await redis.del(stream); await redis.quit(); }
    if (createdSchema) { await client.query('SET search_path TO public'); await client.query(`DROP SCHEMA "${schema}" CASCADE`); }
    client.release(); await pool.end();
  }
});
