const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { nodeKey, roomKey } = require('../../packages/contracts/media-routing');

const RENEW = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('PEXPIRE', KEYS[1], ARGV[2])
`;
const LEASE_MS = 3000;
const RENEW_MS = 500;

async function startMediaLease(client, id, onLost) {
  const key = nodeKey(id);
  const value = `${id}:${randomUUID()}`;
  let deadline;
  let heartbeat;
  let watchdog;
  let stopped = false;

  function stop() {
    stopped = true;
    clearTimeout(heartbeat);
    clearTimeout(watchdog);
  }

  function loseLease() {
    if (stopped) return;
    stop();
    onLost();
  }

  function schedule(sentAt) {
    // Close local media before another process may take over. Measuring from
    // request start gives us a conservative bound on Redis's expiry time.
    deadline = sentAt + LEASE_MS - RENEW_MS;
    if (performance.now() >= deadline) return loseLease();
    clearTimeout(watchdog);
    watchdog = setTimeout(loseLease, deadline - performance.now()).unref();
    heartbeat = setTimeout(renew, RENEW_MS).unref();
  }

  async function renew() {
    const sentAt = performance.now();
    if (sentAt >= deadline) return loseLease();
    try {
      const renewed = await client.eval(RENEW, { keys: [key], arguments: [value, String(LEASE_MS)] });
      if (stopped) return;
      if (!renewed || performance.now() >= deadline) return loseLease();
      schedule(sentAt);
    } catch {
      loseLease();
    }
  }

  const startupDeadline = performance.now() + LEASE_MS + RENEW_MS;
  // A quick restart may encounter the previous process's unexpired lease.
  while (true) {
    const sentAt = performance.now();
    if (await client.set(key, value, { NX: true, PX: LEASE_MS })) {
      schedule(sentAt);
      break;
    }
    if (performance.now() >= startupDeadline) throw new Error(`SFU_NODE_ID ${id} already has a live process`);
    await delay(250);
  }
  return {
    stop,
    async ownsRoom(roomId, assignedLease) {
      if (stopped || performance.now() >= deadline || assignedLease !== value) return false;
      const [live, assigned] = await client.mGet([key, roomKey(roomId)]);
      return !stopped && performance.now() < deadline && live === value && assigned === value;
    }
  };
}

module.exports = { startMediaLease };
