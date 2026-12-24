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
  joining: false,
  screenQuality: null,     // o que a pessoa escolheu; a rede só reduz por espectador (peer.drop)
  screenMode: ['sharp', 'smooth'].includes(safeGet('dgr_stream_mode')) ? safeGet('dgr_stream_mode') : 'auto'
};
const FALLBACK_ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
// O servidor manda a lista (STUN + TURN com credencial temporal) no login.
function rtcConfig() {
  return { iceServers: (S.iceServers && S.iceServers.length) ? S.iceServers : FALLBACK_ICE };
}
async function refreshIceServers() {
  if (!S.token) return;
  try {
    const r = await fetch(`${S.serverUrl}/api/voice`, { headers: { Authorization: `Bearer ${S.token}` }, cache: 'no-store' });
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

function micErrorText(e) {
  const n = e?.name;
  if (!navigator.mediaDevices) return 'O microfone só funciona em endereço seguro (https) ou no aplicativo.';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'O acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade › Microfone, ou no cadeado do navegador.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Nenhum microfone encontrado.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'Outro programa está usando o microfone, ou ele foi desconectado.';
  return 'Não foi possível abrir o microfone.';
}
function watchMic(stream) {
  const t = stream.getAudioTracks()[0];
  // fone desconectado no meio da chamada: tenta o microfone padrão
  if (t) t.onended = () => { if (voice.localStream === stream) { toast('O microfone foi desconectado. Tentando o padrão do sistema.', 'error'); switchMic(''); } };
}

async function joinVoice(channelId) {
  if (voice.channelId === channelId || voice.joining) return;
  voice.joining = true;
  try {
    audioEngine.ensureContext();
    if (!voice.localStream) {
      try { voice.localStream = await navigator.mediaDevices.getUserMedia(micConstraints()); watchMic(voice.localStream); }
      catch (e) { toast(`${micErrorText(e)} Você entra só para ouvir.`, 'error'); }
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
      getPeer(p.socketId, p.uid, true);
    }
    audioEngine.playTone('join');
    renderVoicePanel();
    renderSidebar();
    renderRail();
  } finally { voice.joining = false; }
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

// Só quem acabou de entrar abre a negociação (starts). Se os dois lados abrissem juntos, o navegador
// desfazia uma das ofertas e às vezes a conexão nunca saía do lugar: ninguém ouvia ninguém.
function getPeer(socketId, uid, starts = false) {
  if (voice.peers.has(socketId)) return voice.peers.get(socketId);
  const pc = new RTCPeerConnection(rtcConfig());
  const peer = { pc, uid: uid || uidOfSocket(socketId), polite: S.socket.id > socketId, makingOffer: false, ignoreOffer: false, ready: false, drop: 0, bad: 0, good: 0 };
  voice.peers.set(socketId, peer);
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
  if (starts) {
    sendMyTracks(peer);
    // sem microfone ainda é preciso pedir o áudio dos outros
    if (!pc.getSenders().length) pc.addTransceiver('audio', { direction: 'recvonly' });
  }
  return peer;
}
function sendMyTracks(peer) {
  if (peer.ready) return;
  peer.ready = true;
  const sent = new Set(peer.pc.getSenders().map(s => s.track));
  if (voice.localStream) for (const t of voice.localStream.getTracks()) if (!sent.has(t)) peer.pc.addTrack(t, voice.localStream);
  if (voice.screenStream && !voice.screenStream.getTracks().some(t => sent.has(t))) addScreenTracks(peer.pc);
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
        sendMyTracks(peer);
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
    queueRender(renderVoiceLists);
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
    nt.enabled = !!audioEngine.localEnabled; // quem está mutado continua mutado durante a troca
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
    watchMic(ns);
    applyMicEnabled();
    audioEngine.attachLocal(ns, S.me.id);
    renderVoicePanel();
  } catch (e) {
    if (ns) ns.getTracks().forEach(t => t.stop());
    toast(`Não foi possível trocar o microfone. ${micErrorText(e)}`, 'error');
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
    if (document.hidden || !voice.channelId || !voice.peers.size) return;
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
  return QUALITIES.map(q => ({ ...q, locked: q.h > lim.maxHeight || q.fps > lim.maxFps }));
}
// Aplica a qualidade escolhida a todos os senders de vídeo da transmissão atual.
// setParameters não renegocia SDP, então pode ser chamado a qualquer momento.
function effectiveBitrate(q) {
  return Math.min(q.bitrate, streamLimits().maxBitrate);
}
// O que mandar para uma pessoa: a qualidade escolhida, menos os degraus que a rede dela não aguenta.
function qualityForPeer(peer) {
  const options = allowedQualities().filter(x => !x.locked);
  const i = options.findIndex(x => x.id === voice.screenQuality?.id);
  return i < 0 ? voice.screenQuality : options[Math.max(0, i - peer.drop)];
}
const preferSmooth = (q) => (voice.screenMode === 'auto' ? q.fps >= 60 : voice.screenMode === 'smooth');
function tuneScreenSenders() {
  const track = voice.screenStream?.getVideoTracks()[0];
  if (!track || !voice.screenQuality) return;
  const captured = track.getSettings?.().height || voice.screenQuality.h;
  for (const p of voice.peers.values()) {
    const q = qualityForPeer(p);
    for (const sender of p.pc.getSenders()) {
      if (sender.track !== track) continue;
      const params = sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];
      Object.assign(params.encodings[0], {
        maxBitrate: effectiveBitrate(q), maxFramerate: q.fps,
        scaleResolutionDownBy: Math.max(1, captured / q.h)
      });
      params.degradationPreference = preferSmooth(q) ? 'maintain-framerate' : 'maintain-resolution';
      sender.setParameters(params).catch(() => {});
    }
  }
}
// Troca qualidade ou prioridade no meio da transmissão, sem parar e sem abrir o seletor de novo.
async function applyScreenQuality(q) {
  const stream = voice.screenStream, track = stream?.getVideoTracks()[0];
  const previous = voice.screenQuality;
  voice.screenQuality = q;
  renderVideoQualityLabel();
  if (!track) return true;
  if (previous && previous.id !== q.id) {
    const res = await rpc('voice:update', {
      streaming: true, streamId: stream.id,
      quality: { height: q.h, fps: q.fps, bitrate: effectiveBitrate(q) }
    });
    if (!res.ok) { voice.screenQuality = previous; renderVideoQualityLabel(); return false; }
    for (const p of voice.peers.values()) p.drop = p.bad = p.good = 0;
  }
  if (voice.screenStream !== stream) return false; // parou de transmitir enquanto esperava
  track.contentHint = preferSmooth(q) ? 'motion' : 'detail';
  await track.applyConstraints({ width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } }).catch(() => {});
  tuneScreenSenders();
  return true;
}
function setScreenMode(mode) {
  voice.screenMode = mode;
  safeSet('dgr_stream_mode', mode);
  if (voice.screenStream && voice.screenQuality) applyScreenQuality(voice.screenQuality);
}
function renderVideoQualityLabel() {
  const label = document.querySelector('#vp-quality-label');
  if (label) label.textContent = voice.screenQuality?.label || '—';
  const tile = document.querySelector('#tile-local .tile-quality');
  if (tile) tile.textContent = voice.screenQuality?.label || '';
}
const STREAM_MODES = [
  ['auto', 'Automático', 'Fluidez em 60 fps, nitidez em 30'],
  ['sharp', 'Nitidez', 'Texto, código e planilhas'],
  ['smooth', 'Fluidez', 'Jogos e vídeos']
];
function qualityPopover(rect) {
  const qs = allowedQualities();
  const current = voice.screenQuality?.id || safeGet('dgr_stream_q');
  const items = qs.map(q => ({
    label: `${q.label}${q.locked ? ' (plano maior)' : ''}`,
    icon: q.locked ? 'lock' : q.id === current ? 'check' : 'circle',
    fn: async () => {
      if (q.locked) return toast('Esse nível exige um plano GR maior.', 'error');
      if (voice.screenStream && !(await applyScreenQuality(q))) return;
      safeSet('dgr_stream_q', q.id);
      if (voice.screenStream) toast(`Qualidade ajustada para ${q.label}.`);
      renderVoicePanel();
    }
  }));
  items.push('-', ...STREAM_MODES.map(([id, label]) => ({
    label: id === 'auto' ? 'Prioridade automática' : `Priorizar ${label.toLowerCase()}`,
    icon: voice.screenMode === id ? 'check' : 'circle', fn: () => setScreenMode(id)
  })));
  openMenu(rect.left - 120, rect.top - Math.min(420, items.length * 38 + 30), items);
}

async function screenShareDialog() {
  if (!voice.channelId) return toast('Entre em uma sala de voz para transmitir.', 'error');
  if (!voice.canStream) return toast('Você não tem permissão para transmitir nesta sala.', 'error');
  const qs = allowedQualities();
  const saved = safeGet('dgr_stream_q');
  const def = qs.filter(q => !q.locked).find(q => q.id === saved) || qs.filter(q => !q.locked).pop();
  const shareAudio = safeGet('dgr_stream_audio') === '1';
  // Só apps antigos (3.x) têm lista própria de telas. No NiteGR e no navegador o seletor é o do sistema.
  let sources = [];
  if (appShell?.getScreenSources) {
    try { sources = await appShell.getScreenSources(); } catch { sources = []; }
  }
  let chosen = sources[0]?.id || null;
  const audioUnsupported = appShell?.captureAudio === 'unsupported';
  openModal({
    title: 'Transmitir tela', size: 'md',
    body: `${sources.length ? `<div class="src-grid">${sources.map((s, i) => `<button class="src ${i === 0 ? 'sel' : ''}" data-src="${esc(s.id)}"><img src="${esc(s.thumbnail)}" alt="" /><span>${esc(s.name)}</span></button>`).join('')}</div>` : '<p class="muted">Você vai escolher a tela ou janela na próxima etapa.</p>'}
      <div class="row gap wrap">
        <label class="field grow"><span>Qualidade</span><select id="ss-q">${qs.map(q => `<option value="${q.id}" ${q.locked ? 'disabled' : ''} ${q.id === def.id ? 'selected' : ''}>${q.label}${q.locked ? ' — com GR' : ''}</option>`).join('')}</select></label>
        <label class="field grow"><span>Priorizar</span><select id="ss-mode">${STREAM_MODES.map(([id, l, d]) => `<option value="${id}" ${id === voice.screenMode ? 'selected' : ''}>${l} · ${d}</option>`).join('')}</select></label>
      </div>
      <label class="check ${audioUnsupported ? 'disabled' : ''}"><input type="checkbox" id="ss-audio" ${shareAudio && !audioUnsupported ? 'checked' : ''} ${audioUnsupported ? 'disabled' : ''} /> Compartilhar o som do computador</label>
      <p class="note small">${icon('info', 14)} ${audioUnsupported
        ? 'Seu Windows não permite separar o som do NiteGR do resto do PC (precisa do Windows 10 22H2 ou do Windows 11). Para ninguém ouvir a própria voz de volta, a transmissão vai sem som.'
        : 'O som das vozes da chamada é tirado da transmissão, então ninguém escuta a própria voz de volta.'}</p>`,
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
        voice.screenMode = m.el.querySelector('#ss-mode').value;
        safeSet('dgr_stream_mode', voice.screenMode);
        startScreenShare({ sourceId: chosen, quality: q, audio });
      }
    }]
  });
}

