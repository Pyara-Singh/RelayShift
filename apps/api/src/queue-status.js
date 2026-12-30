const { Pool } = require('pg');
const { createClient } = require('redis');
async function main() {
  if (!process.env.DATABASE_URL || !process.env.REDIS_URL) throw new Error('DATABASE_URL and REDIS_URL are required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const redis = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
  redis.on('error', error => console.error('Redis error:', error.message));
  try {
    await redis.connect();
    const outbox = await pool.query('SELECT count(*)::text AS pending, min(created_at) AS oldest FROM outbox_events WHERE published_at IS NULL');
    const streamExists = await redis.exists('lesgomeet:events');
    const groups = streamExists ? await redis.xInfoGroups('lesgomeet:events') : [];
    const deadLetters = {};
    for (const group of ['analytics', 'notifications']) deadLetters[group] = await redis.xLen(`lesgomeet:${group}:dead-letter`);
    console.log(JSON.stringify({ outbox: outbox.rows[0], streamLength: streamExists ? await redis.xLen('lesgomeet:events') : 0, groups, deadLetters }, null, 2));
  } finally { if (redis.isOpen) await redis.quit(); await pool.end(); }
}
main().catch(error => { console.error('Queue status failed:', error.message); process.exitCode = 1; });
