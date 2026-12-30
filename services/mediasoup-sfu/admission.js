async function consumeJoinToken(redis, claims, now = Date.now()) {
  const ttl = claims.exp - Math.floor(now / 1000);
  if (ttl <= 0) return false;
  const result = await redis.set(`join-token:${claims.jti}`, 'used', { NX: true, EX: ttl });
  return result === 'OK';
}
module.exports = { consumeJoinToken };
