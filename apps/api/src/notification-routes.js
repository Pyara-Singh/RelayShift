function registerNotificationRoutes(app, pool, authenticate) {
  app.get('/v1/notifications', authenticate, async (req, res, next) => {
    try {
      const result = await pool.query('SELECT n.id, n.meeting_id, n.event_type, n.created_at, n.read_at, m.title FROM notifications n JOIN meetings m ON m.id = n.meeting_id WHERE n.recipient_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 100', [req.userId]);
      res.json({ notifications: result.rows });
    } catch (error) { next(error); }
  });
  app.post('/v1/notifications/:id/read', authenticate, async (req, res, next) => {
    if (!/^[1-9][0-9]{0,18}$/.test(req.params.id) || BigInt(req.params.id) > 9223372036854775807n) return res.status(400).json({ error: 'Invalid notification ID' });
    try {
      const result = await pool.query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND recipient_id = $2 RETURNING id', [req.params.id, req.userId]);
      if (!result.rowCount) return res.status(404).json({ error: 'Notification not found' });
      res.sendStatus(204);
    } catch (error) { next(error); }
  });
}
module.exports = { registerNotificationRoutes };
