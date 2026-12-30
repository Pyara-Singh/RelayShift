const { randomUUID, randomBytes } = require('node:crypto');
const { signJoinToken } = require('../../../packages/contracts/join-token');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function registerMeetingRoutes(app, pool, authenticate, publishRealtimeEvent = null, routeRoom = null) {
  app.post('/v1/meetings', authenticate, async (req, res, next) => {
    const title = req.body?.title;
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) return res.status(400).json({ error: 'Invalid title' });
    try {
      const id = randomUUID();
      const joinCode = randomBytes(12).toString('base64url');
      const result = await pool.query("WITH created AS (INSERT INTO meetings (id, join_code, title, owner_id) VALUES ($1, $2, $3, $4) RETURNING id, join_code, title, created_at), member AS (INSERT INTO meeting_members (meeting_id, user_id, role) SELECT id, $4, 'host' FROM created), audit AS (INSERT INTO audit_events (meeting_id, actor_id, event_type) SELECT id, $4, 'meeting.created' FROM created), outbox AS (INSERT INTO outbox_events (meeting_id, actor_id, event_type) SELECT id, $4, 'meeting.created' FROM created) SELECT * FROM created", [id, joinCode, title.trim(), req.userId]);
      res.status(201).json(result.rows[0]);
    } catch (error) { next(error); }
  });
  app.get('/v1/meetings', authenticate, async (req, res, next) => {
    try {
      const result = await pool.query('SELECT m.id, m.join_code, m.title, m.created_at, m.status, member.role FROM meetings m JOIN meeting_members member ON member.meeting_id = m.id WHERE member.user_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 100', [req.userId]);
      res.json({ meetings: result.rows });
    } catch (error) { next(error); }
  });
  app.post('/v1/meetings/:id/end', authenticate, async (req, res, next) => {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid meeting ID' });
    try {
      const result = await pool.query("WITH ended AS (UPDATE meetings SET status = 'ended', ended_at = now() WHERE id = $1 AND owner_id = $2 AND status = 'active' RETURNING id, join_code), audit AS (INSERT INTO audit_events (meeting_id, actor_id, event_type) SELECT id, $2, 'meeting.ended' FROM ended), outbox AS (INSERT INTO outbox_events (meeting_id, actor_id, event_type) SELECT id, $2, 'meeting.ended' FROM ended) SELECT id, join_code FROM ended", [req.params.id, req.userId]);
      if (!result.rowCount) return res.status(404).json({ error: 'Active meeting not found' });
      if (publishRealtimeEvent) publishRealtimeEvent({ type: 'meeting.ended', roomId: result.rows[0].join_code }).catch(error => console.error('Realtime event publish failed:', error.message));
      res.sendStatus(204);
    } catch (error) { next(error); }
  });
  app.post('/v1/meetings/:id/members', authenticate, async (req, res, next) => {
    const email = req.body?.email;
    if (!UUID.test(req.params.id) || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return res.status(400).json({ error: 'Invalid invitation' });
    try {
      const result = await pool.query("WITH added AS (INSERT INTO meeting_members (meeting_id, user_id, role) SELECT m.id, u.id, 'participant' FROM meetings m JOIN users u ON u.email = $3 WHERE m.id = $1 AND m.owner_id = $2 AND m.status = 'active' ON CONFLICT (meeting_id, user_id) DO NOTHING RETURNING meeting_id, user_id), audit AS (INSERT INTO audit_events (meeting_id, actor_id, event_type, subject_id) SELECT meeting_id, $2, 'member.added', user_id FROM added), outbox AS (INSERT INTO outbox_events (meeting_id, actor_id, event_type, subject_id) SELECT meeting_id, $2, 'member.added', user_id FROM added) SELECT user_id FROM added", [req.params.id, req.userId, email.trim().toLowerCase()]);
      if (!result.rowCount) return res.status(404).json({ error: 'Meeting or user not found, or already a member' });
      res.status(201).json({ invited: true });
    } catch (error) { next(error); }
  });
  app.delete('/v1/meetings/:id/members/:userId', authenticate, async (req, res, next) => {
    if (!UUID.test(req.params.id) || !UUID.test(req.params.userId)) return res.status(400).json({ error: 'Invalid meeting or user ID' });
    try {
      const result = await pool.query("WITH removed AS (DELETE FROM meeting_members member USING meetings m WHERE member.meeting_id = m.id AND m.id = $1 AND m.owner_id = $2 AND member.user_id = $3 AND member.role = 'participant' RETURNING member.meeting_id, member.user_id), audit AS (INSERT INTO audit_events (meeting_id, actor_id, event_type, subject_id) SELECT meeting_id, $2, 'member.removed', user_id FROM removed), outbox AS (INSERT INTO outbox_events (meeting_id, actor_id, event_type, subject_id) SELECT meeting_id, $2, 'member.removed', user_id FROM removed) SELECT user_id FROM removed", [req.params.id, req.userId, req.params.userId]);
      if (!result.rowCount) return res.status(404).json({ error: 'Meeting or participant not found' });
      res.sendStatus(204);
    } catch (error) { next(error); }
  });
  app.get('/v1/meetings/:id/members', authenticate, async (req, res, next) => {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid meeting ID' });
    try {
      const owner = await pool.query('SELECT id FROM meetings WHERE id = $1 AND owner_id = $2', [req.params.id, req.userId]);
      if (!owner.rowCount) return res.status(404).json({ error: 'Meeting not found' });
      const result = await pool.query('SELECT u.id, u.email, u.display_name, member.role FROM meeting_members member JOIN users u ON u.id = member.user_id WHERE member.meeting_id = $1 ORDER BY member.created_at, u.id', [req.params.id]);
      res.json({ members: result.rows });
    } catch (error) { next(error); }
  });
  app.get('/v1/meetings/:id/audit-events', authenticate, async (req, res, next) => {
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Invalid meeting ID' });
    try {
      const owner = await pool.query('SELECT id FROM meetings WHERE id = $1 AND owner_id = $2', [req.params.id, req.userId]);
      if (!owner.rowCount) return res.status(404).json({ error: 'Meeting not found' });
      const result = await pool.query('SELECT id, actor_id, event_type, subject_id, created_at FROM audit_events WHERE meeting_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100', [req.params.id]);
      res.json({ events: result.rows });
    } catch (error) { next(error); }
  });
  app.post('/v1/meeting-joins', authenticate, async (req, res, next) => {
    const code = req.body?.code;
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(code)) return res.status(400).json({ error: 'Invalid meeting code' });
    if (!process.env.JOIN_TOKEN_SECRET || process.env.JOIN_TOKEN_SECRET.length < 32) return res.status(503).json({ error: 'Join tokens are not configured' });
    try {
      const result = await pool.query("SELECT m.id, m.join_code, member.role, u.display_name FROM meetings m JOIN meeting_members member ON member.meeting_id = m.id JOIN users u ON u.id = member.user_id WHERE m.join_code = $1 AND member.user_id = $2 AND m.status = 'active'", [code, req.userId]);
      if (!result.rows[0]) return res.status(404).json({ error: 'Meeting not found' });
      const row = result.rows[0];
      const displayName = row.display_name.slice(0, 32);
      let media;
      if (routeRoom) {
        try { media = await routeRoom(row.join_code); }
        catch (error) { console.error('Media routing unavailable:', error.message); }
        if (!media) return res.status(503).json({ error: 'Waiting for a media server' });
      }
      const claims = { roomId: row.join_code, userId: req.userId, displayName, role: row.role };
      if (media) claims.mediaLease = media.lease;
      const token = signJoinToken(claims, process.env.JOIN_TOKEN_SECRET);
      res.json({ token, roomId: row.join_code, meetingId: row.id, role: row.role, displayName, expiresIn: 300, ...(media ? { media: { id: media.id, url: media.url } } : {}) });
    } catch (error) { next(error); }
  });
}
module.exports = { registerMeetingRoutes };
