const { InvalidEventError, validateEvent } = require('./analytics');
const STREAM = 'lesgomeet:events';
const GROUP = 'notifications';
const DEAD_LETTER = 'lesgomeet:notifications:dead-letter';
const SCRIPT = `
local pending = redis.call('XPENDING', KEYS[1], ARGV[1], ARGV[2], ARGV[2], 1)
if #pending == 0 then return 0 end
redis.call('XADD', KEYS[2], '*', 'sourceId', ARGV[2], 'event', ARGV[3], 'reason', ARGV[4])
return redis.call('XACK', KEYS[1], ARGV[1], ARGV[2])
`;
async function handleNotification(pool, redis, entry) {
  const event = entry.message;
  try {
    validateEvent(event);
    if (event.type === 'member.added' || event.type === 'member.removed') {
      if (!event.subjectId) throw new InvalidEventError('Membership event has no recipient');
      await pool.query('INSERT INTO notifications (event_id, recipient_id, meeting_id, event_type) VALUES ($1,$2,$3,$4) ON CONFLICT (event_id) DO NOTHING', [event.eventId, event.subjectId, event.meetingId, event.type]);
    }
    await redis.xAck(STREAM, GROUP, entry.id);
  } catch (error) {
    if (!(error instanceof InvalidEventError)) throw error;
    await redis.eval(SCRIPT, { keys: [STREAM, DEAD_LETTER], arguments: [GROUP, entry.id, JSON.stringify(event), error.message] });
  }
}
module.exports = { STREAM, GROUP, handleNotification };
