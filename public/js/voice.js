// Voz, WebRTC (negociação "perfect negotiation") e transmissão de tela.
const voice = {
  channelId: null,
  lastChannelId: null,  // salvo quando a conexão cai, para oferecer reentrada
  serverId: null,
  localStream: null,
  screenStream: null,
  peers: new Map(),        // socketId -> {pc, uid, polite, makingOffer, ignoreOffer}
  streamMeta: new Map(),   // socketId -> streamId da transmissão de tela da pessoa
  muted: safeGet('dgr_muted') === '1',
  deafened: false,
  mutedBeforeDeafen: false,
  localMutes: new Set(),
  noiseSuppression: safeGet('dgr_ns') !== '0',
  ptt: safeGet('dgr_ptt') === '1',
  pttHeld: false,
  keys: safeJson('dgr_keys', { ptt: 'KeyV', mute: 'KeyM', deafen: 'KeyN' }),
  canStream: false,
  watching: null
};
const FALLBACK_ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
// O servidor manda a lista (STUN + TURN com credencial temporal) no login.
function rtcConfig() {
  return { iceServers: (S.iceServers && S.iceServers.length) ? S.iceServers : FALLBACK_ICE };
}
async function refreshIceServers() {
  try {
    const r = await fetch(`${S.serverUrl}/api/voice?t=${encodeURIComponent(S.token || '')}`);
    if (!r.ok) return;
    const j = await r.json();
    if (j.iceServers && j.iceServers.length) S.iceServers = j.iceServers;
  } catch {}
}

const QUALITIES = [
  { id: '720p30', h: 720, w: 1280, fps: 30, label: '720p · 30 fps', bitrate: 2500000 },
  { id: '1080p30', h: 1080, w: 1920, fps: 30, label: '1080p · 30 fps', bitrate: 6000000 },
  { id: '1080p60', h: 1080, w: 1920, fps: 60, label: '1080p · 60 fps', bitrate: 9000000 },
  { id: '1440p60', h: 1440, w: 2560, fps: 60, label: '1440p · 60 fps', bitrate: 14000000 },
  { id: '2160p60', h: 2160, w: 3840, fps: 60, label: '4K · 60 fps', bitrate: 25000000 },
  { id: '2160p120', h: 2160, w: 3840, fps: 120, label: '4K · 120 fps · ultra bitrate', bitrate: 75000000, ultra: true }
];

function micConstraints() {
  const id = safeGet('dgr_mic');
  return { audio: { deviceId: id ? { ideal: id } : undefined, echoCancellation: true, noiseSuppression: voice.noiseSuppression, autoGainControl: true } };
}

function applyMicEnabled() {
  const enabled = !voice.muted && !voice.deafened && (!voice.ptt || voice.pttHeld);
  voice.localStream?.getAudioTracks().forEach(t => { t.enabled = enabled; });
  audioEngine.localEnabled = enabled;
}

async function joinVoice(channelId) {
  if (voice.channelId === channelId) return;
  audioEngine.ensureContext();
  if (!voice.localStream) {
    try { voice.localStream = await navigator.mediaDevices.getUserMedia(micConstraints()); }
    catch { toast('Microfone indisponível. Você entra só para ouvir.', 'error'); }
  }
  if (voice.channelId) leaveVoice({ silent: true });
  const res = await rpc('voice:join', { channelId, muted: voice.muted, deafened: voice.deafened });
  if (!res.ok) { stopLocalMic(); return; }
  voice.channelId = res.channelId;
  voice.lastChannelId = res.channelId;
  voice.serverId = res.serverId;
  voice.canStream = res.canStream;
  applyMicEnabled();
  if (voice.localStream) audioEngine.attachLocal(voice.localStream, S.me.id);
  for (const p of res.peers) {
    if (p.streaming && p.streamId) voice.streamMeta.set(p.socketId, p.streamId);
    getPeer(p.socketId, p.uid);
  }
  audioEngine.playTone('join');
  renderVoicePanel();
  renderSidebar();
  renderRail();
}

function stopLocalMic() {
  voice.localStream?.getTracks().forEach(t => t.stop());
  voice.localStream = null;
  audioEngine.detachLocal();
}

function leaveVoice({ silent = false } = {}) {
  if (!voice.channelId) return;
  stopScreenShare({ notify: false });
  for (const id of Array.from(voice.peers.keys())) closePeer(id);
  rpc('voice:leave', {}, { silent: true });
  voice.channelId = null;
  voice.lastChannelId = null;
  voice.serverId = null;
  voice.streamMeta.clear();
  if (!silent) { stopLocalMic(); audioEngine.playTone('leave'); }
  renderVoicePanel();
  renderSidebar();
  renderRail();
  renderStage();
}

// conexão caiu: limpa tudo sem avisar o servidor
function voiceHardReset() {
  if (!voice.channelId) return;
  voice.lastChannelId = voice.channelId;
  stopScreenShare({ notify: false });
  for (const id of Array.from(voice.peers.keys())) closePeer(id);
  voice.channelId = null;
  voice.serverId = null;
  voice.streamMeta.clear();
  stopLocalMic();
  renderVoicePanel();
  renderSidebar();
  renderRail();
  renderStage();
}

