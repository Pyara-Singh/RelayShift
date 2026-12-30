const test = require('node:test');
const assert = require('node:assert/strict');
const { processEntries } = require('../src/stream-worker');
test('one failed stream entry does not prevent later entries from being handled', async () => {
  const seen = [];
  const prior = console.error;
  console.error = () => {};
  try {
    await processEntries([{ id: '1' }, null, { id: '2' }], async (_pool, _redis, entry) => { seen.push(entry.id); if (entry.id === '1') throw new Error('failure'); }, {}, {}, 'test');
    assert.deepEqual(seen, ['1', '2']);
  } finally { console.error = prior; }
});
