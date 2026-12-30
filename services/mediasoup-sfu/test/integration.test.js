const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const http = require('node:http');

test('SFU starts, protects metrics, and shuts down', { skip: process.env.SFU_INTEGRATION !== '1', timeout: 20000 }, async () => {
  const { io } = require('../../../apps/web/node_modules/socket.io-client');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const token = 'integration-test-metrics-token-32-characters';
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(port), REDIS_URL: '', JOIN_TOKEN_SECRET: '', METRICS_TOKEN: token, MAX_ROOM_PEERS: '1' }, stdio: 'ignore' });
  const sockets = [];
  try {
    let healthy = false;
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      try { const response = await fetch(`http://127.0.0.1:${port}/health`); if (response.ok) { healthy = true; break; } } catch {}
      await delay(100);
    }
    assert.equal(healthy, true, 'SFU did not start');
    assert.equal((await fetch(`http://127.0.0.1:${port}/metrics`)).status, 401);
    const response = await fetch(`http://127.0.0.1:${port}/metrics`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /lesgomeet_sfu_peers 0/);
    async function connect() {
      const socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false });
      sockets.push(socket);
      await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
      return socket;
    }
    const first = await connect();
    const second = await connect();
    const call = (socket, event, payload) => new Promise((resolve, reject) => socket.timeout(5000).emit(event, payload, (error, data) => error ? reject(error) : resolve(data)));
    assert.ok((await call(first, 'joinRoom', { roomId: 'room-one', displayName: 'One' })).rtpCapabilities);
    assert.match((await call(second, 'joinRoom', { roomId: 'room-one', displayName: 'Two' })).error, /full/i);
    assert.ok((await call(second, 'joinRoom', { roomId: 'room-two', displayName: 'Two' })).rtpCapabilities);
    const transport = await call(first, 'createTransport', {});
    assert.ok(transport.id);
    assert.match((await call(second, 'connectTransport', { transportId: transport.id, dtlsParameters: {} })).error, /not found/i);
    const metrics = await fetch(`http://127.0.0.1:${port}/metrics`, { headers: { authorization: `Bearer ${token}` } });
    assert.match(await metrics.text(), /lesgomeet_sfu_peers 2/);
  } finally {
    for (const socket of sockets) socket.disconnect();
    child.kill();
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(3000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});

test('SFU disconnects a participant whose membership is revoked', { skip: process.env.SFU_INTEGRATION !== '1', timeout: 20000 }, async () => {
  const { io } = require('../../../apps/web/node_modules/socket.io-client');
  const { signJoinToken } = require('../../../packages/contracts/join-token');
  let allowed = true;
  const internal = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ allowed })); });
  await new Promise(resolve => internal.listen(0, '127.0.0.1', resolve));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const secret = 'join-token-test-secret-with-32-characters';
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(port), REDIS_URL: '', JOIN_TOKEN_SECRET: secret, INTERNAL_API_URL: `http://127.0.0.1:${internal.address().port}`, INTERNAL_API_SECRET: 'internal-test-secret-with-32-characters', MEMBERSHIP_CHECK_INTERVAL_MS: '1000' }, stdio: 'ignore' });
  let socket;
  try {
    let healthy = false;
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) { healthy = true; break; } } catch {}
      await delay(100);
    }
    assert.equal(healthy, true, 'SFU did not start');
    socket = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false });
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    const token = signJoinToken({ roomId: 'abcdefghijklmnop', userId: '00000000-0000-4000-8000-000000000001', displayName: 'User' }, secret);
    const joined = await new Promise((resolve, reject) => socket.timeout(5000).emit('joinRoom', { roomId: 'abcdefghijklmnop', token }, (error, data) => error ? reject(error) : resolve(data)));
    assert.ok(joined.rtpCapabilities);
    const revoked = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Revocation timed out')), 5000); socket.once('accessRevoked', value => { clearTimeout(timer); resolve(value); }); });
    allowed = false;
    assert.match((await revoked).reason, /revoked/i);
  } finally {
    socket?.disconnect(); child.kill();
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(3000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
    await new Promise(resolve => internal.close(resolve));
  }
});
