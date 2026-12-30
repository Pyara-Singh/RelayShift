const test = require('node:test');
const assert = require('node:assert/strict');
const { PresenceStore } = require('../presence');

test('presence records expire, refresh and are removed on disconnect', async () => {
  const records = new Map();
  const client = {
    on() {}, async connect() {}, async quit() {},
    async set(key, value, options) { records.set(key, { value, options }); },
    async del(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) records.delete(key); }
  };
  const store = new PresenceStore('redis://unused', 'instance', client);
  await store.connect();
  await store.add('socket', 'room', 'Name');
  const entry = records.get('presence:instance:socket');
  assert.equal(entry.options.EX, 45);
  assert.equal(JSON.parse(entry.value).roomId, 'room');
  records.clear();
  await store.refresh();
  assert.equal(records.size, 1);
  await store.remove('socket');
  await store.refresh();
  assert.equal(records.size, 0);
  await store.close();
});

test('a delayed refresh cannot leave a disconnected socket present', async () => {
  const records = new Map();
  let resume, started;
  const waiting = new Promise(resolve => { started = resolve; });
  let delayed = false;
  const client = {
    on() {}, async connect() {}, async quit() {},
    async set(key, value) { if (delayed) { started(); await new Promise(resolve => { resume = resolve; }); } records.set(key, value); },
    async del(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) records.delete(key); }
  };
  const store = new PresenceStore('redis://unused', 'instance', client);
  await store.connect();
  await store.add('socket', 'room', 'Name');
  delayed = true;
  const refreshing = store.refresh();
  await waiting;
  await store.remove('socket');
  resume();
  await refreshing;
  assert.equal(records.size, 0);
  await store.close();
});
