const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');
const { createClient } = require('redis');
const { publishBatch } = require('./outbox');

async function main() {
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL) throw new Error('DATABASE_URL and REDIS_URL are required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
  redis.on('error', error => console.error('Redis error:', error.message));
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stopping = true; });
  try {
    await redis.connect();
    while (!stopping) {
      try { if (await publishBatch(pool, redis) < 50) await delay(1000); }
      catch (error) { console.error('Outbox publish failed:', error.message); await delay(5000); }
    }
  } finally { if (redis.isOpen) await redis.quit(); await pool.end(); }
}
main().catch(error => { console.error('Outbox worker failed:', error.message); process.exitCode = 1; });
