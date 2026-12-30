class EventLimiter {
  constructor(limit, windowMs, now = () => Date.now()) {
    this.limit = limit; this.windowMs = windowMs; this.now = now;
    this.start = now(); this.count = 0;
  }
  allow() {
    const now = this.now();
    if (now - this.start >= this.windowMs || now < this.start) { this.start = now; this.count = 0; }
    this.count += 1;
    return this.count <= this.limit;
  }
}
class ResourceQuota {
  constructor() { this.pending = 0; }
  reserve(active, maximum) {
    if (active + this.pending >= maximum) return false;
    this.pending++;
    return true;
  }
  release() { this.pending--; }
}
module.exports = { EventLimiter, ResourceQuota };
