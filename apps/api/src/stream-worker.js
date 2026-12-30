const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');
const { createClient } = require('redis');

async function processEntries(entries, handler, pool, redis, group) {
  for (const entry of entries.filter(Boolean)) {
    try { await handler(pool, redis, entry); }
    catch (error) { console.error(`${group} event failed:`, entry.id, error.message); }
  }
}
async function runStreamWorker({ stream, group, handler }) {
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL) throw new Error('DATABASE_URL and REDIS_URL are required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
  redis.on('error', error => console.error('Redis error:', error.message));
  let stopping = false;
  const stop = () => { stopping = true; };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
  const consumer = randomUUID();
  let cursor = '0-0';
  let consecutiveFailures = 0;
  try {
    await redis.connect();
    try { await redis.xGroupCreate(stream, group, '0', { MKSTREAM: true }); }
    catch (error) { if (!error.message.includes('BUSYGROUP')) throw error; }
    while (!stopping) {
      try {
        const claimed = await redis.xAutoClaim(stream, group, consumer, 60000, cursor, { COUNT: 20 });
        cursor = claimed.nextId;
        await processEntries(claimed.messages, handler, pool, redis, group);
        const streams = await redis.xReadGroup(group, consumer, { key: stream, id: '>' }, { COUNT: 20, BLOCK: 1000 });
        for (const item of streams || []) await processEntries(item.messages, handler, pool, redis, group);
        consecutiveFailures = 0;
      } catch (error) {
        consecutiveFailures += 1;
        const backoffMs = Math.min(30000, 1000 * 2 ** Math.min(consecutiveFailures, 5));
        console.error(`${group} worker error; retrying in ${backoffMs}ms:`, error.message);
        await delay(backoffMs);
      }
    }
  } finally {
    for (const signal of ['SIGINT', 'SIGTERM']) process.removeListener(signal, stop);
    if (redis.isOpen) await redis.quit();
    await pool.end();
  }
}
module.exports = { runStreamWorker, processEntries };