// Depois de uma queda, pergunta antes de pedir microfone/câmera de novo.
function offerVoiceRejoin() {
  const id = voice.lastChannelId;
  if (!id || voice.channelId || !findChannel(id)) return;
  voice.lastChannelId = null;
  const f = findChannel(id);
  openModal({
    title: 'Voltar para a call?',
    size: 'sm',
    body: `<p class="muted">A conexão de voz caiu junto com o servidor. Sua conta e suas mensagens estão intactas.</p>
      <div class="note">${icon('volume-2', 18)}<span>Voltar para <strong>${esc(f.ch.name)}</strong> em ${esc(f.srv.name)}?</span></div>`,
    actions: [
      { label: 'Agora não' },
      { label: 'Voltar para a call', kind: 'primary', fn: () => joinVoice(id) }
    ]
  });
}

function uidOfSocket(socketId) {
  return (S.voiceStates[voice.channelId] || []).find(u => u.socketId === socketId)?.uid || null;
}

function getPeer(socketId, uid) {
  if (voice.peers.has(socketId)) return voice.peers.get(socketId);
  const pc = new RTCPeerConnection(rtcConfig());
  const peer = { pc, uid: uid || uidOfSocket(socketId), polite: S.socket.id > socketId, makingOffer: false, ignoreOffer: false };
  voice.peers.set(socketId, peer);
  if (voice.localStream) voice.localStream.getTracks().forEach(t => pc.addTrack(t, voice.localStream));
  if (voice.screenStream) addScreenTracks(pc);

  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      S.socket.emit('webrtc:signal', { to: socketId, description: pc.localDescription });
    } catch (e) { console.warn('negociação', e); }
    finally { peer.makingOffer = false; }
  };
  pc.onicecandidate = ({ candidate }) => { if (candidate) S.socket.emit('webrtc:signal', { to: socketId, candidate }); };
  pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') pc.restartIce?.(); };
  pc.ontrack = ({ track, streams }) => {
    const stream = streams[0] || new MediaStream([track]);
    const isScreen = stream.getVideoTracks().length > 0 || voice.streamMeta.get(socketId) === stream.id;
    if (track.kind === 'video') {
      renderVideoTile(socketId, peer.uid, stream);
      track.onended = () => { removeVideoTile(socketId); audioEngine.detachStreamAudio(socketId); voice.streamMeta.delete(socketId); };
    } else if (isScreen) {
      // áudio da transmissão vai para um canal separado (volume próprio, não mistura com a voz)
      audioEngine.attachStreamAudio(socketId, stream);
      markTileAudio(socketId);
    } else {
      if ((S.me.blocked || []).includes(peer.uid)) return;
      audioEngine.attachRemoteStream(socketId, peer.uid, stream);
      if (voice.localMutes.has(peer.uid)) audioEngine.setPeerMuted(peer.uid, true);
    }
  };
  return peer;
}

function closePeer(socketId) {
  const p = voice.peers.get(socketId);
  if (p) { try { p.pc.close(); } catch {} }
  voice.peers.delete(socketId);
  voice.streamMeta.delete(socketId);
  audioEngine.detachPeer(socketId);
  removeVideoTile(socketId);
}

async function onSignal({ from, description, candidate }) {
  if (!voice.channelId) return;
  const peer = getPeer(from);
  const pc = peer.pc;
  try {
    if (description) {
      const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription(description);
      if (description.type === 'offer') {
        await pc.setLocalDescription();
        S.socket.emit('webrtc:signal', { to: from, description: pc.localDescription });
      }
    } else if (candidate) {
      try { await pc.addIceCandidate(candidate); } catch (e) { if (!peer.ignoreOffer) console.warn('ice', e); }
    }
  } catch (e) { console.warn('sinalização', e); }
}

function bindVoiceEvents(sock) {
  sock.on('webrtc:signal', onSignal);
  sock.on('voice:state', ({ channelId, users }) => {
    if (users.length) S.voiceStates[channelId] = users; else delete S.voiceStates[channelId];
    if (channelId === voice.channelId) {
      for (const u of users) { const p = voice.peers.get(u.socketId); if (p && !p.uid) p.uid = u.uid; }
      renderVoicePanel();
      renderStage();
    }
    queueRender(() => { renderSidebar(); renderRail(); if (S.view === 'home' && !S.activeChannelId) renderHome(); });
  });
  sock.on('voice:peer-joined', ({ socketId, uid }) => { if (voice.channelId) { getPeer(socketId, uid); audioEngine.playTone('join'); } });
  sock.on('voice:peer-left', ({ socketId }) => { if (voice.peers.has(socketId)) { closePeer(socketId); audioEngine.playTone('leave'); } });
  sock.on('voice:peer-stream', ({ socketId, streaming, streamId }) => {
    if (streaming) voice.streamMeta.set(socketId, streamId);
    else { voice.streamMeta.delete(socketId); removeVideoTile(socketId); audioEngine.detachStreamAudio(socketId); }
  });
  sock.on('voice:left', ({ channelId }) => {
    // o servidor nos removeu (expulso, canal apagado, etc.)
    if (voice.channelId === channelId) leaveVoiceLocalOnly();
  });
  sock.on('voice:play-sound', ({ soundId }) => { if (!voice.deafened) playItemSound(soundId); });
}

