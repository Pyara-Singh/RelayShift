const { NODE_ID } = require('../../packages/contracts/media-routing');

function integer(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

function loadConfig() {
  const config = {
    port: integer("PORT", 3001, 1, 65535),
    rtcMinPort: integer("RTC_MIN_PORT", 40000, 1024, 65535),
    rtcMaxPort: integer("RTC_MAX_PORT", 49999, 1024, 65535),
    rtcSharedPort: integer('RTC_SHARED_PORT', 0, 0, 65535),
    listenIp: process.env.LISTEN_IP || "0.0.0.0",
    announcedIp: process.env.ANNOUNCED_IP || "127.0.0.1",
    joinTokenSecret: process.env.JOIN_TOKEN_SECRET || "",
    redisUrl: process.env.REDIS_URL || "",
    nodeId: process.env.SFU_NODE_ID || '',
    stunUrls: (process.env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map(value => value.trim()).filter(Boolean),
    turnUrls: (process.env.TURN_URLS || '').split(',').map(value => value.trim()).filter(Boolean),
    turnSecret: process.env.TURN_SECRET || '',
    turnTtl: integer('TURN_CREDENTIAL_TTL', 3600, 60, 86400),
    maxRoomPeers: integer('MAX_ROOM_PEERS', 25, 1, 500),
    maxPeerTransports: integer('MAX_PEER_TRANSPORTS', 4, 2, 20),
    maxPeerProducers: integer('MAX_PEER_PRODUCERS', 4, 2, 20),
    maxPeerConsumers: integer('MAX_PEER_CONSUMERS', 100, 1, 1000),
    metricsToken: process.env.METRICS_TOKEN || '',
    internalApiUrl: (process.env.INTERNAL_API_URL || '').replace(/\/$/, ''),
    internalApiSecret: process.env.INTERNAL_API_SECRET || '',
    membershipCheckInterval: integer('MEMBERSHIP_CHECK_INTERVAL_MS', 15000, 1000, 300000),
    origins: (process.env.CORS_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173").split(",").map(value => value.trim()).filter(Boolean)
  };
  if (config.rtcMinPort > config.rtcMaxPort) throw new Error("RTC_MIN_PORT must not exceed RTC_MAX_PORT");
  if (config.rtcSharedPort && config.rtcSharedPort < 1024) throw new Error('Invalid RTC_SHARED_PORT');
  if (config.nodeId && (!NODE_ID.test(config.nodeId) || !config.redisUrl || !config.joinTokenSecret)) throw new Error('SFU_NODE_ID requires a valid node ID, REDIS_URL, and JOIN_TOKEN_SECRET');
  if (!config.origins.length || config.origins.includes("*")) throw new Error("CORS_ORIGINS must list allowed origins");
  if (config.joinTokenSecret && config.joinTokenSecret.length < 32) throw new Error("JOIN_TOKEN_SECRET must contain at least 32 characters");
  if (process.env.NODE_ENV === "production" && !config.joinTokenSecret) throw new Error("JOIN_TOKEN_SECRET is required in production");
  if (process.env.NODE_ENV === "production" && !config.redisUrl) throw new Error("REDIS_URL is required in production");
  if (Boolean(config.internalApiUrl) !== Boolean(config.internalApiSecret) || (config.internalApiSecret && config.internalApiSecret.length < 32)) throw new Error('INTERNAL_API_URL and INTERNAL_API_SECRET must be configured together');
  if (config.internalApiUrl && !config.joinTokenSecret) throw new Error('JOIN_TOKEN_SECRET is required when membership verification is enabled');
  if (config.internalApiUrl) { const url = new URL(config.internalApiUrl); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Invalid INTERNAL_API_URL'); }
  if (process.env.NODE_ENV === 'production' && !config.internalApiUrl) throw new Error('INTERNAL_API_URL is required in production');
  if (!config.stunUrls.every(url => /^stuns?:[^\s]+$/i.test(url))) throw new Error('Invalid STUN_URLS');
  if (!config.turnUrls.every(url => /^turns?:[^\s]+$/i.test(url))) throw new Error('Invalid TURN_URLS');
  if (config.turnUrls.length && config.turnSecret.length < 32) throw new Error('TURN_SECRET must contain at least 32 characters');
  if (config.metricsToken && config.metricsToken.length < 32) throw new Error('METRICS_TOKEN must contain at least 32 characters');
  return config;
}

module.exports = { loadConfig };
