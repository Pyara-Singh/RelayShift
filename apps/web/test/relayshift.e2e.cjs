const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { chromium } = require('playwright');
const { io } = require('socket.io-client');

const run = promisify(execFile);
const webUrl = process.env.RELAYSHIFT_WEB_URL || 'http://localhost:18083';
const apiUrl = 'http://localhost:13102';
const primaryUrl = 'http://localhost:13101';
const standbyUrl = 'http://localhost:13104';
const runs = Number(process.env.RELAYSHIFT_RUNS || 1);
assert(Number.isInteger(runs) && runs >= 1 && runs <= 50, 'RELAYSHIFT_RUNS must be from 1 to 50');

function primaryContainer(command, ...args) {
  return run('docker', ['container', command, ...args, 'relayshift-sfu-1'], { timeout: 30000 });
}

async function waitForHealth(url) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (response?.ok) return;
    await delay(400);
  }
  throw new Error(`${url} did not become ready`);
}

async function post(path, payload, token) {
  const response = await fetch(`${apiUrl}${path}`, {
    method: 'POST', body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const data = await response.json();
  assert(response.ok, `${path} returned ${response.status}: ${data.error}`);
  return data;
}

async function account(name) {
  const email = `${randomUUID()}@example.test`;
  const credentials = { email, password: 'local-relayshift-test-123' };
  await post('/v1/auth/register', { ...credentials, displayName: name });
  const { token } = await post('/v1/auth/login', credentials);
  return { email, token };
}

async function participant(browser, token) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  await context.addInitScript(sessionToken => {
    sessionStorage.setItem('lesgomeet.session', sessionToken);
    window.mediaTest = { connections: [], recoveredAt: null };
    window.RTCPeerConnection = class extends window.RTCPeerConnection {
      constructor(...args) {
        super(...args);
        window.mediaTest.connections.push(this);
      }
    };
    new MutationObserver(records => {
      if (records.some(record => record.target.id === 'status' && record.target.dataset.recoveryMs)) {
        window.mediaTest.recoveredAt ??= Date.now();
      }
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-recovery-ms'] });
  }, token);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page };
}

async function waitForMedia(page) {
  await page.waitForFunction(async () => {
    const remote = document.querySelector('#video-grid article:not(#tile-local) video');
    if (!remote?.videoWidth || remote.currentTime <= 0) return false;
    for (const pc of window.mediaTest.connections) {
      if (pc.connectionState !== 'connected') continue;
      const reports = await pc.getStats();
      if ([...reports.values()].some(report => report.type === 'inbound-rtp' && report.kind === 'audio' && report.packetsReceived > 5)) return true;
    }
    return false;
  });
}

function localTracks(page) {
  return page.locator('#tile-local video').evaluate(video => video.srcObject.getTracks().map(track => track.id).sort());
}

async function attemptMediaJoin(url, admission) {
  const socket = io(url, { reconnection: false, timeout: 2000 });
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return await socket.timeout(3000).emitWithAck('joinRoom', { roomId: admission.roomId, token: admission.token });
  } finally {
    socket.disconnect();
  }
}

async function runTrial(browser, host, guest, number) {
  const meeting = await post('/v1/meetings', { title: `RelayShift run ${number}` }, host.token);
  await post(`/v1/meetings/${meeting.id}/members`, { email: guest.email }, host.token);
  const participants = await Promise.all([participant(browser, host.token), participant(browser, guest.token)]);
  const pages = participants.map(({ page }) => page);
  let restartRequired = false;
  try {
    await Promise.all(pages.map(async page => {
      await page.goto(`${webUrl}/?room=${meeting.join_code}`);
      await page.locator('#join-form button[type=submit]').click();
      await page.waitForFunction(() => document.querySelector('#status').dataset.mediaNode === 'primary');
      await waitForMedia(page);
    }));
    const tracksBefore = await Promise.all(pages.map(localTracks));
    const staleAdmission = number === 1
      ? await post('/v1/meeting-joins', { code: meeting.join_code }, guest.token)
      : null;
    if (staleAdmission) {
      const attempt = await attemptMediaJoin(standbyUrl, staleAdmission);
      assert.equal(attempt.error, 'Media assignment is no longer valid');
    }
    const killRequestedAt = Date.now();
    restartRequired = true;
    await primaryContainer('kill', '--signal', 'SIGKILL');
    const results = await Promise.all(pages.map(async (page, index) => {
      await page.waitForFunction(() => document.querySelector('#status').dataset.mediaNode === 'standby' && window.mediaTest.recoveredAt);
      const timing = await page.locator('#status').evaluate(label => ({
        at: window.mediaTest.recoveredAt,
        detectionToFrameMs: Number(label.dataset.recoveryMs),
      }));
      await waitForMedia(page);
      assert.deepEqual(await localTracks(page), tracksBefore[index], 'local tracks survive failover without a page reload');
      return { killRequestToFrameMs: timing.at - killRequestedAt, detectionToFrameMs: timing.detectionToFrameMs };
    }));

    await primaryContainer('start');
    restartRequired = false;
    await waitForHealth(primaryUrl);
    const admission = await post('/v1/meeting-joins', { code: meeting.join_code }, guest.token);
    assert.equal(admission.media.id, 'standby', 'a recovered room stays on the healthy standby');
    if (staleAdmission) {
      const attempt = await attemptMediaJoin(primaryUrl, staleAdmission);
      assert.equal(attempt.error, 'Media assignment is no longer valid');
    }
    const [endResponse] = await Promise.all([
      pages[0].waitForResponse(response => response.url().endsWith(`/v1/meetings/${meeting.id}/end`) && response.request().method() === 'POST'),
      pages[0].getByRole('button', { name: 'End meeting for all' }).click(),
    ]);
    assert.equal(endResponse.status(), 204, `ending the meeting returned ${endResponse.status()}`);
    await pages[1].getByText(/Meeting ended by the host|Meeting access revoked/).waitFor();
    return results;
  } finally {
    try {
      if (restartRequired) {
        await primaryContainer('start');
        await waitForHealth(primaryUrl);
      }
    } finally {
      await Promise.all(participants.map(({ context }) => context.close()));
    }
  }
}

test('RelayShift restores both sides of a live call after a real SFU kill', { timeout: 30000 + runs * 90000 }, async t => {
  await Promise.all([waitForHealth(apiUrl), waitForHealth(primaryUrl), waitForHealth(standbyUrl)]);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  const recoveryTimes = [];
  const failures = [];
  try {
    const [host, guest] = await Promise.all([account('Relay host'), account('Relay guest')]);
    for (let number = 1; number <= runs; number++) {
      try {
        const results = await runTrial(browser, host, guest, number);
        t.diagnostic(`Run ${number} ${JSON.stringify(results)}`);
        recoveryTimes.push(Math.max(...results.map(result => result.killRequestToFrameMs)));
      } catch (error) {
        failures.push(error);
        t.diagnostic(`Run ${number} failed: ${error.message}`);
      }
    }
    recoveryTimes.sort((a, b) => a - b);
    if (runs > 1 && recoveryTimes.length) {
      const percentile = p => recoveryTimes[Math.ceil(recoveryTimes.length * p) - 1];
      t.diagnostic(`Successful runs ${recoveryTimes.length}/${runs}. Both browsers back on video: p50 ${percentile(.5)} ms, p95 ${percentile(.95)} ms.`);
    }
    if (failures.length) throw new AggregateError(failures, `${failures.length} of ${runs} failover runs failed`);
  } finally {
    await browser.close();
  }
});
