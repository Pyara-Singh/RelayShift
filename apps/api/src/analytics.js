const STREAM = 'lesgomeet:events';
const GROUP = 'analytics';
const DEAD_LETTER = 'lesgomeet:analytics:dead-letter';
class InvalidEventError extends Error {}

const DEAD_LETTER_SCRIPT = `
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[2], ARGV[2], 1)
if #pending == 0 then return 0 end
redis.call('XADD', KEYS[2], '*', 'sourceId', ARGV[2], 'event', ARGV[3], 'reason', ARGV[4])
return redis.call('XACK', KEYS[1], ARGV[1], ARGV[2])
`;

function validateEvent(event) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!/^[1-9][0-9]{0,18}$/.test(event.eventId || '') || BigInt(event.eventId) > 9223372036854775807n || !['meeting.created', 'meeting.ended', 'member.added', 'member.removed'].includes(event.type) || !uuid.test(event.meetingId || '') || !uuid.test(event.actorId || '') || (event.subjectId && !uuid.test(event.subjectId)) || !event.createdAt || Number.isNaN(Date.parse(event.createdAt))) throw new InvalidEventError('Invalid analytics event');
}
async function processMessage(pool, redis, entry) {
  const event = entry.message;
  validateEvent(event);
  await pool.query('INSERT INTO analytics_events (event_id, event_type, meeting_id, actor_id, subject_id, occurred_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING', [event.eventId, event.type, event.meetingId, event.actorId, event.subjectId || null, event.createdAt]);
  await redis.xAck(STREAM, GROUP, entry.id);
}
async function handleMessage(pool, redis, entry) {
  try { await processMessage(pool, redis, entry); }
  catch (error) {
    if (!(error instanceof InvalidEventError)) throw error;
    await redis.eval(DEAD_LETTER_SCRIPT, { keys: [STREAM, DEAD_LETTER], arguments: [GROUP, entry.id, JSON.stringify(entry.message), error.message] });
  }
}
module.exports = { STREAM, GROUP, DEAD_LETTER, InvalidEventError, validateEvent, processMessage, handleMessage };