function leaveVoiceLocalOnly() {
  stopScreenShare({ notify: false });
  for (const id of Array.from(voice.peers.keys())) closePeer(id);
  voice.channelId = null;
  voice.lastChannelId = null;
  voice.serverId = null;
  stopLocalMic();
  renderVoicePanel();
  renderSidebar();
  renderRail();
  renderStage();
}

// ---------------- controles ----------------
function toggleMute() {
  if (voice.deafened) { toggleDeafen(); return; }
  voice.muted = !voice.muted;
  safeSet('dgr_muted', voice.muted ? '1' : '0');
  applyMicEnabled();
  audioEngine.playTone('mute');
  if (voice.channelId) rpc('voice:update', { muted: voice.muted }, { silent: true });
  renderMeBar();
  renderVoicePanel();
}

function toggleDeafen() {
  voice.deafened = !voice.deafened;
  if (voice.deafened) { voice.mutedBeforeDeafen = voice.muted; voice.muted = true; }
  else voice.muted = voice.mutedBeforeDeafen;
  safeSet('dgr_muted', voice.muted ? '1' : '0');
  audioEngine.setDeafened(voice.deafened);
  applyMicEnabled();
  audioEngine.playTone('mute');
  if (voice.channelId) rpc('voice:update', { muted: voice.muted, deafened: voice.deafened }, { silent: true });
  renderMeBar();
  renderVoicePanel();
}

function toggleLocalMute(uid) {
  if (voice.localMutes.has(uid)) voice.localMutes.delete(uid); else voice.localMutes.add(uid);
  audioEngine.setPeerMuted(uid, voice.localMutes.has(uid));
}

async function setNoiseSuppression(on) {
  voice.noiseSuppression = on;
  safeSet('dgr_ns', on ? '1' : '0');
  const t = voice.localStream?.getAudioTracks()[0];
  if (t) await t.applyConstraints({ noiseSuppression: on, echoCancellation: true, autoGainControl: true }).catch(() => {});
}

async function switchMic(deviceId) {
  safeSet('dgr_mic', deviceId || '');
  if (!voice.localStream) return;
  let ns = null;
  try {
    const old = voice.localStream;
    const oldTracks = old.getAudioTracks();
    ns = await navigator.mediaDevices.getUserMedia(micConstraints());
    const nt = ns.getAudioTracks()[0];
    if (!nt) throw new Error('Nenhuma faixa de microfone.');
    for (const p of voice.peers.values()) {
      let replaced = false;
      for (const s of p.pc.getSenders()) {
        if (s.track && oldTracks.includes(s.track)) { await s.replaceTrack(nt); replaced = true; }
      }
      // se por algum motivo o sender antigo sumiu, adiciona a nova faixa (renegocia sozinho)
      if (!replaced) { try { p.pc.addTrack(nt, ns); } catch {} }
    }
    old.getTracks().forEach(t => t.stop());
    voice.localStream = ns;
    applyMicEnabled();
    audioEngine.attachLocal(ns, S.me.id);
    renderVoicePanel();
  } catch {
    if (ns) ns.getTracks().forEach(t => t.stop());
    toast('Não foi possível trocar o microfone.', 'error');
  }
}

function initVoiceKeys() {
  const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  window.addEventListener('keydown', (e) => {
    if (typing() || e.repeat || !S.ready) return;
    if (e.code === voice.keys.mute && e.ctrlKey) { e.preventDefault(); toggleMute(); }
    if (e.code === voice.keys.deafen && e.ctrlKey) { e.preventDefault(); toggleDeafen(); }
    if (voice.ptt && e.code === voice.keys.ptt) { voice.pttHeld = true; applyMicEnabled(); }
  });
  window.addEventListener('keyup', (e) => { if (voice.ptt && e.code === voice.keys.ptt) { voice.pttHeld = false; applyMicEnabled(); } });
  window.addEventListener('blur', () => { if (voice.pttHeld) { voice.pttHeld = false; applyMicEnabled(); } });

  audioEngine.onSpeakingChange = (set) => {
    $$('[data-voice-user]').forEach(el => el.classList.toggle('speaking', set.has(el.dataset.voiceUser)));
    $$('.tile[data-uid]').forEach(el => el.classList.toggle('speaking', set.has(el.dataset.uid)));
  };

  // ping da conexão
  setInterval(async () => {
    if (!voice.channelId || !voice.peers.size) return;
    const first = voice.peers.values().next().value;
    try {
      const stats = await first.pc.getStats();
      stats.forEach(r => {
        if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime !== undefined) {
          const el = $('#vp-ping');
          if (el) el.textContent = `${Math.round(r.currentRoundTripTime * 1000)} ms`;
        }
      });
    } catch {}
  }, 3000);
}