// O navegador usa o mesmo erro para "cancelei" e "bloqueado"; a mensagem e o tempo distinguem.
function screenErrorText(e, elapsed) {
  const n = e?.name, msg = String(e?.message || '');
  if (n === 'NotAllowedError' || n === 'SecurityError') {
    if (/system/i.test(msg)) return 'O sistema bloqueou a captura de tela para este app. Libere nas configurações de privacidade e tente de novo.';
    if (/policy/i.test(msg) || elapsed < 250) return 'A captura de tela está bloqueada para este endereço. Libere a permissão do site e tente de novo.';
    return ''; // fechou o seletor sem escolher
  }
  if (n === 'AbortError') return '';
  if (n === 'NotReadableError') return 'Não deu para capturar essa janela. Ela pode ter sido fechada, estar protegida ou em tela cheia exclusiva. Tente a tela inteira.';
  if (n === 'NotFoundError') return 'Nenhuma tela ou janela disponível para transmitir.';
  if (n === 'InvalidStateError') return 'Clique em Transmitir de novo para abrir a escolha de tela.';
  return 'Não foi possível capturar a tela.';
}

async function startScreenShare({ sourceId, quality, audio }) {
  if (!navigator.mediaDevices?.getDisplayMedia) return toast('Este aparelho não permite transmitir a tela.', 'error');
  const room = voice.channelId;
  let stream;
  const asked = Date.now();
  try {
    if (appShell?.selectScreenSource) await appShell.selectScreenSource({ id: sourceId, audio });
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: quality.w }, height: { ideal: quality.h }, frameRate: { ideal: quality.fps, max: quality.fps } },
      audio: audio ? {
        // remove do som capturado tudo que este app toca (as vozes da chamada)
        restrictOwnAudio: true,
        suppressLocalAudioPlayback: false,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false
      } : false,
      systemAudio: audio ? 'include' : 'exclude',
      windowAudio: audio ? 'window' : 'exclude',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include'
    });
  } catch (e) {
    const text = screenErrorText(e, Date.now() - asked);
    if (text) toast(text, 'error'); else toast('Transmissão cancelada.');
    return;
  }
  const video = stream.getVideoTracks()[0];
  const drop = () => stream.getTracks().forEach(t => t.stop());
  // saiu ou trocou de sala enquanto escolhia
  if (!video || !voice.channelId || voice.channelId !== room) return drop();
  // Contra eco: o som só vai se as vozes da chamada ficaram mesmo de fora. Uma aba do navegador
  // nunca contém o som deste app; tela e janela precisam da confirmação do próprio navegador.
  const at = stream.getAudioTracks()[0];
  if (at) {
    const settings = at.getSettings?.() || {};
    const surface = video.getSettings?.().displaySurface;
    const clean = settings.restrictOwnAudio === true || surface === 'browser'
      || /without[\s_-]*chrome/i.test(`${settings.deviceId || ''} ${at.label || ''}`);
    if (!clean) {
      stream.removeTrack(at);
      at.stop();
      toast('Não deu para separar as vozes da chamada do som do PC neste computador. A transmissão segue sem som, para ninguém ouvir a própria voz de volta.', 'error');
    } else if (surface !== 'browser' && await audioEngine.hearsItself(at)) {
      stream.removeTrack(at);
      at.stop();
      toast('A transmissão segue sem som: outro programa de áudio (como o FxSound) está repetindo as vozes da chamada. Feche esse programa, ou escolha seus fones em Configurações > Voz e vídeo > Saída de áudio, e transmita de novo.', 'error');
    }
  } else if (audio) {
    toast('A transmissão começou sem som. Para enviar, marque a opção de compartilhar áudio na janela de escolha.', 'error');
  }
  if (video.readyState !== 'live' || voice.channelId !== room) return drop(); // parou ou saiu durante a checagem
  stopScreenShare({ notify: false }); // uma transmissão por vez
  voice.screenStream = stream;
  voice.screenQuality = quality;
  for (const p of voice.peers.values()) p.drop = p.bad = p.good = 0;
  video.contentHint = preferSmooth(quality) ? 'motion' : 'detail';
  // "Parar de compartilhar" na barra do sistema, ou a janela transmitida foi fechada
  video.onended = () => { if (voice.screenStream === stream) { stopScreenShare(); toast('Transmissão encerrada.'); } };
  // avisa os outros ANTES de mandar as faixas, para eles saberem que o áudio é da transmissão
  const res = await rpc('voice:update', {
    streaming: true, streamId: stream.id,
    quality: { height: quality.h, fps: quality.fps, bitrate: effectiveBitrate(quality) }
  });
  if (voice.screenStream !== stream) return;
  if (!res.ok) return stopScreenShare({ notify: res.error === 'timeout' }); // o servidor recusou: não envia nada
  startAdaptiveQuality();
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
  tuneScreenSenders();
}

