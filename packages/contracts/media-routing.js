const NODE_ID = /^[a-z0-9-]{1,32}$/;
const nodeKey = id => `relayshift:node:${id}`;
const roomKey = roomId => `relayshift:room:${roomId}`;

// Keep the room on its current process while that process still holds its lease.
// Redis serializes selection so concurrent joins cannot create two owners.
const ASSIGN_ROOM = `
local current = redis.call('GET', KEYS[1])
local candidate = false
for i = 2, #KEYS do
  local live = redis.call('GET', KEYS[i])
  if live then
    if live == current then return live end
    if not candidate then candidate = live end
  end
end
if candidate then redis.call('SET', KEYS[1], candidate) end
return candidate
`;

function createRoomRouter(client, registry) {
  if (!registry) return null;
  if (!client) throw new Error('SFU_NODES requires REDIS_URL');
  const nodes = new Map();
  for (const [id, address] of Object.entries(JSON.parse(registry))) {
    const url = new URL(address);
    if (!NODE_ID.test(id) || !['http:', 'https:'].includes(url.protocol) || url.href !== `${url.origin}/`) {
      throw new Error('SFU_NODES must map node IDs to HTTP(S) origins');
    }
    nodes.set(id, url.origin);
  }
  if (!nodes.size) throw new Error('SFU_NODES must list at least one media node');
  const keys = [...nodes.keys()].map(nodeKey);

  return async roomId => {
    const lease = await client.eval(ASSIGN_ROOM, { keys: [roomKey(roomId), ...keys], arguments: [] });
    if (!lease) return null;
    const id = lease.split(':', 1)[0];
    const url = nodes.get(id);
    return url ? { id, url, lease } : null;
  };
}

module.exports = { createRoomRouter, NODE_ID, nodeKey, roomKey };
