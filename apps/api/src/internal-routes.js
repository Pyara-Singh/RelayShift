const { timingSafeEqual } = require('node:crypto');

function registerInternalRoutes(app, pool) {
  app.post('/internal/membership/check', async (req, res, next) => {
    const secret = process.env.INTERNAL_API_SECRET || '';
    const received = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from(`Bearer ${secret}`);
    if (secret.length < 32 || received.length !== expected.length || !timingSafeEqual(received, expected)) return res.sendStatus(401);
    const { roomId, userId } = req.body || {};
    if (typeof roomId !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(roomId) || typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return res.status(400).json({ error: 'Invalid membership request' });
    try {
      const result = await pool.query("SELECT 1 FROM meetings m JOIN meeting_members member ON member.meeting_id = m.id WHERE m.join_code = $1 AND member.user_id = $2 AND m.status = 'active'", [roomId, userId]);
      res.json({ allowed: result.rowCount > 0 });
    } catch (error) { next(error); }
  });
}
module.exports = { registerInternalRoutes };
