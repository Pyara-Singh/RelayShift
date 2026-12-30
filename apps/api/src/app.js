const express = require('express');
const { createAuthenticate } = require('./auth');
const { rateLimit } = require('./rate-limit');
const { registerAuthRoutes } = require('./auth-routes');
const { registerMeetingRoutes } = require('./meeting-routes');
const { registerNotificationRoutes } = require('./notification-routes');
const { registerChatRoutes } = require('./chat-routes');
const { registerInternalRoutes } = require('./internal-routes');

function createHealthHandler(pool, limiter, cacheMs) {
  let cached;
  let pending;
  async function check() {
    if (cached?.expiresAt > Date.now()) return cached.result;
    if (!pending) {
      pending = (async () => {
        let result;
        try {
          await pool.query('SELECT 1');
          if (limiter && !limiter.client.isReady) throw new Error('Redis unavailable');
          result = { ready: true, status: 200 };
        } catch {
          result = { ready: false, status: 503 };
        }
        cached = { result, expiresAt: Date.now() + cacheMs };
        return result;
      })().finally(() => { pending = null; });
    }
    return pending;
  }
  return async (_req, res) => {
    const result = await check();
    res.status(result.status).json({ ready: result.ready });
  };
}

function createApp(pool, limiter = null, {
  healthCheckCacheMs = 5000, publishRealtimeEvent = null, routeRoom = null,
  authRateLimitMax = 10, authRateLimitWindowMs = 60000, meetingRateLimitMax = 60
} = {}) {
  const app = express();
  const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map(x => x.trim());
  const authenticate = createAuthenticate(pool);
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && allowedOrigins.includes(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.set('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(origin && allowedOrigins.includes(origin) ? 204 : 403);
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  registerInternalRoutes(app, pool);
  const authLimit = rateLimit(limiter, 'auth', authRateLimitMax, authRateLimitWindowMs);
  const meetingLimit = rateLimit(limiter, 'meetings', meetingRateLimitMax, 60000);
  app.use('/v1/auth/login', authLimit);
  app.use('/v1/auth/register', authLimit);
  app.use('/v1/meetings', meetingLimit);
  app.use('/v1/meeting-joins', meetingLimit);
  app.use('/v1/chat', meetingLimit);
  app.get('/health', createHealthHandler(pool, limiter, healthCheckCacheMs));
  registerAuthRoutes(app, pool, authenticate);
  registerNotificationRoutes(app, pool, authenticate);
  registerMeetingRoutes(app, pool, authenticate, publishRealtimeEvent, routeRoom);
  registerChatRoutes(app, pool, authenticate, publishRealtimeEvent);
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
module.exports = { createApp, createHealthHandler };