// ---------------- painel de voz ----------------
function renderVoicePanel() {
  const panel = $('#voice-panel');
  if (!voice.channelId) { panel.classList.add('hidden'); return; }
  const f = findChannel(voice.channelId);
  panel.classList.remove('hidden');
  panel.innerHTML = `
    <div class="vp-top">
      <div class="vp-status">${icon('radio', 15)}<div><b>Conectado à voz</b><button class="link small" data-server="${esc(voice.serverId)}">${esc(f?.ch.name || 'Sala')} · ${esc(f?.srv.name || '')}</button></div></div>
      <span class="vp-ping" id="vp-ping" title="Latência">— ms</span>
      <button class="ghost-icon danger" id="vp-leave" title="Sair da sala">${icon('phone-off', 18)}</button>
    </div>
    <div class="vp-actions">
      <button class="vp-btn ${voice.screenStream ? 'on' : ''}" id="vp-screen" title="${voice.screenStream ? 'Parar transmissão' : 'Transmitir tela'}">${icon(voice.screenStream ? 'monitor-off' : 'monitor-up', 18)}</button>
      <button class="vp-btn ${voice.noiseSuppression ? 'on' : ''}" id="vp-ns" title="Supressão de ruído">${icon('wand-sparkles', 18)}</button>
      <button class="vp-btn" id="vp-sound" title="Soundboard">${icon('sticker', 18)}</button>
      <button class="vp-btn" id="vp-spatial" title="Áudio espacial">${icon('orbit', 18)}</button>
    </div>
    <div class="vp-stream-row" title="Controles da transmissão de tela">
      <span class="vp-stream-ico">${icon('monitor-up', 15)}</span>
      <span class="vp-stream-label">Transmissão</span>
      <button class="vp-chip" id="vp-quality" title="Qualidade da transmissão">${icon('sliders-horizontal', 14)} <span id="vp-quality-label">${esc(voice.screenQuality?.label || '—')}</span></button>
      <button class="vp-chip" id="vp-stream-mute" title="Mutar áudio da transmissão">${icon('volume-2', 14)}</button>
      <input class="vp-stream-vol" id="vp-stream-vol" type="range" min="0" max="150" value="${Math.round(Number(safeGet('dgr_stream_vol') || 0.8) * 100)}" title="Volume das transmissões" aria-label="Volume das transmissões" />
      <span class="vp-stream-val small muted" id="vp-stream-val">${Math.round(Number(safeGet('dgr_stream_vol') || 0.8) * 100)}%</span>
    </div>`;
  $('#vp-leave').onclick = () => leaveVoice();
  $('#vp-screen').onclick = () => (voice.screenStream ? stopScreenShare() : screenShareDialog());
  $('#vp-ns').onclick = () => { setNoiseSuppression(!voice.noiseSuppression); renderVoicePanel(); toast(voice.noiseSuppression ? 'Supressão de ruído ligada.' : 'Supressão de ruído desligada.'); };
  $('#vp-sound').onclick = (e) => soundboardPopover(e.currentTarget.getBoundingClientRect());
  $('#vp-quality').onclick = (e) => qualityPopover(e.currentTarget.getBoundingClientRect());
  const streamVol = $('#vp-stream-vol');
  streamVol.oninput = () => {
    const v = Number(streamVol.value) / 100;
    $('#vp-stream-val').textContent = streamVol.value + '%';
    for (const socketId of audioEngine.streamNodes.keys()) audioEngine.setStreamVolume(socketId, v);
    safeSet('dgr_stream_vol', v);
    document.querySelectorAll('#stage-grid .tc-vol').forEach(r => { r.value = streamVol.value; r.parentElement.querySelector('.tc-val')?.replaceChildren(streamVol.value + '%'); });
    syncStreamMuteButton();
  };
  $('#vp-stream-mute').onclick = () => {
    const next = safeGet('dgr_stream_muted') !== '1';
    safeSet('dgr_stream_muted', next ? '1' : '0');
    for (const socketId of audioEngine.streamNodes.keys()) audioEngine.setStreamMuted(socketId, next);
    syncStreamMuteButton();
    toast(next ? 'Áudio das transmissões mutado.' : 'Áudio das transmissões reativado.');
  };
  syncStreamMuteButton();
  $('#vp-spatial').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu(r.left, r.top - 150, [
      { label: 'Estéreo (padrão)', icon: audioEngine.spatialMode === 'stereo' ? 'check' : 'circle', fn: () => audioEngine.setSpatialMode('stereo') },
      { label: '3D — posição no radar', icon: audioEngine.spatialMode === '3d' ? 'check' : 'circle', fn: () => audioEngine.setSpatialMode('3d') },
      { label: '8D — vozes girando', icon: audioEngine.spatialMode === '8d' ? 'check' : 'circle', fn: () => audioEngine.setSpatialMode('8d') },
      '-', { label: 'Ajustar radar 3D', icon: 'sliders-horizontal', fn: () => openSettings('voice') }
    ]);
  };
}

