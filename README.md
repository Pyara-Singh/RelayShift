# RelayShift

RelayShift demonstrates live WebRTC failover. Kill the active mediasoup server during a two-browser call and both clients reconnect to a standby, republish their local tracks, and resume audio and video without a page refresh.

**[Watch the failover demo](media/failover.webm)** · **[View the redesigned lobby](media/lobby.png)**

![RelayShift after failover. Both video feeds are visible, the current relay is Standby, and the timeline records the disconnect, reconnect, and first remote video frame.](media/call-recovery.png)

In an initial five-trial local benchmark, **5 of 5 calls recovered**, with a **3.45 s median** and **4.17 s slowest run** for both clients to resume video. This measures from the Docker kill request to the first presented remote frame in the slower browser. The in-call timer starts when each browser detects the disconnect.

## Run the demo

Start the dedicated stack from this repository in PowerShell with Docker Desktop running.

```powershell
$env:JOIN_TOKEN_SECRET = [guid]::NewGuid().ToString('N')
$env:INTERNAL_API_SECRET = [guid]::NewGuid().ToString('N')
docker compose up --build -d
```

1. Open [RelayShift](http://localhost:18083) in two browser profiles and create a separate account in each.
2. In the host’s room lobby, create a meeting and invite the guest by their registered email. Copy the meeting code into the guest’s lobby and join from both profiles.
3. When both sides see remote video and the connection activity shows **Live on primary**, kill the primary.

```powershell
docker container kill --signal SIGKILL relayshift-sfu-1
```

The clients move through **Reconnecting**, **Connected to standby**, and **Video recovered**. The activity panel shows the current relay and the time to the first recovered frame.

Restart the primary for your next demo. The recovered room stays on its healthy standby.

```powershell
docker container start relayshift-sfu-1
```

## How failover works

1. The Node.js API checks PostgreSQL room membership and uses an atomic Redis operation to choose a media server. Each SFU renews a three-second Redis lease every 500 ms. A restarted SFU gets a new lease identity.
2. The API keeps the current room assignment while its lease is valid. On a lease change, the API assigns the first healthy node and issues a fresh join token bound to that process. The SFU checks the lease on admission.
3. On disconnect, each browser requests fresh admission, reconnects signaling through Socket.IO, builds new WebRTC transports, and republishes its existing camera and microphone tracks. The browser records the first presented remote video frame.

The local setup runs both media servers on one machine with shared Redis and API dependencies. The demo measures an abrupt SFU process loss and the brief media interruption while clients reconnect.

## Browser tests and benchmark

Run the test while the demo stack is running. It will kill and restart the primary.

```powershell
npm ci --prefix apps/web
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:RELAYSHIFT_RUNS = '1'
npm run test:relayshift
```

The Playwright test checks remote video frames and inbound audio packets after failover, verifies that both browsers retain their local track IDs, and checks that the room stays on the standby after the primary restarts. It also verifies that an old join token cannot reopen the room on the restarted primary.

Set `RELAYSHIFT_RUNS` to a value from 1 to 50. The benchmark reports failures and both recovery times per run. Multi-run reports include p50 and p95 for successful trials, using the slower browser for each trial.
