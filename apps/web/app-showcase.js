import * as mediasoupClient from "mediasoup-client";
import { io } from "socket.io-client";

const $ = (selector) => document.querySelector(selector);
const SFU_URL = import.meta.env.VITE_SFU_URL || "http://localhost:13101";
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:13102";
const STANDBY_URL = import.meta.env.VITE_STANDBY_URL || "http://localhost:13104";
let sessionToken = sessionStorage.getItem("lesgomeet.session") || "";
let createdMeetingId;
let activeMeetingId, activeRole;
async function api(path, body, method = "POST") {
  const response = await fetch(`${API_URL}${path}`, { method, headers: { "Content-Type": "application/json", ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "Request failed"), { status: response.status });
  return data;
}
const memberList = $("#member-list");
const meetingList = $("#meeting-list");
const refreshMeetingsButton = $("#show-meetings");
const endMeetingButton = $("#end-selected");
endMeetingButton.onclick = async () => { try { if (!createdMeetingId) throw new Error("Select a meeting you host first."); await api(`/v1/meetings/${createdMeetingId}/end`, {}); createdMeetingId = undefined; memberList.replaceChildren(); await refreshMeetings(); status("Meeting ended."); } catch (error) { status(error.message, true); } };
const notificationList = $("#notification-list");
const notificationsButton = $("#show-notifications");
async function refreshNotifications() {
  const { notifications } = await api("/v1/notifications", undefined, "GET");
  notificationList.replaceChildren();
  for (const notification of notifications) {
    const item = document.createElement("li");
    const label = document.createElement("span"); label.textContent = `${notification.event_type === "member.added" ? "Added to" : "Removed from"} ${notification.title}${notification.read_at ? "" : " (new)"}`; item.append(label);
    if (!notification.read_at) {
      const read = document.createElement("button"); read.type = "button"; read.textContent = "Mark read";
      read.onclick = async () => { try { await api(`/v1/notifications/${notification.id}/read`, {}); await refreshNotifications(); } catch (error) { status(error.message, true); } };
      item.append(read);
    }
    notificationList.append(item);
  }
}
notificationsButton.onclick = async () => { try { await refreshNotifications(); status("Notifications loaded."); } catch (error) { status(error.message, true); } };
async function refreshMeetings() {
  const { meetings } = await api("/v1/meetings", undefined, "GET");
  meetingList.replaceChildren();
  for (const meeting of meetings) {
    const item = document.createElement("li");
    const select = document.createElement("button"); select.type = "button"; select.textContent = `${meeting.title} (${meeting.role}, ${meeting.status})`; select.disabled = meeting.status === "ended";
    select.onclick = async () => { try { $("#room").value = meeting.join_code; createdMeetingId = meeting.role === "host" ? meeting.id : undefined; memberList.replaceChildren(); if (createdMeetingId) await refreshMembers(); status("Meeting selected. Join when ready."); } catch (error) { status(error.message, true); } };
    item.append(select); meetingList.append(item);
  }
}
refreshMeetingsButton.onclick = async () => { try { await refreshMeetings(); status("Meetings loaded."); } catch (error) { status(error.message, true); } };
async function refreshMembers() {
  const { members } = await api(`/v1/meetings/${createdMeetingId}/members`, undefined, "GET");
  memberList.replaceChildren();
  for (const member of members) {
    const item = document.createElement("li");
    const label = document.createElement("span"); label.textContent = `${member.display_name} (${member.role})`; item.append(label);
    if (member.role === "participant") {
      const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "Remove";
      remove.onclick = async () => { try { await api(`/v1/meetings/${createdMeetingId}/members/${member.id}`, undefined, "DELETE"); await refreshMembers(); status("Participant removed from future joins."); } catch (error) { status(error.message, true); } };
      item.append(remove);
    }
    memberList.append(item);
  }
}
$("#room").value = new URLSearchParams(location.search).get("room") || "";

function renderAccount() {
  $("#account-panel").hidden = Boolean(sessionToken);
  $("#host-panel").hidden = !sessionToken;
}
renderAccount();

async function login() {
  const data = await api("/v1/auth/login", {
    email: $("#auth-email").value,
    password: $("#auth-password").value,
  });
  sessionToken = data.token;
  sessionStorage.setItem("lesgomeet.session", sessionToken);
  $("#auth-password").value = "";
  renderAccount();
  status("Signed in");
}

$("#auth-form").onsubmit = async event => {
  event.preventDefault();
  try { await login(); } catch (error) { status(error.message, true); }
};
$("#register").onclick = async () => {
  if (!$("#auth-form").reportValidity()) return;
  const displayName = $("#auth-name").value.trim();
  if (!displayName) {
    $("#auth-name").focus();
    return status("Enter a display name to create an account.", true);
  }
  try {
    await api("/v1/auth/register", {
      email: $("#auth-email").value,
      password: $("#auth-password").value,
      displayName,
    });
    await login();
  } catch (error) { status(error.message, true); }
};
$("#create-form").onsubmit = async event => {
  event.preventDefault();
  try {
    const meeting = await api("/v1/meetings", { title: $("#meeting-title").value });
    createdMeetingId = meeting.id;
    $("#room").value = meeting.join_code;
    await refreshMembers();
    status("Meeting created. Add participants by email before sharing its code.");
  } catch (error) { status(error.message, true); }
};
$("#invite-form").onsubmit = async event => {
  event.preventDefault();
  if (!createdMeetingId) return status("Create or select a meeting you host first.", true);
  try {
    await api("/v1/meetings/" + createdMeetingId + "/members", { email: $("#invite-email").value });
    await refreshMembers();
    $("#invite-email").value = "";
    status("Participant added. Share the meeting code with them.");
  } catch (error) { status(error.message, true); }
};
$("#sign-out").onclick = async () => {
  try {
    if (sessionToken) await api("/v1/auth/logout", {});
    sessionToken = "";
    createdMeetingId = undefined;
    memberList.replaceChildren();
    meetingList.replaceChildren();
    notificationList.replaceChildren();
    sessionStorage.removeItem("lesgomeet.session");
    renderAccount();
    status("Signed out");
  } catch (error) { status(error.message, true); }
};

const tiles = new Map();
const peers = new Map();
const displayedMessages = new Set();

let roomId, displayName, localStream, media;
let joining = false;
let recovering = false;
let accessRevoked = false;
let leaving = false;
let cameraTrack, screenTrack, muted = false, cameraOff = false, raised = false;

const statusLabel = $("#status");
const status = (message, bad = false) => { statusLabel.textContent = message; statusLabel.classList.toggle("bad", bad); };
function emit(event, payload) {
  if (media?.socket.connected) media.socket.emit(event, payload);
}
const eventTime = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

function recordConnection(title, tone = "info") {
  const list = $("#connection-events");
  const item = document.createElement("li");
  const label = document.createElement("strong");
  const timestamp = document.createElement("time");
  const now = new Date();
  label.textContent = title;
  timestamp.dateTime = now.toISOString();
  timestamp.textContent = eventTime.format(now);
  item.dataset.tone = tone;
  item.append(label, timestamp);
  list.prepend(item);
  if (list.children.length > 12) list.lastElementChild.remove();
  $("#activity-empty").hidden = true;
}

function showCall(open) {
  $("#lobby").classList.toggle("hidden", open);
  $("#lobby-nav").classList.toggle("hidden", open);
  $("#call").classList.toggle("hidden", !open);
  $(open ? "#call-status-slot" : "#lobby-status-slot").append(statusLabel);
  if (open) {
    $("#call-title").focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

async function refreshTopology() {
  if ($("#lobby").classList.contains("hidden")) return;
  await Promise.all([["primary", SFU_URL], ["standby", STANDBY_URL]].map(async ([node, url]) => {
    let ready = false;
    try {
      const response = await fetch(new URL("/health", url), { cache: "no-store", signal: AbortSignal.timeout(2500) });
      ready = response.ok && (await response.json()).ready === true;
    } catch {}
    const label = document.querySelector('[data-node-state="' + node + '"]');
    label.dataset.state = ready ? "ready" : "unavailable";
    label.textContent = ready ? "Ready" : "Unavailable";
  }));
}
refreshTopology();
setInterval(refreshTopology, 5000);

async function loadDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  for (const [kind, select] of [["videoinput", $("#camera")], ["audioinput", $("#microphone")]]) {
    select.innerHTML = "";
    select.add(new Option(`Default ${kind === "videoinput" ? "camera" : "microphone"}`, ""));
    devices.filter((item) => item.kind === kind).forEach((item, index) => select.add(new Option(item.label || `${kind === "videoinput" ? "Camera" : "Microphone"} ${index + 1}`, item.deviceId)));
  }
}
loadDevices().catch(() => {});

$("#join-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (joining) return;
  if (!sessionToken) {
    $("#auth-email").focus();
    return status("Sign in before joining a meeting.", true);
  }
  const code = $("#room").value.trim();
  joining = true;
  accessRevoked = false;
  try {
    const admission = await api("/v1/meeting-joins", { code });
    ({ roomId, displayName, meetingId: activeMeetingId, role: activeRole } = admission);
    status("Preparing your camera…");
    localStream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: $("#camera").value ? { exact: $("#camera").value } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: { deviceId: $("#microphone").value ? { exact: $("#microphone").value } : undefined }
    });
    cameraTrack = localStream.getVideoTracks()[0];
    await loadDevices();
    history.replaceState({}, "", `?room=${encodeURIComponent(roomId)}`);
    $("#room-title").textContent = roomId;
    showCall(true);
    addTile("local", displayName, localStream, true);
    await connectMedia(admission);
    endCallButton.hidden = activeRole !== 'host';
  } catch (error) {
    disconnectMedia();
    stopLocalTracks();
    showCall(false);
    $("#connection-events").replaceChildren();
    $("#activity-empty").hidden = false;
    tiles.get("local")?.element.remove();
    tiles.delete("local");
    status(error.message || "Unable to join.", true);
  } finally {
    joining = false;
  }
});

