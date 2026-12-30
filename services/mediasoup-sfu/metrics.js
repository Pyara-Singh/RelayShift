const { timingSafeEqual } = require('node:crypto');
function authorized(header, secret) {
  if (!secret || typeof header !== 'string') return false;
  const received = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
function renderMetrics(stats) {
  return Object.entries(stats).map(([name, value]) => `lesgomeet_sfu_${name} ${Number(value) || 0}`).join('\n') + '\n';
}
module.exports = { authorized, renderMetrics };