function soundboardPopover(rect) {
  const owned = S.me.inventory || [];
  const sounds = [{ id: 'sound-free', name: 'Buzina', icon: 'megaphone' }, ...S.shop.items.filter(i => i.category === 'sound' && (!i.hidden || owned.includes(i.id)))];
  const el = openPopover(rect, `<div class="sb-title">Soundboard</div><div class="sb-grid">${sounds.map(s => {
    const has = s.id === 'sound-free' || owned.includes(s.id);
    return `<button class="sb-item ${has ? '' : 'locked'}" data-sound="${esc(s.id)}">${icon(has ? s.icon : 'lock', 18)}<span>${esc(s.name)}</span></button>`;
  }).join('')}</div><button class="link small" data-act="shop">Mais sons na Loja</button>`, { cls: 'sb-pop', side: 'top' });
  el.querySelectorAll('[data-sound]').forEach(b => b.onclick = () => {
    if (b.classList.contains('locked')) { closePop(); openShop(); return; }
    rpc('voice:soundboard', { soundId: b.dataset.sound });
  });
}

// ---------------- transmissão de tela ----------------
const DEFAULT_STREAM_LIMITS = { maxHeight: 1080, maxFps: 30, maxBitrate: 6000000 };
function streamLimits() {
  const lim = S.me?.limits?.stream || DEFAULT_STREAM_LIMITS;
  return {
    maxHeight: Number(lim.maxHeight) || DEFAULT_STREAM_LIMITS.maxHeight,
    maxFps: Number(lim.maxFps) || DEFAULT_STREAM_LIMITS.maxFps,
    maxBitrate: Number(lim.maxBitrate) || DEFAULT_STREAM_LIMITS.maxBitrate
  };
}
function allowedQualities() {
  const lim = streamLimits();
  return QUALITIES.map(q => ({ ...q, locked: q.h > lim.maxHeight || q.fps > lim.maxFps || q.bitrate > lim.maxBitrate }));
}
// Aplica a qualidade escolhida a todos os senders de vídeo da transmissão atual.
// setParameters não renegocia SDP, então pode ser chamado a qualquer momento.
function effectiveBitrate(q) {
  return Math.min(q.bitrate, streamLimits().maxBitrate);
}
function applyScreenQuality(q, { constraints = true } = {}) {
  const track = voice.screenStream?.getVideoTracks()[0];
  if (track && constraints) {
    try {
      track.applyConstraints({ width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
      track.contentHint = q.fps >= 60 ? 'motion' : 'detail';
    } catch {}
  }
  const paramsBySender = new Map();
  for (const p of voice.peers.values()) {
    for (const sender of p.pc.getSenders()) {
      if (sender.track?.kind !== 'video' || sender.track !== track) continue;
      let params = paramsBySender.get(sender);
      if (!params) {
        params = sender.getParameters();
        if (!params.encodings?.length) params.encodings = [{}];
        paramsBySender.set(sender, params);
      }
      params.encodings[0].maxBitrate = effectiveBitrate(q);
      params.encodings[0].maxFramerate = q.fps;
      params.degradationPreference = q.fps >= 60 ? 'maintain-framerate' : 'maintain-resolution';
      sender.setParameters(params).catch(() => {});
    }
  }
  const prev = voice.screenQuality;
  if (prev && prev.id !== q.id) {
    q.adaptiveUpAt = 0;
    q.adaptiveDownAt = 0;
    if (voice.channelId) rpc('voice:update', {
      streaming: true, streamId: voice.screenStream?.id,
      quality: { height: q.h, fps: q.fps, bitrate: effectiveBitrate(q) }
    }, { silent: true }).catch(() => {});
  }
  voice.screenQuality = q;
  renderVideoQualityLabel();
}
function renderVideoQualityLabel() {
  const label = document.querySelector('#vp-quality-label');
  if (label) label.textContent = voice.screenQuality?.label || '—';
  const tile = document.querySelector('#tile-local .tile-quality');
  if (tile) tile.textContent = voice.screenQuality?.label || '';
}
function qualityPopover(rect) {
  const qs = allowedQualities();
  const current = voice.screenQuality?.id || safeGet('dgr_stream_q');
  openMenu(rect.left - 120, rect.top - Math.min(280, qs.length * 38 + 30), qs.map(q => ({
    label: `${q.label}${q.locked ? ' 🔒' : ''}${current === q.id ? ' ✓' : ''}`,
    icon: q.id === current ? 'check' : 'circle',
    fn: () => {
      if (q.locked) return toast('Esse nível exige um plano GR superior.', 'error');
      safeSet('dgr_stream_q', q.id);
      if (voice.screenStream) {
        applyScreenQuality(q);
        toast(`Qualidade ajustada para ${q.label}.`);
      }
      renderVoicePanel();
    }
  })));
}

async function screenShareDialog() {
  if (!voice.channelId) return toast('Entre em uma sala de voz para transmitir.', 'error');
  if (!voice.canStream) return toast('Você não tem permissão para transmitir nesta sala.', 'error');
  const qs = allowedQualities();
  const saved = safeGet('dgr_stream_q');
  const def = qs.filter(q => !q.locked).find(q => q.id === saved) || qs.filter(q => !q.locked).pop();
  const shareAudio = safeGet('dgr_stream_audio') === '1';
  let sources = [];
  if (window.electronAPI?.getScreenSources) {
    try { sources = await window.electronAPI.getScreenSources(); } catch { sources = []; }
  }
  let chosen = sources[0]?.id || null;
  const audioUnsupported = window.electronAPI?.captureAudio === 'unsupported';
  openModal({
    title: 'Transmitir tela', size: 'md',
    body: `${sources.length ? `<div class="src-grid">${sources.map((s, i) => `<button class="src ${i === 0 ? 'sel' : ''}" data-src="${esc(s.id)}"><img src="${esc(s.thumbnail)}" alt="" /><span>${esc(s.name)}</span></button>`).join('')}</div>` : '<p class="muted">Você vai escolher a tela ou janela na próxima etapa.</p>'}
      <div class="row gap wrap">
        <label class="field grow"><span>Qualidade</span><select id="ss-q">${qs.map(q => `<option value="${q.id}" ${q.locked ? 'disabled' : ''} ${q.id === def.id ? 'selected' : ''}>${q.label}${q.locked ? ' — com GR' : ''}</option>`).join('')}</select></label>
      </div>
      <label class="check ${audioUnsupported ? 'disabled' : ''}"><input type="checkbox" id="ss-audio" ${shareAudio && !audioUnsupported ? 'checked' : ''} ${audioUnsupported ? 'disabled' : ''} /> Compartilhar o som do computador</label>
      <p class="note small">${icon('info', 14)} ${audioUnsupported
        ? 'Seu Windows não permite separar o som do Zênite GR do resto do PC (precisa do Windows 10 22H2 ou do Windows 11). Para ninguém ouvir a própria voz de volta, a transmissão vai sem som.'
        : 'O som das vozes da call é tirado da transmissão, então ninguém escuta a própria voz de volta.'}</p>`,
    onMount: (m) => m.el.querySelectorAll('[data-src]').forEach(b => b.onclick = () => {
      chosen = b.dataset.src;
      m.el.querySelectorAll('[data-src]').forEach(x => x.classList.toggle('sel', x === b));
    }),
    actions: [{ label: 'Cancelar' }, {
      label: 'Transmitir', kind: 'primary', fn: (m) => {
        const q = QUALITIES.find(x => x.id === m.el.querySelector('#ss-q').value);
        const audio = m.el.querySelector('#ss-audio').checked;
        safeSet('dgr_stream_q', q.id);
        safeSet('dgr_stream_audio', audio ? '1' : '0');
        startScreenShare({ sourceId: chosen, quality: q, audio });
      }
    }]
  });
}

async function startScreenShare({ sourceId, quality, audio }) {
  let stream;
  try {
    if (window.electronAPI?.selectScreenSource) await window.electronAPI.selectScreenSource({ id: sourceId, audio });
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: quality.w }, height: { ideal: quality.h }, frameRate: { ideal: quality.fps, max: quality.fps } },
      audio: audio ? {
        // remove do som capturado tudo que este app toca (as vozes da call) — evita ouvir a própria voz
        restrictOwnAudio: true,
        suppressLocalAudioPlayback: false,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false
      } : false,
      systemAudio: audio ? 'include' : 'exclude',
      selfBrowserSurface: 'exclude'
    });
  } catch (e) {
    if (e?.name !== 'NotAllowedError') toast('Não foi possível capturar a tela.', 'error');
    return;
  }
  // segurança contra eco: só manda o som do PC se as vozes da call foram de fato removidas.
  // O Chromium marca a captura "sem o próprio app" pelo dispositivo loopbackWithoutChrome
  // (ativado pela restrição restrictOwnAudio); em Electron o handler só aceita "loopback",
  // então conferimos aqui o dispositivo/faixa resultante antes de compartilhar o áudio.
  const at = stream.getAudioTracks()[0];
  if (at) {
    const settings = at.getSettings ? at.getSettings() : {};
    const devId = String(settings.deviceId || '');
    const label = String(at.label || '');
    const clean = /loopback\s*without\s*chrome/i.test(devId) || /without[\s_-]*chrome/i.test(devId)
      || /without[\s_-]*chrome/i.test(label) || settings.restrictOwnAudio === true;
    if (!clean) {
      stream.removeTrack(at);
      at.stop();
      toast('Não deu para separar as vozes da call do som do PC neste computador. A transmissão segue sem som para ninguém ouvir a própria voz de volta.', 'error');
    }
  } else if (audio && !window.electronAPI) {
    toast('O navegador não liberou o som. Na janela de escolha, marque "Compartilhar áudio".', 'error');
  }
  if (!voice.channelId) { stream.getTracks().forEach(t => t.stop()); return; }
  voice.screenStream = stream;
  voice.screenQuality = quality;
  stream.getVideoTracks()[0].contentHint = quality.fps >= 60 ? 'motion' : 'detail';
  stream.getVideoTracks()[0].onended = () => stopScreenShare();
  startAdaptiveQuality();
  // avisa os outros ANTES de mandar as faixas, para eles saberem que o áudio é da transmissão
  await rpc('voice:update', {
    streaming: true, streamId: stream.id,
    quality: { height: quality.h, fps: quality.fps, bitrate: effectiveBitrate(quality) }
  });
  for (const p of voice.peers.values()) addScreenTracks(p.pc);
  renderVideoTile('local', S.me.id, stream, true);
  renderVoicePanel();
}

