const { randomBytes, scrypt: scryptCallback, timingSafeEqual, createHash } = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(scryptCallback);

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}
async function verifyPassword(password, encoded) {
  const [salt, hex] = encoded.split(':');
  if (!salt || !/^[a-f0-9]{128}$/.test(hex || '')) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}
function newToken() { return randomBytes(32).toString('base64url'); }
function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }
function createAuthenticate(pool) {
  return async (req, res, next) => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '');
    if (!match) return res.status(401).json({ error: 'Authentication required' });
    try {
      const hash = tokenHash(match[1]);
      const result = await pool.query('SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > now()', [hash]);
      if (!result.rows[0]) return res.status(401).json({ error: 'Invalid session' });
      req.userId = result.rows[0].user_id;
      req.sessionHash = hash;
      next();
    } catch (error) { next(error); }
  };
}
module.exports = { hashPassword, verifyPassword, newToken, tokenHash, createAuthenticate };