async function connectMedia(admission, recoveryStartedAt) {
  const socket = io(admission.media?.url || SFU_URL, { autoConnect: false, reconnection: false, timeout: 2000 });
  const session = {
    socket, route: admission.media, recoveryStartedAt,
    consumed: new Set(), pendingProducers: new Map(),
  };
  media = session;
  bindMediaEvents(session);
  const call = (event, payload = {}) => new Promise((resolve, reject) => {
    if (!socket.connected || media !== session) return reject(new Error("Media connection closed"));
    socket.timeout(5000).emit(event, payload, (error, data = {}) => {
      if (error || media !== session) reject(new Error("Media connection lost"));
      else if (data.error) reject(new Error(data.error));
      else resolve(data);
    });
  });
  session.call = call;
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve); socket.once("connect_error", reject); socket.connect();
  });
  const room = await call("joinRoom", { roomId, displayName, token: admission.token });
  const iceServers = room.iceServers || [];
  const device = new mediasoupClient.Device();
  await device.load({ routerRtpCapabilities: room.rtpCapabilities });
  session.device = device;
  for (const direction of ["send", "recv"]) {
    const params = await call("createTransport", { direction });
    const transport = direction === "send"
      ? device.createSendTransport({ ...params, iceServers })
      : device.createRecvTransport({ ...params, iceServers });
    session[direction] = transport;
    transport.on("connect", ({ dtlsParameters }, ok, fail) => call("connectTransport", { transportId: params.id, dtlsParameters }).then(ok, fail));
    transport.on("connectionstatechange", state => { if (state === "failed") mediaLost(session); });
  }
  session.send.on("produce", ({ kind, rtpParameters, appData }, ok, fail) => {
    call("produce", { transportId: session.send.id, kind, rtpParameters, appData }).then(({ id }) => ok({ id }), fail);
  });

  const audio = localStream.getAudioTracks()[0];
  if (audio) session.audioProducer = await session.send.produce({ track: audio, stopTracks: false, appData: { source: "microphone" } });
  const video = screenTrack || cameraTrack;
  if (video) session.videoProducer = await session.send.produce({ track: video, stopTracks: false, encodings: [{ maxBitrate: 900000 }], appData: { source: "camera" } });
  if (media !== session || !socket.connected) throw new Error("Media connection closed");
  if (muted) emit("toggleAudio", { muted });
  if (cameraOff) emit("toggleVideo", { videoOff: cameraOff });
  if (raised) emit("raiseHand", { raised });

  for (const peer of room.existingPeers) addPeer(peer);
  for (const producer of room.existingProducers) session.pendingProducers.set(producer.producerId, producer.peerId);
  session.ready = true;
  for (const [producerId, peerId] of session.pendingProducers) subscribe(session, producerId, peerId);
  session.pendingProducers.clear();
  if (session.route) {
    statusLabel.dataset.mediaNode = session.route.id;
    $("#current-relay").textContent = session.route.id === "primary" ? "Primary" : session.route.id === "standby" ? "Standby" : session.route.id;
    recordConnection(
      recoveryStartedAt ? "Media reconnected to " + session.route.id : "Connected to " + session.route.id,
      "success"
    );
    status(recoveryStartedAt ? `Connected to ${session.route.id}. Waiting for remote video…` : `Live on ${session.route.id}`);
  } else {
    $("#current-relay").textContent = "Connected";
    recordConnection("Media connected", "success");
    status("You’re in the meeting");
  }
  updateParticipants();
  refreshChat().catch(error => console.error("Unable to load chat:", error.message));
}

