const test = require('node:test');
const assert = require('node:assert/strict');
const { authorized, renderMetrics } = require('../metrics');
test('metrics access requires the configured bearer token', () => {
  assert.equal(authorized('Bearer secret', ''), false);
  assert.equal(authorized('Bearer wrong', 'secret'), false);
  assert.equal(authorized('Bearer secret', 'secret'), true);
});
test('metrics render numeric gauges', () => {
  assert.match(renderMetrics({ peers: 3, draining: 0 }), /lesgomeet_sfu_peers 3\nlesgomeet_sfu_draining 0\n/);
});
