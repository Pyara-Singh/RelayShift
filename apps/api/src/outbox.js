// Publishing is at-least-once: consumers must deduplicate by eventId.
async function publishBatch(pool, redis, batchSize = 50) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query('SELECT id, event_type, meeting_id, actor_id, subject_id, created_at FROM outbox_events WHERE published_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED', [batchSize]);
    for (const event of result.rows) {
      await redis.xAdd('lesgomeet:events', '*', {
        eventId: String(event.id), type: event.event_type, meetingId: event.meeting_id,
        actorId: event.actor_id, subjectId: event.subject_id || '', createdAt: event.created_at.toISOString()
      });
      await client.query('UPDATE outbox_events SET published_at = now() WHERE id = $1', [event.id]);
    }
    await client.query('COMMIT');
    return result.rows.length;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
module.exports = { publishBatch };