function disconnectMedia() {
  const session = media;
  media = undefined;
  if (!session) return;
  session.socket.removeAllListeners();
  session.socket.disconnect();
  session.send?.close();
  session.recv?.close();
  for (const id of peers.keys()) {
    tiles.get(id)?.element.remove();
    tiles.delete(id);
  }
  peers.clear();
  updateParticipants();
}

async function mediaLost(session) {
  if (media !== session || !session.ready || leaving || accessRevoked || recovering) return;
  if (!session.route) return status("Connection lost. Leave and join again.", true);
  recovering = true;
  const startedAt = performance.now();
  delete statusLabel.dataset.recoveryMs;
  $("#current-relay").textContent = "Reconnecting…";
  recordConnection("Lost connection to " + session.route.id, "alert");
  status("Lost " + session.route.id + ". Reconnecting…");
  disconnectMedia();
  try {
    while (performance.now() - startedAt < 20000 && !leaving && !accessRevoked) {
      try {
        const admission = await api("/v1/meeting-joins", { code: roomId });
        if (leaving || accessRevoked) return;
        await connectMedia(admission, startedAt);
        return;
      } catch (error) {
        disconnectMedia();
        if (leaving || accessRevoked) return;
        if ([401, 403, 404].includes(error.status)) return revokeAccess(error.message);
        await new Promise(resolve => setTimeout(resolve, 700));
      }
    }
    if (!leaving && !accessRevoked) {
      $("#current-relay").textContent = "Disconnected";
      recordConnection("Recovery timed out", "alert");
      status("Couldn’t reconnect. Leave the call and join again.", true);
    }
  } finally {
    recovering = false;
  }
}

