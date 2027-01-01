# RelayShift

RelayShift is a WebRTC video calling app that recovers when its media server crashes. Both browsers reconnect to a standby, republish their camera and microphone tracks, and resume the call without refreshing the page.

**[Watch the failover recording](media/failover.webm)** · [Open the video directly](https://raw.githubusercontent.com/Pyara-Singh/RelayShift/main/media/failover.webm) · [View the lobby](media/lobby.png)

The recording and screenshots are public and require no sign-in. The recording shows a live call, a real `SIGKILL` on the primary media server, and both browsers recovering on the standby. The cameras are simulated.

![RelayShift after failover. Both video feeds are visible, the current relay is Standby, and the timeline shows the disconnect, reconnection, and first remote frame.](media/call-recovery.png)

## Recovery benchmark

The smaller warm standby recovered in **8 of 8** local crash tests, with a **3.36 s median** to video and a **3.72 s p95**. The initial five-trial benchmark measured a 3.45 s median. The table compares both standby configurations using the same local setup and test.

| Standby configuration | Successful recoveries | p50 to video | p95 to video |
| --- | ---: | ---: | ---: |
| Default, no container resource caps | 8/8 | 3.46 s | 4.16 s |
| 0.50 vCPU and 192 MiB RAM | 8/8 | 3.36 s | 3.72 s |

Each trial used two Chrome contexts, one two-person room, and a real primary process kill. The benchmark starts when the test issues the Docker kill command and ends when the slower browser presents its first remote frame. The UI timer starts at disconnect detection. The test also verifies inbound audio and checks that both browsers retain their local track IDs.

## How failover works

```mermaid
flowchart LR
    Browsers[Browsers] <-->|WebRTC| Primary[Primary mediasoup SFU]
    Browsers -. WebRTC after failover .-> Standby[Standby mediasoup SFU]
    Browsers -->|Fresh join request| API[Express API]
    API -->|Verify room membership| PG[(PostgreSQL)]
    API -->|Assign a live relay| Redis[(Redis)]
    Primary -->|Renew lease| Redis
    Standby -->|Renew lease| Redis
```

1. **Assign a relay.** The Express API checks room membership in PostgreSQL. An atomic Redis operation keeps a room on its current media server while that process holds a valid lease. Each server renews a three-second lease every 500 ms.
2. **Reconnect.** On disconnect, each browser requests a fresh join token bound to the chosen process. It rebuilds Socket.IO signaling and WebRTC transports, then republishes its existing media tracks.
3. **Measure the return.** The call UI logs the disconnect, reconnection, and first presented remote video frame. A recovered room stays on the healthy standby when the old primary restarts.

The Vite frontend shows relay health in the lobby and the recovery timeline in the call. The Docker Compose setup runs both media servers on one machine and shares the API and Redis. The benchmark covers process failure and one two-person room. Hosted capacity and host-level failover need separate testing.

## Run locally

Start Docker Desktop, then run these commands in PowerShell from the repository root.

```powershell
$env:JOIN_TOKEN_SECRET = [guid]::NewGuid().ToString('N')
$env:INTERNAL_API_SECRET = [guid]::NewGuid().ToString('N')
docker compose up --build -d
```

1. Open [RelayShift](http://localhost:18083) in two browser profiles and create a separate account in each.
2. Create a meeting as the host and invite the guest by their registered email. Enter the meeting code in both browsers and join.
3. When both browsers show remote video and the call shows **Live on primary**, kill the primary.

```powershell
docker container kill --signal SIGKILL relayshift-sfu-1
```

Watch the call recover and inspect **Connection activity**. Restart the primary when you are ready for another run.

```powershell
docker container start relayshift-sfu-1
```

### Smaller warm standby

Use the same secret environment variables and load the override below. The standby stays ready with 0.50 vCPU and 192 MiB RAM. The primary uses its default resource settings.

```powershell
docker compose -f compose.yaml -f infra/compose.small-standby.yaml up --build -d
```

Run `docker compose up -d` from the repository root to return to the default standby.

## Run the browser benchmark

GitHub Actions runs one two-browser crash trial with the [smaller standby](infra/compose.small-standby.yaml) on pushes and pull requests. [View the CI runs](https://github.com/Pyara-Singh/RelayShift/actions/workflows/ci.yml).

With the stack running and Chrome installed, run the Playwright test. It kills and restarts the primary during each trial.

```powershell
npm ci --prefix apps/web
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:RELAYSHIFT_RUNS = '8'
npm run test:relayshift
```

Set `RELAYSHIFT_RUNS` from 1 to 50. The test reports failures and the time to video per browser, along with p50 and p95 for successful trials when running more than once. It checks that a recovered room stays on the standby and that the restarted primary rejects a stale join token.
