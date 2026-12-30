# RelayShift

RelayShift restores a live browser call after its media server crashes. It uses LesGoMeet’s existing Node.js API, PostgreSQL membership, Socket.IO signaling, and WebRTC client. The demo runs two mediasoup SFUs on one machine.

## Run the demo

Start the dedicated stack from this repository in PowerShell with Docker Desktop running.

```powershell
$env:JOIN_TOKEN_SECRET = [guid]::NewGuid().ToString('N')
$env:INTERNAL_API_SECRET = [guid]::NewGuid().ToString('N')
docker compose up --build -d
```

Open [RelayShift](http://localhost:18083) in two browser profiles. Create two accounts, have the host create a meeting and invite the guest by email, then join both profiles with the host’s meeting code. Once both sides can see the other’s video and the header says **Live on primary**, use this command to kill that SFU.

```powershell
docker container kill --signal SIGKILL relayshift-sfu-1
```

Both clients should briefly lose video, reconnect automatically, and display the time from detecting the disconnect to presenting the first remote video frame. Restart the primary after video returns. The existing room stays on the standby and new rooms can go to the primary again.

```powershell
docker container start relayshift-sfu-1
```

## What happens during failover

1. Each SFU renews a three-second Redis lease every 500 ms. The lease identifies the process, including a fresh ID on restart.
2. After checking meeting membership in PostgreSQL, the API resolves the owner in a single Redis script. It keeps the current owner while its process lease is live. Otherwise it picks the first live node in `SFU_NODES`. The join token includes the assigned process lease, and the SFU checks it before admitting the client.
3. After losing its connection, the browser requests fresh admission for the same room. It builds new send and receive transports on the assigned SFU, republishes its local tracks, and subscribes to the other participants. Local camera and microphone tracks stay open during recovery.

The demo covers abrupt SFU process loss. Both SFUs share one Redis instance and the same API. Recovery interrupts media while browsers rejoin. Both timing measurements end at the first presented remote video frame. The browser measures from disconnect detection and the test also measures from the Docker kill request.

## Run the browser test

Run the browser test while the demo stack is running.

```powershell
npm ci --prefix apps/web
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:RELAYSHIFT_RUNS = '1'
npm run test:relayshift
```

The Playwright test starts two isolated Chrome contexts with simulated devices, sends `SIGKILL` to the RelayShift primary, and waits for real video frames and inbound audio packets on the standby. It checks that both browsers keep the same local track IDs, the room stays on the standby after the primary restarts, and an old join token cannot reopen the room on the restarted primary.

Set `RELAYSHIFT_RUNS` to up to `50` for a longer benchmark. The test reports both client timings per run, failures, and p50/p95 for successful runs using the slower of the two clients. The benchmark’s clock starts when it invokes Docker’s kill command, so that number includes Docker CLI overhead. The dedicated demo stack uses a higher API rate limit so repeated trials from one machine can complete.