async function subscribe(session, producerId, peerId) {
  const { consumed, recv, call, device } = session;
  if (media !== session || consumed.has(producerId)) return;
  consumed.add(producerId);
  try {
    const data = await call("consume", { producerId, rtpCapabilities: device.rtpCapabilities, transportId: recv.id });
    const consumer = await recv.consume(data);
    const peer = peers.get(peerId);
    if (media !== session || !peer) return consumer.close();
    if (!peer.stream) peer.stream = new MediaStream();
    peer.stream.addTrack(consumer.track);
    const video = addTile(peerId, peer.displayName, peer.stream);
    if (consumer.kind === "video" && session.recoveryStartedAt) {
      video.requestVideoFrameCallback?.(() => {
        if (media !== session || session.firstFrame) return;
        session.firstFrame = true;
        const elapsed = Math.round(performance.now() - session.recoveryStartedAt);
        statusLabel.dataset.recoveryMs = elapsed;
        const duration = (elapsed / 1000).toFixed(2) + " s";
        $("#last-recovery").textContent = duration;
        recordConnection("First remote video frame · " + duration, "success");
        status("Video recovered on " + session.route.id + " in " + duration);
      });
    }
    await call("resumeConsumer", { consumerId: consumer.id });
  } catch (error) {
    consumed.delete(producerId);
    if (media === session) console.error("Unable to receive track:", error.message);
  }
}