// Adapta a transmissão à rede de cada pessoa: com perda ou atraso alto, ela recebe um degrau a menos;
// depois de uns 20 s estável, sobe de volta. A escolha de quem transmite nunca é alterada.
let adaptiveTimer = null;
async function sampleScreenQuality() {
  const track = voice.screenStream?.getVideoTracks()[0];
  if (!track) return;
  const steps = allowedQualities().filter(x => !x.locked).findIndex(x => x.id === voice.screenQuality?.id);
  let changed = false;
  for (const p of voice.peers.values()) {
    const sender = p.pc.getSenders().find(s => s.track === track);
    if (!sender) continue;
    let loss = 0, rtt = 0, seen = false;
    try {
      (await sender.getStats()).forEach(r => {
        if (r.type !== 'remote-inbound-rtp') return;
        seen = true;
        loss = Math.max(loss, Number(r.fractionLost) || 0);
        rtt = Math.max(rtt, Number(r.roundTripTime) || 0);
      });
    } catch {}
    if (!seen) continue;
    if (loss > 0.08 || rtt > 0.6) { p.bad++; p.good = 0; }
    else if (loss < 0.02 && rtt < 0.3) { p.good++; p.bad = 0; }
    else p.bad = p.good = 0;
    if (p.bad >= 2 && p.drop < steps) { p.drop++; p.bad = 0; changed = true; }
    if (p.good >= 4 && p.drop > 0) { p.drop--; p.good = 0; changed = true; }
  }
  if (changed) tuneScreenSenders();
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
  voice.screenQuality = null;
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
  const tile = $(`#tile-${CSS.escape(id)}`);
  if (tile) { tile.querySelector('video').srcObject = null; tile.remove(); }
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