function addScreenTracks(pc) {
  const stream = voice.screenStream;
  if (!stream) return;
  for (const t of stream.getTracks()) {
    if (pc.getSenders().some(s => s.track === t)) continue;
    pc.addTrack(t, stream);
  }
  if (voice.screenQuality) applyScreenQuality(voice.screenQuality, { constraints: false });
}

// Adapta a transmissão à rede: se houver perda ou fila crescendo, derruba um nível;
// quando estiver estável por um tempo, sobe de volta (nunca acima do plano do usuário).
let adaptiveTimer = null;
async function sampleScreenQuality() {
  if (!voice.screenStream) return;
  const q = voice.screenQuality || QUALITIES[1];
  const track = voice.screenStream.getVideoTracks()[0];
  let loss = 0, rtt = 0, sends = 0;
  for (const p of voice.peers.values()) {
    for (const s of p.pc.getSenders()) {
      if (s.track !== track) continue;
      sends++;
      try {
        const st = await s.getStats();
        st.forEach(r => {
          if (r.type === 'outbound-rtp' && !r.isRemote) {
            const packets = Number(r.packetsSent || 0) + Number(r.packetsDiscarded || 0);
            if (packets > 0) loss += (Number(r.packetsLost || 0) / packets) * 100;
          }
          if (r.type === 'candidate-pair' && r.state === 'succeeded') rtt = Math.max(rtt, Number(r.currentRoundTripTime || 0) * 1000);
        });
      } catch {}
    }
  }
  if (!sends) return;
  loss /= sends;
  const options = allowedQualities().filter(x => !x.locked);
  const idx = options.findIndex(x => x.id === q.id);
  if (idx < 0) return;
  if ((loss > 8 || rtt > 400) && idx > 0 && !q.adaptiveDownAt) {
    q.adaptiveDownAt = Date.now();
    const next = options[idx - 1];
    toast(`Rede instável: transmissão ajustada para ${next.label}.`);
    safeSet('dgr_stream_q', next.id);
    applyScreenQuality(next, { constraints: false });
  } else if (loss < 2 && rtt < 150 && idx < options.length - 1) {
    q.adaptiveUpAt = q.adaptiveUpAt || Date.now();
    if (Date.now() - q.adaptiveUpAt > 20000) {
      const next = options[idx + 1];
      safeSet('dgr_stream_q', next.id);
      applyScreenQuality(next, { constraints: false });
    }
  } else {
    q.adaptiveUpAt = 0;
  }
}
function startAdaptiveQuality() {
  clearInterval(adaptiveTimer);
  adaptiveTimer = setInterval(sampleScreenQuality, 5000);
}
function stopAdaptiveQuality() {
  clearInterval(adaptiveTimer);
  adaptiveTimer = null;
}