function addPlaceholder(id, name) { if (!tiles.has(id)) addTile(id, name, new MediaStream()); }
function addTile(id, name, stream, local = false) {
  let tile = tiles.get(id);
  if (!tile) {
    const element = document.createElement("article"); element.className = "tile"; element.id = `tile-${id}`;
    element.innerHTML = `<video autoplay playsinline ${local ? "muted" : ""}></video><div class="tile-gradient"></div><div class="tile-name"></div><div class="tile-state"></div><button class="pin" title="Pin participant">⌗</button>`;
    element.querySelector(".pin").onclick = (event) => { event.stopPropagation(); document.querySelectorAll(".tile").forEach((item) => item.classList.toggle("pinned", item === element)); };
    $("#video-grid").append(element); tile = { element, stream }; tiles.set(id, tile);
  }
  const video = tile.element.querySelector("video");
  if (video.srcObject !== stream) video.srcObject = stream;
  tile.element.querySelector(".tile-name").textContent = `${name}${local ? " (You)" : ""}`;
  return video;
}
function addPeer(peer) { if (peers.has(peer.id)) return; peers.set(peer.id, peer); addPlaceholder(peer.id, peer.displayName); updateParticipants(); }
function removePeer(id) { peers.delete(id); tiles.get(id)?.element.remove(); tiles.delete(id); updateParticipants(); }
function updateParticipants() {
  const list = $("#participant-list"); list.innerHTML = "";
  [["local", displayName || "You"], ...Array.from(peers, ([id, peer]) => [id, peer.displayName])].forEach(([id, name]) => {
    const row = document.createElement("li");
    const avatar = document.createElement("span"); avatar.className = "avatar"; avatar.textContent = name[0]?.toUpperCase() || "?";
    const label = document.createElement("span"); label.textContent = `${name}${id === "local" ? " (You)" : ""}`;
    row.append(avatar, label); list.append(row);
  });
  const total = peers.size + 1;
  $("#participant-count").textContent = total;
  $("#stage-count").textContent = total + (total === 1 ? " participant" : " participants");
}
function addChat(name, text, own = false) { const item = document.createElement("article"); item.className = `message ${own ? "self" : ""}`; item.innerHTML = `<b></b><p></p>`; item.querySelector("b").textContent = name; item.querySelector("p").textContent = text; $("#messages").append(item); $("#messages").scrollTop = $("#messages").scrollHeight; }
async function refreshChat() {
  const { messages } = await api(`/v1/chat/${encodeURIComponent(roomId)}`, undefined, "GET");
  for (const message of messages) {
    if (displayedMessages.has(message.id)) continue;
    displayedMessages.add(message.id); addChat(message.display_name, message.body);
  }
}

