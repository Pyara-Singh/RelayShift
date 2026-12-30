const { Pool } = require('pg');
const { createApp } = require('./app');
const { createClient } = require('redis');
const { RedisRateLimiter } = require('./rate-limit');
const { createRoomRouter } = require('../../../packages/contracts/media-routing');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const port = Number(process.env.PORT || 3002);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const healthCheckCacheMs = Number(process.env.HEALTH_CHECK_CACHE_MS || 5000);
if (!Number.isInteger(healthCheckCacheMs) || healthCheckCacheMs < 0 || healthCheckCacheMs > 60000) throw new Error('Invalid HEALTH_CHECK_CACHE_MS');
const authRateLimitMax = Number(process.env.AUTH_RATE_LIMIT_MAX || 10);
const authRateLimitWindowMs = Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS || 60000);
if (!Number.isInteger(authRateLimitMax) || authRateLimitMax < 1 || authRateLimitMax > 1000 || !Number.isInteger(authRateLimitWindowMs) || authRateLimitWindowMs < 1000 || authRateLimitWindowMs > 3600000) throw new Error('Invalid authentication rate-limit configuration');
const meetingRateLimitMax = Number(process.env.MEETING_RATE_LIMIT_MAX || 60);
if (!Number.isInteger(meetingRateLimitMax) || meetingRateLimitMax < 1 || meetingRateLimitMax > 1000) throw new Error('Invalid meeting rate-limit configuration');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
async function start() {
  if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL) throw new Error('REDIS_URL is required in production');
  if (process.env.NODE_ENV === 'production' && (!process.env.INTERNAL_API_SECRET || process.env.INTERNAL_API_SECRET.length < 32)) throw new Error('INTERNAL_API_SECRET is required in production');
  let redis;
  if (process.env.REDIS_URL) {
    redis = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
    redis.on('error', error => console.error('Redis error:', error.message));
    await redis.connect();
  }
  const publishRealtimeEvent = redis ? event => redis.publish('lesgomeet:realtime', JSON.stringify(event)) : null;
  const routeRoom = createRoomRouter(redis, process.env.SFU_NODES);
  const app = createApp(pool, redis ? new RedisRateLimiter(redis) : null, {
    healthCheckCacheMs, publishRealtimeEvent, routeRoom, authRateLimitMax, authRateLimitWindowMs, meetingRateLimitMax
  });
  const server = app.listen(port, () => console.log(`API listening on ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(async () => { await pool.end(); if (redis?.isOpen) await redis.quit(); process.exit(0); }));
}
start().catch(error => { console.error('API startup failed:', error.message); process.exitCode = 1; pool.end(); });