function stopScreenShare({ notify = true } = {}) {
  const stream = voice.screenStream;
  if (!stream) return;
  stopAdaptiveQuality();
  voice.screenStream = null;
  const tracks = stream.getTracks();
  tracks.forEach(t => t.stop());
  for (const p of voice.peers.values()) {
    p.pc.getSenders().forEach(s => { if (s.track && tracks.includes(s.track)) { try { p.pc.removeTrack(s); } catch {} } });
  }
  if (notify && voice.channelId) rpc('voice:update', { streaming: false }, { silent: true });
  removeVideoTile('local');
  renderVoicePanel();
}

// ---------------- palco de vídeo ----------------
function renderVideoTile(id, uid, stream, isLocal = false) {
  let tile = $(`#tile-${CSS.escape(id)}`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile';
    tile.id = `tile-${id}`;
    tile.dataset.uid = uid || '';
    tile.dataset.sid = id;
    const vol = Math.round(Number(safeGet('dgr_stream_vol') || 0.8) * 100);
    tile.innerHTML = `<video autoplay playsinline muted></video>
      <div class="tile-top"><span class="live">AO VIVO</span><span class="tile-name">${esc(isLocal ? 'Sua tela' : prof(uid).displayName)}</span>${isLocal ? '<span class="tile-quality"></span>' : ''}</div>
      <div class="tile-controls">
        ${isLocal ? `<span class="tile-note">${icon('eye', 14)} Prévia da sua transmissão (sem som para você)</span>` : `
        <button class="tc-btn" data-tile="mute" title="Mutar a transmissão">${icon('volume-2', 18)}</button>
        <input class="tc-vol" type="range" min="0" max="150" value="${vol}" title="Volume da transmissão" />
        <span class="tc-val">${vol}%</span>
        <span class="tile-note no-audio">${icon('volume-x', 14)} Sem som</span>`}
        <span class="grow"></span>
        <button class="tc-btn" data-tile="pip" title="Janela flutuante">${icon('picture-in-picture-2', 18)}</button>
        <button class="tc-btn" data-tile="full" title="Tela cheia (duplo clique)">${icon('maximize', 18)}</button>
      </div>`;
    $('#stage-grid').appendChild(tile);
    const v = tile.querySelector('video');
    const toggleFull = () => {
      if (document.fullscreenElement === tile) document.exitFullscreen?.();
      else tile.requestFullscreen?.().catch(() => toast('Não foi possível abrir em tela cheia.', 'error'));
    };
    tile.querySelector('[data-tile="full"]').onclick = toggleFull;
    v.ondblclick = toggleFull;
    tile.querySelector('[data-tile="pip"]').onclick = () => v.requestPictureInPicture?.().catch(() => {});
    const range = tile.querySelector('.tc-vol');
    const muteBtn = tile.querySelector('[data-tile="mute"]');
    if (range) {
      range.oninput = () => {
        const val = Number(range.value);
        tile.querySelector('.tc-val').textContent = val + '%';
        audioEngine.setStreamVolume(id, val / 100);
        if (val > 0 && tile.classList.contains('muted')) setTileMuted(tile, false);
        muteBtn.innerHTML = icon(val === 0 ? 'volume-x' : val < 50 ? 'volume-1' : 'volume-2', 18);
      };
      muteBtn.onclick = () => setTileMuted(tile, !tile.classList.contains('muted'));
    }
    // mostra os controles ao mexer o mouse, some depois de um tempo parado
    let hideT = null;
    tile.addEventListener('mousemove', () => { tile.classList.add('show-ui'); clearTimeout(hideT); hideT = setTimeout(() => tile.classList.remove('show-ui'), 2500); });
  }
  tile.querySelector('video').srcObject = stream;
  const globalVol = Math.round(Number(safeGet('dgr_stream_vol') || 0.8) * 100);
  const localRange = tile.querySelector('.tc-vol');
  if (localRange) {
    localRange.value = globalVol;
    tile.querySelector('.tc-val').textContent = globalVol + '%';
    if (safeGet('dgr_stream_muted') === '1') setTileMuted(tile, true);
  }
  if (isLocal) renderVideoQualityLabel();
  if (audioEngine.streamNodes.has(id)) tile.classList.add('has-audio');
  renderStage();
}

