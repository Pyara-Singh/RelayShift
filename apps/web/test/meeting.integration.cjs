const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { Pool } = require('../../api/node_modules/pg');
const { createApp } = require('../../api/src/app');

test('two browsers join, exchange media and chat, and host ends the meeting', { skip: !process.env.INTEGRATION_DATABASE_URL, timeout: 90000 }, async () => {
  const pool = new Pool({ connectionString: process.env.INTEGRATION_DATABASE_URL });
  const client = await pool.connect();
  await client.query('BEGIN');
  const joinSecret = 'local-browser-test-join-secret-32-characters';
  const serviceSecret = 'local-browser-test-service-secret-32-characters';
  process.env.JOIN_TOKEN_SECRET = joinSecret;
  process.env.INTERNAL_API_SECRET = serviceSecret;
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  const appServer = createApp({ query: (...args) => client.query(...args) }).listen(0, '127.0.0.1');
  await new Promise(resolve => appServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${appServer.address().port}`;
  const sfuPort = 20000 + Math.floor(Math.random() * 20000);
  const sfuUrl = `http://127.0.0.1:${sfuPort}`;
  const sfu = spawn(process.execPath, [path.join(__dirname, '../../../services/mediasoup-sfu/server.js')], { env: { ...process.env, PORT: String(sfuPort), REDIS_URL: '', JOIN_TOKEN_SECRET: joinSecret, INTERNAL_API_URL: apiUrl, INTERNAL_API_SECRET: serviceSecret, MEMBERSHIP_CHECK_INTERVAL_MS: '1000' }, stdio: 'ignore' });
  let vite, browser;
  try {
    let ready = false;
    for (let i = 0; i < 100 && sfu.exitCode === null; i++) {
      try { if ((await fetch(`${sfuUrl}/health`)).ok) { ready = true; break; } } catch {}
      await delay(100);
    }
    assert.equal(ready, true, 'SFU failed to start');
    process.env.VITE_API_URL = apiUrl; process.env.VITE_SFU_URL = sfuUrl;
    const { createServer } = await import('vite');
    vite = await createServer({ root: path.join(__dirname, '..'), server: { host: '127.0.0.1', port: 5173, strictPort: true } });
    await vite.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-sandbox'] });
    const hostContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const guestContext = await browser.newContext({ permissions: ['camera', 'microphone'] });
    // Exercise track replacement with a simulated display track; this does not test the OS picker.
    await hostContext.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: true, audio: false }); });
    const host = await hostContext.newPage(); const guest = await guestContext.newPage();
    const suffix = randomUUID(); const hostEmail = `host-${suffix}@example.test`; const guestEmail = `guest-${suffix}@example.test`;
    async function register(page, name, email) {
      await page.goto('http://localhost:5173');
      await page.locator('#auth-name').fill(name); await page.locator('#auth-email').fill(email); await page.locator('#auth-password').fill('integration-password-123');
      await page.locator('#register').click(); await page.getByText('Signed in', { exact: true }).waitFor();
    }
    await register(host, 'Host', hostEmail); await register(guest, 'Guest', guestEmail);
    await host.locator('#create-meeting').click(); await host.getByText(/Meeting created/).waitFor();
    const code = await host.locator('#room').inputValue();
    await host.locator('#invite-email').fill(guestEmail); await host.locator('#invite-user').click(); await host.getByText(/Participant added/).waitFor();
    await host.locator('#join-form button[type=submit]').click(); await host.getByText('You’re in the meeting').waitFor({ timeout: 20000 });
    await guest.locator('#room').fill(code); await guest.locator('#join-form button[type=submit]').click(); await guest.getByText('You’re in the meeting').waitFor({ timeout: 20000 });
    await host.waitForFunction(() => document.querySelectorAll('#video-grid video').length === 2 && [...document.querySelectorAll('#video-grid video')].every(video => video.srcObject?.getVideoTracks().length && video.videoWidth > 0));
    await guest.waitForFunction(() => document.querySelectorAll('#video-grid video').length === 2 && [...document.querySelectorAll('#video-grid video')].every(video => video.srcObject?.getVideoTracks().length && video.videoWidth > 0));
    await guest.waitForFunction(() => [...document.querySelectorAll('#video-grid video')].every(video => video.srcObject?.getAudioTracks().length));
    const cameraId = await host.locator('#video-grid video').first().evaluate(video => video.srcObject.getVideoTracks()[0].id);
    await host.locator('#btn-share').click(); await host.getByText('Stop sharing').waitFor();
    assert.notEqual(await host.locator('#video-grid video').first().evaluate(video => video.srcObject.getVideoTracks()[0].id), cameraId);
    await host.locator('#btn-share').click(); await host.getByText('Present', { exact: true }).waitFor();
    assert.equal(await host.locator('#video-grid video').first().evaluate(video => video.srcObject.getVideoTracks()[0].id), cameraId);
    await host.getByRole('button', { name: 'People & chat' }).click();
    await guest.getByRole('button', { name: 'People & chat' }).click();
    await host.locator('#chat-input').fill('Hello from host'); await host.locator('#chat-form button').click();
    await guest.getByText('Hello from host').waitFor();
    await host.getByRole('button', { name: 'End meeting for all' }).click();
    await guest.getByText(/Meeting access revoked/).waitFor({ timeout: 10000 });
  } finally {
    if (browser) await browser.close();
    if (vite) await vite.close();
    sfu.kill(); await Promise.race([new Promise(resolve => sfu.once('exit', resolve)), delay(3000)]);
    if (sfu.exitCode === null) sfu.kill('SIGKILL');
    await new Promise(resolve => appServer.close(resolve));
    await client.query('ROLLBACK'); client.release(); await pool.end();
  }
});
