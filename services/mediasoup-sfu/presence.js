const { createClient } = require('redis');

class PresenceStore {
  constructor(url, instanceId, client = createClient({ url, disableOfflineQueue: true })) {
    this.client = client;
    this.instanceId = instanceId;
    this.entries = new Map();
    this.client.on('error', error => console.error('Redis presence error:', error.message));
  }
  async connect() {
    await this.client.connect();
    this.timer = setInterval(() => this.refresh().catch(error => console.error('Presence refresh failed:', error.message)), 15000);
    this.timer.unref();
  }
  key(socketId) { return `presence:${this.instanceId}:${socketId}`; }
  async add(socketId, roomId, displayName) {
    const value = JSON.stringify({ roomId, displayName, instanceId: this.instanceId });
    this.entries.set(socketId, value);
    await this.client.set(this.key(socketId), value, { EX: 45 });
  }
  async remove(socketId) {
    this.entries.delete(socketId);
    await this.client.del(this.key(socketId));
  }
  async refresh() {
    for (const [socketId, value] of this.entries) {
      // Avoid restoring an entry removed while a previous Redis operation awaited.
      if (this.entries.get(socketId) === value) {
        await this.client.set(this.key(socketId), value, { EX: 45 });
        if (!this.entries.has(socketId)) await this.client.del(this.key(socketId));
      }
    }
  }
  async close() {
    clearInterval(this.timer);
    const keys = [...this.entries.keys()].map(id => this.key(id));
    this.entries.clear();
    if (keys.length) await this.client.del(keys);
    await this.client.quit();
  }
}
module.exports = { PresenceStore };