$("#btn-mute").onclick = () => {
  muted = !muted;
  for (const track of localStream.getAudioTracks()) track.enabled = !muted;
  if (muted) media?.audioProducer?.pause();
  else media?.audioProducer?.resume();
  emit("toggleAudio", { muted });
  $("#btn-mute").classList.toggle("active", muted);
  $("#btn-mute span").textContent = muted ? "Unmute" : "Mute";
};
$("#btn-cam").onclick = () => {
  cameraOff = !cameraOff;
  cameraTrack.enabled = !cameraOff;
  if (screenTrack) screenTrack.enabled = !cameraOff;
  if (cameraOff) media?.videoProducer?.pause();
  else media?.videoProducer?.resume();
  emit("toggleVideo", { videoOff: cameraOff });
  $("#btn-cam").classList.toggle("active", cameraOff);
  $("#btn-cam span").textContent = cameraOff ? "Camera on" : "Camera";
};
$("#btn-share").onclick = async () => {
  const session = media;
  if (!session?.ready) return;
  const button = $("#btn-share");
  button.disabled = true;
  let track;
  try {
    if (screenTrack) return await stopSharing();
    const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
    track = display.getVideoTracks()[0];
    if (media !== session) return track.stop();
    await session.videoProducer.replaceTrack({ track });
    if (media !== session) return track.stop();
    screenTrack = track;
    track.onended = () => stopSharing().catch(console.error);
    localStream.removeTrack(cameraTrack);
    localStream.addTrack(track);
    button.classList.add("active");
    $("#btn-share span").textContent = "Stop sharing";
  } catch (error) {
    track?.stop();
    console.error(error);
  } finally {
    button.disabled = false;
  }
};
async function stopSharing() {
  const track = screenTrack;
  if (!track) return;
  screenTrack = undefined;
  localStream.removeTrack(track);
  track.stop();
  localStream.addTrack(cameraTrack);
  $("#btn-share").classList.remove("active");
  $("#btn-share span").textContent = "Present";
  await media?.videoProducer?.replaceTrack({ track: cameraTrack });
}
$("#btn-hand").onclick = () => { raised = !raised; emit("raiseHand", { raised }); $("#btn-hand").classList.toggle("active", raised); $("#btn-hand").setAttribute("aria-pressed", String(raised)); };
$("#chat-form").onsubmit = async (event) => { event.preventDefault(); const input = $("#chat-input"); const text = input.value.trim(); if (!text) return; try { const message = await api(`/v1/chat/${encodeURIComponent(roomId)}`, { text }); if (!displayedMessages.has(message.id)) { displayedMessages.add(message.id); addChat(message.display_name, message.body, true); } emit("chatMessage", { messageId: message.id }); input.value = ""; } catch (error) { status(error.message, true); } };
$("#reactions").onclick = (event) => { if (event.target.matches("button")) emit("reaction", { value: event.target.textContent }); };
$("#copy-link").onclick = async () => { await navigator.clipboard.writeText(location.href); $("#copy-link").textContent = "Link copied"; setTimeout(() => $("#copy-link").textContent = "Copy joining info", 1500); };
function stopLocalTracks() {
  localStream?.getTracks().forEach(track => track.stop());
  cameraTrack?.stop();
}
function leaveCall() {
  leaving = true;
  disconnectMedia();
  stopLocalTracks();
  location.href = location.pathname;
}
function revokeAccess(reason) {
  accessRevoked = true;
  disconnectMedia();
  stopLocalTracks();
  $("#current-relay").textContent = "Disconnected";
  recordConnection("Room connection closed", "alert");
  status(reason || "Meeting access revoked.", true);
}
$("#btn-leave").onclick = leaveCall;
const endCallButton = document.createElement("button"); endCallButton.type = "button"; endCallButton.className = "control danger"; endCallButton.textContent = "End meeting for all"; endCallButton.hidden = true;
endCallButton.onclick = async () => { try { endCallButton.disabled = true; await api(`/v1/meetings/${activeMeetingId}/end`, {}); leaveCall(); } catch (error) { endCallButton.disabled = false; status(error.message, true); } };
$("#controls").append(endCallButton);
function setSidePanel(open) {
  $("#sidepanel").classList.toggle("hidden", !open);
  $("#toggle-panel").setAttribute("aria-expanded", String(open));
  if (!open) $("#toggle-panel").focus();
}
$("#toggle-panel").onclick = () => setSidePanel($("#sidepanel").classList.contains("hidden"));
$("#close-panel").onclick = () => setSidePanel(false);

function selectSidePanelTab(people) {
  $("#people-tab").setAttribute("aria-pressed", String(people));
  $("#chat-tab").setAttribute("aria-pressed", String(!people));
  $("#participant-list").hidden = !people;
  $("#chat-content").hidden = people;
}
$("#people-tab").onclick = () => selectSidePanelTab(true);
$("#chat-tab").onclick = () => selectSidePanelTab(false);

function bindMediaEvents(session) {
  const { socket } = session;
  socket.on("newProducer", ({ producerId, peerId }) => {
    if (session.ready) subscribe(session, producerId, peerId);
    else session.pendingProducers.set(producerId, peerId);
  });
  socket.on("disconnect", () => mediaLost(session));
  socket.on("accessRevoked", ({ reason }) => revokeAccess(reason));
  socket.on("peerJoined", addPeer);
  socket.on("peerLeft", ({ peerId }) => removePeer(peerId));
  socket.on("chatMessage", async ({ message } = {}) => {
    if (message?.id && typeof message.body === "string" && typeof message.display_name === "string") {
      if (!displayedMessages.has(message.id)) { displayedMessages.add(message.id); addChat(message.display_name, message.body); }
      return;
    }
    try { await refreshChat(); } catch (error) { console.error('Unable to refresh chat:', error); }
  });
  socket.on("reaction", ({ value }) => { const reaction = document.createElement("div"); reaction.className = "reaction"; reaction.textContent = value; document.body.append(reaction); setTimeout(() => reaction.remove(), 1800); });
  socket.on("peerHandRaised", ({ peerId, raised }) => { const tile = tiles.get(peerId); if (tile) tile.element.querySelector(".tile-state").textContent = raised ? "✋" : ""; });
}
