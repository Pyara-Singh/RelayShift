const { randomUUID } = require('node:crypto');

function registerChatRoutes(app, pool, authenticate, publishRealtimeEvent = null) {
  app.get('/v1/chat/:code', authenticate, async (req, res, next) => {
    if (!/^[A-Za-z0-9_-]{16}$/.test(req.params.code)) return res.status(400).json({ error: 'Invalid meeting code' });
    try {
      const membership = await pool.query('SELECT m.id FROM meetings m JOIN meeting_members member ON member.meeting_id = m.id WHERE m.join_code = $1 AND member.user_id = $2', [req.params.code, req.userId]);
      if (!membership.rowCount) return res.status(404).json({ error: 'Meeting not found' });
      const result = await pool.query('SELECT chat.id, chat.sender_id, chat.body, chat.created_at, u.display_name FROM (SELECT id, sender_id, body, created_at FROM chat_messages WHERE meeting_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100) chat JOIN users u ON u.id = chat.sender_id ORDER BY chat.created_at, chat.id', [membership.rows[0].id]);
      res.json({ messages: result.rows });
    } catch (error) { next(error); }
  });
  app.post('/v1/chat/:code', authenticate, async (req, res, next) => {
    const body = req.body?.text;
    if (!/^[A-Za-z0-9_-]{16}$/.test(req.params.code) || typeof body !== 'string' || !body.trim() || body.trim().length > 500) return res.status(400).json({ error: 'Invalid message' });
    try {
      const result = await pool.query('WITH saved AS (INSERT INTO chat_messages (id, meeting_id, sender_id, body) SELECT $1, m.id, $2, $3 FROM meetings m JOIN meeting_members member ON member.meeting_id = m.id WHERE m.join_code = $4 AND member.user_id = $2 RETURNING id, sender_id, body, created_at) SELECT saved.*, u.display_name FROM saved JOIN users u ON u.id = saved.sender_id', [randomUUID(), req.userId, body.trim(), req.params.code]);
      if (!result.rowCount) return res.status(404).json({ error: 'Meeting not found' });
      if (publishRealtimeEvent) publishRealtimeEvent({ type: 'chat.message', roomId: req.params.code, message: result.rows[0] }).catch(error => console.error('Realtime event publish failed:', error.message));
      res.status(201).json(result.rows[0]);
    } catch (error) { next(error); }
  });
}
module.exports = { registerChatRoutes };