function syncStreamMuteButton() {
  const btn = document.querySelector('#vp-stream-mute');
  if (!btn) return;
  const muted = safeGet('dgr_stream_muted') === '1';
  btn.innerHTML = icon(muted ? 'volume-x' : 'volume-2', 14);
  btn.classList.toggle('on', muted);
  btn.title = muted ? 'Reativar áudio das transmissões' : 'Mutar áudio das transmissões';
}
function setTileMuted(tile, muted) {
  tile.classList.toggle('muted', muted);
  audioEngine.setStreamMuted(tile.dataset.sid, muted);
  const btn = tile.querySelector('[data-tile="mute"]');
  if (btn) { btn.innerHTML = icon(muted ? 'volume-x' : 'volume-2', 18); btn.title = muted ? 'Desmutar a transmissão' : 'Mutar a transmissão'; }
}

function markTileAudio(socketId) {
  const tile = $(`#tile-${CSS.escape(socketId)}`);
  if (tile) tile.classList.add('has-audio');
}

document.addEventListener('fullscreenchange', () => {
  $$('.tile [data-tile="full"]').forEach(b => {
    const isFull = document.fullscreenElement === b.closest('.tile');
    b.innerHTML = icon(isFull ? 'minimize' : 'maximize', 18);
    b.title = isFull ? 'Sair da tela cheia (Esc)' : 'Tela cheia (duplo clique)';
  });
});

function removeVideoTile(id) {
  $(`#tile-${CSS.escape(id)}`)?.remove();
  renderStage();
}

function renderStage() {
  const grid = $('#stage-grid');
  if (!voice.channelId) grid.innerHTML = '';
  const has = grid.children.length > 0;
  const show = has && !!S.activeChannelId && S.view !== 'shop' && S.view !== 'gr';
  $('#stage').classList.toggle('hidden', !show);
  grid.dataset.count = grid.children.length;
}
