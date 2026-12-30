const { randomUUID } = require('node:crypto');
const { hashPassword, verifyPassword, newToken, tokenHash } = require('./auth');

function registerAuthRoutes(app, pool, authenticate) {
  app.post('/v1/auth/register', async (req, res, next) => {
    const { email, password, displayName } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof password !== 'string' || password.length < 12 || password.length > 128 || typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 80) return res.status(400).json({ error: 'Invalid registration details' });
    try {
      const result = await pool.query('INSERT INTO users (id, email, display_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id, email, display_name', [randomUUID(), email.trim().toLowerCase(), displayName.trim(), await hashPassword(password)]);
      res.status(201).json(result.rows[0]);
    } catch (error) { if (error.code === '23505') return res.status(409).json({ error: 'Account already exists' }); next(error); }
  });
  app.post('/v1/auth/login', async (req, res, next) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128) return res.status(400).json({ error: 'Invalid credentials' });
    try {
      const result = await pool.query('SELECT id, password_hash FROM users WHERE email = $1', [email.trim().toLowerCase()]);
      if (!result.rows[0] || !await verifyPassword(password, result.rows[0].password_hash)) return res.status(401).json({ error: 'Invalid credentials' });
      const token = newToken();
      await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,now() + interval '12 hours')", [tokenHash(token), result.rows[0].id]);
      res.json({ token, expiresIn: 43200 });
    } catch (error) { next(error); }
  });
  app.post('/v1/auth/logout', authenticate, async (req, res, next) => {
    try { await pool.query('DELETE FROM sessions WHERE token_hash = $1', [req.sessionHash]); res.sendStatus(204); } catch (error) { next(error); }
  });
}
module.exports = { registerAuthRoutes };
