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
  known: new Set(),        // socketIds que o servidor disse que estão na sala
  entrando: null,          // sala em que estamos entrando agora
  voltando: null,          // {id, timer} enquanto a conexão não volta
  telaIphone: false,       // o app do iPhone está transmitindo a tela (tela-iphone.js)
  tela: null,              // transmissão guardada durante uma queda
  desde: 0,                // quando a chamada começou, para o relógio
  ping: null,
  iceEm: 0,
  noiseSuppression: safeGet('dgr_ns') !== '0',
  ptt: safeGet('dgr_ptt') === '1',
  pttHeld: false,
  keys: safeJson('dgr_keys', { ptt: 'KeyV', mute: 'KeyM', deafen: 'KeyD' }), // Ctrl+N o navegador não entrega
  canStream: false,
  joining: false,
  desistiu: false,         // desligou enquanto a chamada ainda estava voltando
  voltarDeNovo: false,     // a conexão caiu e voltou no meio de uma volta
  avisouMudo: false,       // já avisei nesta vez que o microfone está mudo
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
    if (j.iceServers && j.iceServers.length) { S.iceServers = j.iceServers; voice.iceEm = Date.now(); }
  } catch {}
}

const QUALITIES = [
  { id: '720p30', h: 720, w: 1280, fps: 30, label: '720p · 30 fps', bitrate: 3500000 },
  { id: '1080p30', h: 1080, w: 1920, fps: 30, label: '1080p · 30 fps', bitrate: 6000000 },
  { id: '1080p60', h: 1080, w: 1920, fps: 60, label: '1080p · 60 fps', bitrate: 12000000 },
  { id: '1440p60', h: 1440, w: 2560, fps: 60, label: '1440p · 60 fps', bitrate: 20000000 },
  { id: '2160p60', h: 2160, w: 3840, fps: 60, label: '4K · 60 fps', bitrate: 30000000 },
  { id: '2160p120', h: 2160, w: 3840, fps: 120, label: '4K · 120 fps · ultra bitrate', bitrate: 75000000, ultra: true }
];

// Estúdio: o som entra como é, em estéreo, sem os filtros que cortam música e instrumento.
const somDeEstudio = () => safeGet('dgr_mic_modo') === 'estudio';
function micConstraints() {
  const id = safeGet('dgr_mic'), estudio = somDeEstudio();
  return { audio: { deviceId: id ? { ideal: id } : undefined, sampleRate: { ideal: 48000 }, channelCount: { ideal: estudio ? 2 : 1 },
    echoCancellation: !estudio, noiseSuppression: !estudio && voice.noiseSuppression, autoGainControl: !estudio } };
}
async function mudarModoDoMicrofone(modo) {
  safeSet('dgr_mic_modo', modo);
  fecharAntes = true;
  await switchMic(safeGet('dgr_mic'));
  ajustarSom();
}

// ---------- qualidade do som e da imagem no caminho até as outras pessoas ----------
// O navegador combina voz em mono e com pouca informação se ninguém pedir mais. Estes pedidos vão
// no texto da conexão: estéreo, recuperação de pedaços perdidos e espaço para um som cheio.
function linhasBoas(sdp, inicio = 0) {
  return sdp.split(/(?=^m=)/m).map(parte => {
    const fim = parte.includes('\r\n') ? '\r\n' : '\n';
    if (/^m=audio/.test(parte)) {
      const pt = parte.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
      if (!pt) return parte;
      const quero = { stereo: 1, 'sprop-stereo': 1, useinbandfec: 1, maxaveragebitrate: 256000 };
      const re = new RegExp(`^a=fmtp:${pt} (.*?)\\r?$`, 'm'), linha = parte.match(re);
      const tem = Object.fromEntries((linha?.[1] || '').split(';').filter(Boolean).map(x => x.trim().split('=')));
      const nova = `a=fmtp:${pt} ${Object.entries({ ...tem, ...quero }).map(([k, v]) => `${k}=${v}`).join(';')}`;
      return linha ? parte.replace(re, () => nova + (fim === '\r\n' ? '\r' : '')) : parte.replace(new RegExp(`^(a=rtpmap:${pt} .*)$`, 'm'), (l) => `${l.replace(/\r$/, '')}${fim}${nova}${fim === '\r\n' ? '\r' : ''}`);
    }
    // a imagem já começa boa, em vez de passar segundos borrada enquanto a conexão se mede
    if (inicio && /^m=video/.test(parte)) {
      for (const [, pt] of parte.matchAll(/^a=rtpmap:(\d+) (?:AV1|VP9|VP8|H264)\/90000/gim)) {
        const re = new RegExp(`^(a=fmtp:${pt} .*?)(\\r?)$`, 'm');
        parte = re.test(parte) ? parte.replace(re, (_, l, r) => `${l};x-google-start-bitrate=${inicio}${r}`)
          : parte.replace(new RegExp(`^(a=rtpmap:${pt} .*?)(\\r?)$`, 'm'), (_, l, r) => `${l}${fim}a=fmtp:${pt} x-google-start-bitrate=${inicio}${r}`);
      }
    }
    return parte;
  }).join('');
}
const partidaDaTela = () => (voice.screenStream && voice.screenQuality ? Math.round(Math.min(5000, Math.max(1500, effectiveBitrate(voice.screenQuality) / 3000))) : 0);
const ouvirBem = (d) => ({ type: d.type, sdp: linhasBoas(d.sdp, partidaDaTela()) });
// cria a minha parte da conexão já com os pedidos; se o navegador não aceitar, vai do jeito comum
async function descreverMinhaParte(pc, tipo) {
  // se chegou uma oferta nesse meio-tempo, a minha sai depois: o navegador chama de novo quando a conversa sossega
  const vez = () => pc.signalingState === (tipo === 'offer' ? 'stable' : 'have-remote-offer');
  try {
    const d = tipo === 'offer' ? await pc.createOffer() : await pc.createAnswer();
    if (!vez()) return false;
    await pc.setLocalDescription({ type: d.type, sdp: linhasBoas(d.sdp) });
  } catch {
    // sem dizer o tipo o navegador escolhe pelo momento: fora da vez, sairia uma oferta no lugar da resposta
    if (!vez()) return false;
    await pc.setLocalDescription();
  }
  return pc.localDescription?.type === tipo;
}
// Cada pessoa recebe direto de quem fala: com a sala cheia a voz usa um pouco menos para caber na internet.
function ajustarSom() {
  const n = voice.peers.size, faixasDaTela = voice.screenStream?.getAudioTracks() || [];
  const cheio = !!window.niteMusica?.naChamada || somDeEstudio();
  const voz = n <= 4 ? 96000 : n <= 9 ? 64000 : 40000, musica = n <= 4 ? 192000 : n <= 9 ? 128000 : 72000;
  for (const p of voice.peers.values()) for (const s of p.pc.getSenders()) {
    if (s.track?.kind !== 'audio') continue;
    const params = s.getParameters();
    if (!params.encodings?.length) continue;
    const alvo = faixasDaTela.includes(s.track) || cheio ? musica : voz;
    if (params.encodings[0].maxBitrate === alvo) continue;
    Object.assign(params.encodings[0], { maxBitrate: alvo, priority: 'high', networkPriority: 'high' });
    s.setParameters(params).catch(() => {});
  }
}
// Formatos de vídeo em ordem de preferência. Placa de vídeo que codifica sozinha vence sempre;
// sem ela, VP9 dá letra mais nítida em tela parada e H.264 pesa menos em jogo.
const NOMES_DE_CODEC = { av1: 'AV1', vp9: 'VP9', h264: 'H.264', vp8: 'VP8' };
async function ordenarCodecs(q) {
  const todos = window.RTCRtpReceiver?.getCapabilities?.('video')?.codecs || [];
  const nome = (c) => c.mimeType.split('/')[1].toLowerCase();
  const pesado = q.w * q.h * q.fps > 1920 * 1080 * 31;
  const base = pesado ? { h264: 4, vp8: 3, vp9: 2, av1: 1 } : { vp9: 4, h264: 3, vp8: 2, av1: 1 };
  const nota = { ...base };
  await Promise.all(Object.keys(base).map(async (n) => {
    const c = todos.find(x => nome(x) === n);
    if (!c) return;
    try {
      const r = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: c.mimeType + (n === 'h264' && c.sdpFmtpLine ? `;${c.sdpFmtpLine}` : ''), width: q.w, height: q.h, framerate: q.fps, bitrate: effectiveBitrate(q) } });
      if (r.supported && r.powerEfficient) nota[n] += { av1: 14, vp9: 11, h264: 11, vp8: 10 }[n];
    } catch {}
  }));
  const quer = safeGet('dgr_stream_codec');
  if (nota[quer]) nota[quer] += 100;
  return todos.map((c, i) => [c, (nota[nome(c)] || 0) * 1000 - i]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
}

function applyMicEnabled() {
  const enabled = !voice.muted && !voice.deafened && (!voice.ptt || voice.pttHeld);
  voice.localStream?.getAudioTracks().forEach(t => { t.enabled = enabled; });
  audioEngine.localEnabled = enabled;
}

function micErrorText(e) {
  const n = e?.name;
  if (!navigator.mediaDevices) return 'O microfone só funciona em endereço seguro (https) ou no aplicativo.';
  if ((n === 'NotAllowedError' || n === 'SecurityError') && ehIphone()) return 'O acesso ao microfone está bloqueado. Libere em Ajustes › NiteGR › Microfone.';
  if ((n === 'NotAllowedError' || n === 'SecurityError') && /Android/.test(navigator.userAgent)) return window.Capacitor
    ? 'O acesso ao microfone está bloqueado. Libere em Configurações do Android › Apps › NiteGR › Permissões › Microfone.'
    : 'O acesso ao microfone está bloqueado. Libere nas permissões do site, no ícone ao lado do endereço.';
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

// No iPhone o sistema precisa saber que é uma chamada (som alto, tela apagada, botão de silencioso).
function tipoDeSom(tipo) {
  try { if (navigator.audioSession) navigator.audioSession.type = tipo; } catch {}
}
// Abrir e trocar o microfone demora. Cada troca ou fechamento muda a vez: o que chega atrasado é fechado
// na hora, para nunca sobrar um microfone aberto sem dono.
let vezDoMic = 0, filaDoMic = Promise.resolve(), trocandoMic = false, abrindoMic = null;
let fecharAntes = false; // o navegador repete os filtros antigos enquanto o mesmo microfone estiver aberto
const pararFluxo = (fluxo) => fluxo?.getTracks().forEach(t => t.stop());
async function abrirMicrofone() {
  if (voice.localStream) return true;
  if (abrindoMic) return abrindoMic;
  const p = abrindoMic = pedirMicrofone();
  try { return await p; } finally { if (abrindoMic === p) abrindoMic = null; }
}
async function pedirMicrofone() {
  const vez = vezDoMic;
  tipoDeSom('play-and-record');
  try {
    const fluxo = await navigator.mediaDevices.getUserMedia(micConstraints());
    if (vez !== vezDoMic) { pararFluxo(fluxo); return false; }
    voice.localStream = fluxo;
    watchMic(fluxo);
    applyMicEnabled();
    return true;
  } catch (e) {
    if (vez !== vezDoMic) return false;
    tipoDeSom('playback');
    toast(`${micErrorText(e)} Você entra só para ouvir.`, 'error');
    return false;
  }
}
// quem entrou sem microfone aparece mudo para os outros, que é a verdade
const semVoz = () => voice.muted || !voice.localStream;

async function joinVoice(channelId, { volta = false } = {}) {
  if (voice.channelId === channelId || voice.joining) return false;
  voice.joining = true;
  voice.desistiu = false;
  // a conexão pode cair de novo no meio da volta: aí a chamada continua guardada para a próxima
  const sock = S.socket;
  let caiu = false, aoCair = null, queda = null;
  if (volta) {
    queda = new Promise(r => { aoCair = () => { caiu = true; r({ ok: false, error: 'caiu' }); }; });
    sock.once('disconnect', aoCair);
  }
  const morta = voice.voltando?.id;
  cancelarVolta();
  try {
    // entrou por conta própria: a câmera e a tela de antes da queda não voltam sozinhas
    if (!volta) {
      soltarTela();
      if (morta && morta !== channelId && chamada.atual?.canal === morta) fimDaChamada();
    }
    audioEngine.ensureContext();
    await abrirMicrofone();
    if (voice.channelId) leaveVoice({ silent: true });
    // a credencial do TURN vence: depois de um tempo parado, pega outra antes de conectar
    if (Date.now() - voice.iceEm > 15 * 60000) await Promise.race([refreshIceServers(), new Promise(r => setTimeout(r, 2500))]);
    voice.known.clear();
    voice.entrando = channelId;
    const pedir = () => rpc('voice:join', { channelId, muted: semVoz(), deafened: voice.deafened }, { silent: volta });
    const res = caiu ? { ok: false, error: 'caiu' } : voice.desistiu ? { ok: false } : volta ? await Promise.race([pedir(), queda]) : await pedir();
    // desligou a ligação particular pela tela dela enquanto voltava
    if (volta && !voice.desistiu && salaPrivada(channelId) && !chamada.atual) { voice.desistiu = true; voice.lastChannelId = null; desistirDeVoltar(); }
    if (voice.desistiu) {
      if (res.ok || res.error === 'timeout') rpc('voice:leave', {}, { silent: true });
      limparVoz();
      stopLocalMic();
      return false;
    }
    if (caiu) {
      limparVoz();
      voice.voltando = { id: channelId, timer: setTimeout(desistirDeVoltar, ESPERA_VOLTA) };
      renderVoicePanel();
      return false;
    }
    if (!res.ok) {
      if (res.error === 'timeout') rpc('voice:leave', {}, { silent: true }); // o servidor pode ter aceitado depois
      stopLocalMic();
      renderVoicePanel();
      return false;
    }
    voice.channelId = res.channelId;
    voice.lastChannelId = res.channelId;
    voice.serverId = res.serverId;
    voice.canStream = res.canStream;
    voice.telaIphone = !!res.telaIphone;
    if (!volta || !voice.desde) voice.desde = Date.now() - (res.segundos || 0) * 1000;
    applyMicEnabled();
    if (voice.localStream) audioEngine.attachLocal(voice.localStream, S.me.id);
    for (const p of res.peers) {
      voice.known.add(p.socketId);
      if (p.streaming && p.streamId) voice.streamMeta.set(p.socketId, p.streamId);
      if (p.camera) camera.ids.set(p.socketId, p.cameraId);
      getPeer(p.socketId, p.uid, true);
    }
    audioEngine.playTone('join');
    controlesDoSistema(true);
    renderVoicePanel();
    renderSidebar();
    renderRail();
    return true;
  } finally {
    if (aoCair) sock.off('disconnect', aoCair);
    voice.joining = false;
    voice.entrando = null;
  }
}

// Entrou só para ouvir e agora quer falar: abre o microfone sem sair da chamada.
async function ligarMicrofone() {
  if (voice.localStream || !voice.channelId) return;
  const sala = voice.channelId;
  if (!(await abrirMicrofone())) return;
  if (voice.channelId !== sala) return stopLocalMic();
  audioEngine.attachLocal(voice.localStream, S.me.id);
  window.niteMusica?.microfoneMudou();
  await trocarMinhaVoz([]);
  rpc('voice:update', { muted: semVoz() }, { silent: true });
  renderVoicePanel();
}

// botões de chamada do sistema (fone de ouvido, tela de bloqueio), onde existirem
function controlesDoSistema(ligado) {
  const m = navigator.mediaSession;
  if (!m) return;
  const por = (acao, fn) => { try { m.setActionHandler(acao, ligado ? fn : null); } catch {} };
  por('hangup', () => leaveVoice());
  por('togglemicrophone', () => toggleMute());
  try {
    m.metadata = ligado && window.MediaMetadata ? new MediaMetadata({ title: nomeDaSala(), artist: 'NiteGR', artwork: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] }) : null;
    m.playbackState = ligado ? 'playing' : 'none';
  } catch {}
}

function stopLocalMic() {
  vezDoMic++;
  abrindoMic = null; // quem ligar de novo não herda o pedido cancelado
  pararFluxo(voice.localStream);
  voice.localStream = null;
  audioEngine.detachLocal();
  window.niteMusica?.microfoneMudou();
  tipoDeSom('auto');
}

// limpa tudo que é deste aparelho; quem chama decide o que avisar ao servidor
function limparVoz() {
  for (const id of Array.from(voice.peers.keys())) closePeer(id);
  fecharTelas();
  audioEngine.pararSom();
  voice.telaIphone = false;
  voice.channelId = null;
  voice.serverId = null;
  voice.ping = null;
  voice.streamMeta.clear();
  camera.ids.clear();
  voice.known.clear();
}
function desenharVoz() {
  renderVoicePanel();
  renderSidebar();
  renderRail();
  renderStage();
}

function leaveVoice({ silent = false } = {}) {
  if (voice.voltando) { voice.lastChannelId = null; desistirDeVoltar(); return; }
  if (!voice.channelId) {
    if (voice.joining) { voice.desistiu = true; voice.lastChannelId = null; desistirDeVoltar(); }
    return;
  }
  stopScreenShare({ notify: false });
  desligarCamera({ avisar: false });
  rpc('voice:leave', {}, { silent: true });
  limparVoz();
  voice.lastChannelId = null;
  voice.desde = 0;
  if (!silent) { stopLocalMic(); audioEngine.playTone('leave'); controlesDoSistema(false); }
  desenharVoz();
}

// Conexão caiu: limpa sem avisar o servidor. O microfone fica aberto por um tempo (sem mandar nada
// para ninguém) para a chamada continuar sozinha assim que a internet voltar.
const ESPERA_VOLTA = 45000;
function voiceHardReset() {
  if (!voice.channelId) return;
  soltarTela(); // sobra de uma queda anterior
  const id = voice.channelId;
  const volta = !S.authTerminated;
  if (volta && voice.screenStream) {
    voice.tela = { stream: voice.screenStream, quality: voice.screenQuality };
    stopAdaptiveQuality();
    voice.screenStream = null;
    voice.screenQuality = null;
    removeVideoTile('local');
  } else stopScreenShare({ notify: false });
  if (volta && camera.minha) { camera.guardada = camera.minha; camera.minha = null; tirarCamera('local'); }
  else desligarCamera({ avisar: false });
  limparVoz();
  voice.lastChannelId = id;
  if (volta) voice.voltando = { id, timer: setTimeout(desistirDeVoltar, ESPERA_VOLTA) };
  else { stopLocalMic(); controlesDoSistema(false); }
  desenharVoz();
}
function cancelarVolta() {
  clearTimeout(voice.voltando?.timer);
  voice.voltando = null;
}
function soltarTela() {
  voice.tela?.stream.getTracks().forEach(t => t.stop());
  voice.tela = null;
  camera.guardada?.getTracks().forEach(t => t.stop());
  camera.guardada = null;
}
function desistirDeVoltar() {
  cancelarVolta();
  soltarTela();
  voice.desde = 0;
  stopLocalMic();
  controlesDoSistema(false);
  fimDaChamada();
  desenharVoz();
}

// Chamado quando a sessão volta. Queda curta: entra de novo sozinho. Queda longa: pergunta antes
// de ligar o microfone de novo.
async function offerVoiceRejoin() {
  if (voice.joining) { voice.voltarDeNovo = true; return; }
  voice.voltarDeNovo = false;
  if (voice.voltando) {
    const { id } = voice.voltando;
    const tela = voice.tela;
    if (!(await joinVoice(id, { volta: true }))) {
      if (voice.voltando && voice.voltarDeNovo) return offerVoiceRejoin(); // a conexão já tinha voltado
      if (voice.voltando || voice.desistiu) return;
      voice.lastChannelId = null; desistirDeVoltar();
      return toast('A chamada acabou enquanto você estava sem conexão.');
    }
    voice.tela = null;
    if (tela?.stream.getVideoTracks()[0]?.readyState === 'live') publicarTela(tela.stream, tela.quality);
    const cam = camera.guardada;
    camera.guardada = null;
    if (cam?.getVideoTracks()[0]?.readyState === 'live') publicarCamera(cam);
    return;
  }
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
      { label: 'Voltar para a call', kind: 'primary', fn: () => { joinVoice(id); } }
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
  const peer = { pc, uid: uid || uidOfSocket(socketId), polite: S.socket.id > socketId, makingOffer: false, ignoreOffer: false, settingAnswer: false, ready: false, drop: 0, bad: 0, good: 0, espera: 4, subiu: 0, ligou: false, falhou: false, tentativas: 0, vigia: null };
  voice.peers.set(socketId, peer);
  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      if (await descreverMinhaParte(pc, 'offer')) S.socket.emit('webrtc:signal', { to: socketId, description: pc.localDescription });
    } catch (e) { if (pc.signalingState !== 'closed') console.warn('negociação', e); }
    finally { peer.makingOffer = false; }
  };
  pc.onicecandidate = ({ candidate }) => { if (candidate) S.socket.emit('webrtc:signal', { to: socketId, candidate }); };
  pc.onconnectionstatechange = () => vigiarConexao(socketId, peer);
  peer.vigia = setTimeout(() => religar(socketId, peer), 12000);
  pc.ontrack = ({ track, streams, receiver }) => {
    const stream = streams[0] || new MediaStream([track]);
    if (track.kind === 'video' && camera.ids.get(socketId) === stream.id) return cameraDoOutro(socketId, peer.uid, stream, track);
    const isScreen = stream.getVideoTracks().length > 0 || voice.streamMeta.get(socketId) === stream.id;
    // na transmissão uma folga pequena evita engasgos; a voz continua o mais imediata possível
    if (isScreen) try { receiver.jitterBufferTarget = 90; } catch {}
    if (track.kind === 'video') {
      renderVideoTile(socketId, peer.uid, stream);
      track.onended = () => { removeVideoTile(socketId); audioEngine.detachStreamAudio(socketId); voice.streamMeta.delete(socketId); };
    } else if (isScreen) {
      // áudio da transmissão vai para um canal separado (volume próprio, não mistura com a voz)
      audioEngine.attachStreamAudio(socketId, stream);
      markTileAudio(socketId);
    } else {
      audioEngine.attachRemoteStream(socketId, peer.uid, stream);
      calarQuemPrecisa();
    }
  };
  if (starts) {
    sendMyTracks(peer);
    // sem microfone ainda é preciso pedir o áudio dos outros
    if (!pc.getSenders().length) pc.addTransceiver('audio', { direction: 'recvonly' });
  }
  return peer;
}
const quietoParaMim = (uid) => voice.localMutes.has(uid) || (S.me.blocked || []).includes(uid);
// bloquear ou desbloquear alguém no meio da chamada vale na hora, para a voz e para os sons
function calarQuemPrecisa() {
  for (const n of audioEngine.peerNodes.values()) {
    const quieto = quietoParaMim(n.uid);
    if (n.muted !== quieto) audioEngine.setPeerMuted(n.uid, quieto);
  }
  for (const uid of [...audioEngine.tocando.keys()]) if (uid && quietoParaMim(uid)) audioEngine.pararSom(uid);
}
// O que sai como a minha voz: o microfone ou, com música na chamada, o microfone junto com ela (musica.js).
function minhaVoz() {
  const mista = window.niteMusica?.mistura;
  if (mista) return { faixa: mista.getAudioTracks()[0], stream: mista };
  const faixa = voice.localStream?.getAudioTracks()[0];
  return faixa ? { faixa, stream: voice.localStream } : null;
}
async function trocarMinhaVoz(antigas) {
  const voz = minhaVoz();
  for (const p of voice.peers.values()) {
    if (!p.ready) continue;
    const s = p.pc.getSenders().find(x => x.track && antigas.includes(x.track));
    if (s && voz) await s.replaceTrack(voz.faixa).catch(() => {});
    else if (s) { try { p.pc.removeTrack(s); } catch {} }
    else if (voz && !p.pc.getSenders().some(x => x.track === voz.faixa)) { try { p.pc.addTrack(voz.faixa, voz.stream); } catch {} } // renegocia sozinho
  }
  ajustarSom();
}
function sendMyTracks(peer) {
  if (peer.ready) return;
  peer.ready = true;
  const sent = new Set(peer.pc.getSenders().map(s => s.track));
  const voz = minhaVoz();
  if (voz && !sent.has(voz.faixa)) peer.pc.addTrack(voz.faixa, voz.stream);
  if (voice.screenStream && !voice.screenStream.getTracks().some(t => sent.has(t))) addScreenTracks(peer.pc);
  mandarCamera(peer.pc);
}

// ---------- quando a conexão com alguém não sai ou cai ----------
function vigiarConexao(socketId, peer) {
  if (voice.peers.get(socketId) !== peer) return;
  const estado = peer.pc.connectionState;
  if (estado === 'connected') {
    clearTimeout(peer.vigia);
    peer.ligou = true;
    peer.falhou = false;
    peer.tentativas = 0;
    ajustarSom();
    tuneScreenSenders();
  } else if (estado === 'failed') religar(socketId, peer);
  else if (estado === 'disconnected') {
    clearTimeout(peer.vigia);
    peer.vigia = setTimeout(() => religar(socketId, peer), 3000); // muitas vezes volta sozinha antes disso
  }
  renderVoicePanel();
}
function religar(socketId, peer) {
  clearTimeout(peer.vigia);
  if (voice.peers.get(socketId) !== peer || peer.pc.connectionState === 'connected') return;
  peer.tentativas++;
  if (peer.tentativas >= 2 && !peer.falhou) { peer.falhou = true; renderVoicePanel(); }
  peer.vigia = setTimeout(() => religar(socketId, peer), Math.min(30000, 8000 * peer.tentativas));
  if (!S.socket?.connected) return;
  const pc = peer.pc;
  try { pc.setConfiguration(rtcConfig()); } catch {}
  // a oferta pode ter se perdido no caminho: manda a mesma de novo; senão, procura outro caminho
  if (pc.signalingState === 'have-local-offer') S.socket.emit('webrtc:signal', { to: socketId, description: pc.localDescription });
  else if (pc.remoteDescription) pc.restartIce?.();
}
const temTurn = () => rtcConfig().iceServers.some(s => [].concat(s.urls).some(u => /^turns?:/.test(u)));

function closePeer(socketId) {
  const p = voice.peers.get(socketId);
  if (p) { clearTimeout(p.vigia); try { p.pc.close(); } catch {} }
  voice.peers.delete(socketId);
  voice.streamMeta.delete(socketId);
  audioEngine.detachPeer(socketId);
  removeVideoTile(socketId);
  esquecerCamera(socketId);
  ajustarCamera();
  ajustarSom();
}

async function onSignal({ from, description, candidate }) {
  // um sinal atrasado de quem já saiu não pode criar uma conexão fantasma
  if (!voice.known.has(from)) return;
  const peer = getPeer(from);
  const pc = peer.pc;
  try {
    if (description) {
      const pronto = !peer.makingOffer && (pc.signalingState === 'stable' || peer.settingAnswer);
      const collision = description.type === 'offer' && !pronto;
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      if (description.type === 'answer' && pc.signalingState !== 'have-local-offer') return; // resposta repetida
      peer.settingAnswer = description.type === 'answer';
      try {
        try { await pc.setRemoteDescription(ouvirBem(description)); } catch (e) { if (pc.signalingState === 'closed') throw e; await pc.setRemoteDescription(description); }
      } finally { peer.settingAnswer = false; }
      ajustarSom();
      if (description.type === 'offer') {
        sendMyTracks(peer);
        if (await descreverMinhaParte(pc, 'answer')) S.socket.emit('webrtc:signal', { to: from, description: pc.localDescription });
      }
    } else if (candidate) {
      try { await pc.addIceCandidate(candidate); } catch (e) { if (!peer.ignoreOffer && pc.signalingState !== 'closed') console.warn('ice', e); }
    }
  } catch (e) { if (pc.signalingState !== 'closed') console.warn('sinalização', e); }
}

function bindVoiceEvents(sock) {
  bindChamadaEvents(sock);
  bindTelaEvents(sock);
  bindCameraEvents(sock);
  sock.on('webrtc:signal', onSignal);
  sock.on('me:update', calarQuemPrecisa);
  sock.on('voice:state', ({ channelId, users }) => {
    if (users.length) S.voiceStates[channelId] = users; else delete S.voiceStates[channelId];
    if (channelId === voice.channelId) {
      for (const u of users) { const p = voice.peers.get(u.socketId); if (p && !p.uid) p.uid = u.uid; }
      renderVoicePanel();
      renderStage();
    }
    queueRender(renderVoiceLists);
  });
  sock.on('voice:peer-joined', ({ socketId, uid, channelId }) => {
    const sala = voice.channelId || voice.entrando;
    if (!sala || (channelId && channelId !== sala)) return;
    voice.known.add(socketId);
    getPeer(socketId, uid);
    ajustarCamera();
    audioEngine.playTone('join');
  });
  sock.on('voice:peer-left', ({ socketId }) => {
    voice.known.delete(socketId);
    if (voice.peers.has(socketId)) { closePeer(socketId); audioEngine.playTone('leave'); }
  });
  sock.on('voice:peer-stream', ({ socketId, streaming, streamId }) => {
    if (streaming) voice.streamMeta.set(socketId, streamId);
    else { voice.streamMeta.delete(socketId); removeVideoTile(socketId); audioEngine.detachStreamAudio(socketId); }
  });
  sock.on('voice:left', ({ channelId }) => {
    // o servidor nos removeu (expulso, canal apagado, etc.)
    if (voice.channelId === channelId) leaveVoiceLocalOnly();
  });
  sock.on('voice:play-sound', ({ soundId, som, uid }) => {
    if (voice.deafened || !voice.channelId || quietoParaMim(uid)) return;
    if (som) audioEngine.playUrl(asset(som), uid); else playItemSound(soundId, uid);
  });
  sock.on('voice:stop-sound', ({ uid }) => audioEngine.pararSom(uid));
}

function leaveVoiceLocalOnly() {
  stopScreenShare({ notify: false });
  desligarCamera({ avisar: false });
  limparVoz();
  voice.lastChannelId = null;
  voice.desde = 0;
  stopLocalMic();
  controlesDoSistema(false);
  desenharVoz();
}

// ---------------- controles ----------------
function toggleMute() {
  if (voice.deafened) { toggleDeafen(); return; }
  if (voice.channelId && !voice.localStream) voice.muted = true; // sem microfone: o botão tenta abrir de novo
  voice.muted = !voice.muted;
  voice.avisouMudo = false;
  safeSet('dgr_muted', voice.muted ? '1' : '0');
  applyMicEnabled();
  audioEngine.playTone('mute');
  if (voice.channelId) {
    if (!voice.muted && !voice.localStream) ligarMicrofone();
    rpc('voice:update', { muted: semVoz() }, { silent: true });
  }
  renderMeBar();
  renderVoicePanel();
}

function toggleDeafen() {
  voice.deafened = !voice.deafened;
  voice.avisouMudo = false;
  if (voice.deafened) { voice.mutedBeforeDeafen = voice.muted; voice.muted = true; }
  else voice.muted = voice.mutedBeforeDeafen;
  // guarda o mudo escolhido pela pessoa, não o que veio junto com "desativar áudio"
  safeSet('dgr_muted', voice.mutedBeforeDeafen ? '1' : '0');
  audioEngine.setDeafened(voice.deafened);
  applyMicEnabled();
  audioEngine.playTone('mute');
  if (voice.channelId) rpc('voice:update', { muted: semVoz(), deafened: voice.deafened }, { silent: true });
  renderMeBar();
  renderVoicePanel();
}

function toggleLocalMute(uid) {
  if (voice.localMutes.has(uid)) voice.localMutes.delete(uid); else voice.localMutes.add(uid);
  calarQuemPrecisa();
}

async function setNoiseSuppression(on) {
  voice.noiseSuppression = on;
  safeSet('dgr_ns', on ? '1' : '0');
  if (on && somDeEstudio()) return mudarModoDoMicrofone('voz'); // no estúdio não existe filtro para ligar
  if (somDeEstudio()) return;
  fecharAntes = true;
  await switchMic(safeGet('dgr_mic'));
}

async function switchMic(deviceId) {
  safeSet('dgr_mic', deviceId || '');
  if (!voice.localStream) { fecharAntes = false; return; }
  const vez = ++vezDoMic;
  return filaDoMic = filaDoMic.then(() => refazerMic(vez)).catch(console.warn);
}
// uma troca por vez; a que ficou velha enquanto esperava não faz nada
async function refazerMic(vez) {
  const old = voice.localStream;
  if (vez !== vezDoMic || !old) return;
  const oldTracks = old.getAudioTracks();
  let ns = null;
  trocandoMic = true;
  try {
    if (fecharAntes) { fecharAntes = false; audioEngine.detachLocal(); pararFluxo(old); }
    ns = await navigator.mediaDevices.getUserMedia(micConstraints());
    if (vez !== vezDoMic || voice.localStream !== old) return pararFluxo(ns);
    const nt = ns.getAudioTracks()[0];
    if (!nt) throw new Error('Nenhuma faixa de microfone.');
    nt.enabled = !!audioEngine.localEnabled; // quem está mutado continua mutado durante a troca
    voice.localStream = ns;
    window.niteMusica?.microfoneMudou();
    await trocarMinhaVoz(oldTracks);
    pararFluxo(old);
    if (voice.localStream !== ns) return pararFluxo(ns); // saiu da chamada no meio da troca
    watchMic(ns);
    applyMicEnabled();
    audioEngine.attachLocal(ns, S.me.id);
    renderVoicePanel();
  } catch (e) {
    pararFluxo(voice.localStream === ns ? old : ns);
    if (vez !== vezDoMic || ![old, ns].includes(voice.localStream)) return;
    toast(`Não foi possível trocar o microfone. ${micErrorText(e)}`, 'error');
    if (voice.localStream === old && oldTracks.every(t => t.readyState === 'ended')) await ficarSemMicrofone(oldTracks);
  } finally { trocandoMic = false; }
}
// o fone saiu e não há outro microfone: os outros veem mudo e aparece o botão para tentar de novo
async function ficarSemMicrofone(faixas) {
  voice.localStream = null;
  audioEngine.detachLocal();
  window.niteMusica?.microfoneMudou();
  await trocarMinhaVoz(faixas);
  if (voice.channelId) rpc('voice:update', { muted: semVoz() }, { silent: true });
  renderVoicePanel();
}

const FOLGA_PTT = 220; // soltar a tecla não corta o fim da frase
function initVoiceKeys() {
  let soltando = 0;
  const typing = () => {
    const el = document.activeElement;
    return !!el && (el.isContentEditable || ['TEXTAREA', 'SELECT'].includes(el.tagName)
      || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'file', 'color'].includes(el.type)));
  };
  const fecharPtt = () => { clearTimeout(soltando); voice.pttHeld = false; applyMicEnabled(); };
  window.addEventListener('keydown', (e) => {
    if (e.repeat || !S.ready) return;
    // valem também enquanto se digita; AltGr chega como Ctrl+Alt
    const ctrl = e.ctrlKey && !e.altKey && !(typing() && /^Key[ACVXYZ]$/.test(e.code)); // copiar, colar e desfazer continuam no texto
    if (e.code === voice.keys.mute && ctrl) { e.preventDefault(); toggleMute(); }
    if (e.code === voice.keys.deafen && ctrl) { e.preventDefault(); toggleDeafen(); }
    if (typing()) return;
    if (voice.ptt && e.code === voice.keys.ptt) { clearTimeout(soltando); voice.pttHeld = true; applyMicEnabled(); }
  });
  window.addEventListener('keyup', (e) => {
    if (!voice.pttHeld || e.code !== voice.keys.ptt) return;
    clearTimeout(soltando);
    soltando = setTimeout(fecharPtt, FOLGA_PTT);
  });
  window.addEventListener('blur', () => { if (voice.pttHeld) fecharPtt(); });
  audioEngine.onFalandoMudo = () => { if (!voice.avisouMudo) { voice.avisouMudo = true; toast('Seu microfone está mudo.'); } };

  audioEngine.onSpeakingChange = (set) => {
    $$('[data-voice-user]').forEach(el => el.classList.toggle('speaking', set.has(el.dataset.voiceUser)));
    $$('.tile[data-uid]').forEach(el => el.classList.toggle('speaking', set.has(el.dataset.uid)));
  };
  audioEngine.onStateChange = () => { if (voice.channelId) renderVoicePanel(); };

  // O navegador só libera o som depois de um toque, e o iPhone corta tudo ao apagar a tela.
  const acordar = () => {
    if (document.hidden || !voice.channelId) return;
    audioEngine.wake();
    // o sistema pode ter encerrado o microfone enquanto o app estava escondido
    if (!trocandoMic && voice.localStream && voice.localStream.getAudioTracks().every(t => t.readyState === 'ended')) switchMic(safeGet('dgr_mic'));
  };
  ['pointerup', 'touchend', 'keydown'].forEach(ev => window.addEventListener(ev, acordar, { passive: true }));
  document.addEventListener('visibilitychange', acordar);
  window.addEventListener('pageshow', acordar);
  window.addEventListener('focus', acordar);

  setInterval(() => {
    if (!voice.desde || document.hidden) return;
    const t = tempoDeChamada();
    $$('[data-tempo]').forEach(el => { el.textContent = t; });
  }, 1000);

  // latência da sala: o meio entre as conexões que estão de pé
  setInterval(async () => {
    const sala = voice.channelId;
    if (document.hidden || !sala) return;
    const idas = [];
    await Promise.all(Array.from(voice.peers.values()).filter(p => p.pc.connectionState === 'connected').map(async (p) => {
      try {
        (await p.pc.getStats()).forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && r.currentRoundTripTime !== undefined) idas.push(r.currentRoundTripTime * 1000); });
      } catch {}
    }));
    if (voice.channelId !== sala) return;
    idas.sort((a, b) => a - b);
    const n = idas.length;
    voice.ping = n ? Math.round((idas[(n - 1) >> 1] + idas[n >> 1]) / 2) : null;
    if ($('#vp-ping')) $('#vp-ping').textContent = textoDoPing();
  }, 3000);
}

// ---------------- painel de voz ----------------
function tempoDeChamada() {
  const s = Math.max(0, Math.floor((Date.now() - voice.desde) / 1000));
  const dois = (n) => String(n).padStart(2, '0');
  return s < 3600 ? `${dois(Math.floor(s / 60))}:${dois(s % 60)}` : `${Math.floor(s / 3600)}:${dois(Math.floor(s / 60) % 60)}:${dois(s % 60)}`;
}
const textoDoPing = () => (voice.ping === null ? '— ms' : `${voice.ping} ms`);
const salaPrivada = (id = voice.channelId) => !!id?.startsWith('dm:');
function nomeDaSala(id = voice.channelId) {
  if (salaPrivada(id)) return prof(dmOther(id)).displayName;
  return findChannel(id)?.ch.name || 'Sala';
}
const podeTransmitir = () => !!navigator.mediaDevices?.getDisplayMedia || ehIphone(); // no iPhone quem captura é o app; o Android não deixa
const temTransmissao = () => !!$('#stage-grid').querySelector('.tile:not(.camera)');
const temVideo = () => $('#stage-grid').children.length > 0;

// Situação da chamada em uma frase, com a explicação quando algo está errado.
function situacaoDaVoz() {
  if (voice.voltando) return { titulo: 'Reconectando…', tipo: 'espera' };
  const peers = Array.from(voice.peers.values());
  const ruins = peers.filter(p => p.falhou);
  if (ruins.length) {
    const alguem = peers.some(p => p.pc.connectionState === 'connected'); // com os outros a voz funciona
    return {
      titulo: alguem ? 'Conectado à voz' : 'Sem conexão de voz', tipo: alguem ? 'espera' : 'ruim',
      quem: Array.from(new Set(ruins.map(p => prof(p.uid).displayName))).join(', '),
      aviso: temTurn()
        ? 'A internet de um de vocês está caindo. O NiteGR continua tentando sozinho.'
        : 'A internet de um de vocês bloqueia chamadas diretas. Troque de rede (do Wi-Fi para os dados móveis, ou o contrário). O NiteGR continua tentando sozinho.'
    };
  }
  if (peers.length && !peers.some(p => p.pc.connectionState === 'connected')) return { titulo: peers.some(p => p.ligou) ? 'Reconectando…' : 'Conectando…', tipo: 'espera' };
  if (!peers.length && salaPrivada()) return { titulo: 'Esperando a pessoa voltar…', tipo: 'espera' };
  return { titulo: salaPrivada() ? 'Em ligação' : 'Conectado à voz', tipo: 'boa' };
}
// avisos com botão que valem para o painel e para a tela da ligação
function avisosDaVoz(sit) {
  let out = '';
  if (sit.aviso) out += `<div class="vp-aviso"><b>${esc(sit.quem)}</b><span>${esc(sit.aviso)}</span></div>`;
  if (voice.channelId && audioEngine.ctx && audioEngine.ctx.state !== 'running') out += '<button class="vp-aviso" data-voz="som"><span>O som está pausado. Toque aqui para ouvir.</span></button>';
  if (voice.channelId && !voice.localStream && !voice.joining) out += '<button class="vp-aviso" data-voz="mic"><span>Você está sem microfone. Toque aqui para tentar de novo.</span></button>';
  return out;
}
function ligarAvisos(raiz) {
  raiz.querySelectorAll('[data-voz]').forEach(b => b.onclick = () => (b.dataset.voz === 'mic' ? ligarMicrofone() : audioEngine.ensureContext()));
}
// Leva até onde o vídeo aparece: a conversa da ligação ou um canal de texto do servidor.
function assistirTransmissao() {
  minimizarChamada();
  if (salaPrivada()) return openChannel(voice.channelId);
  const srv = S.servers.find(s => s.id === voice.serverId);
  const canal = srv?.channels.find(c => c.id === S.lastChannelByServer[srv.id] && c.type !== 'voice') || srv?.channels.find(c => c.type !== 'voice');
  if (!canal) return;
  S.view = 'server';
  S.activeServerId = srv.id;
  openChannel(canal.id);
}

// Em tela pequena a lista some quando uma conversa abre: esta barra mantém mudo e desligar à mão.
function renderCallBar() {
  let bar = $('#call-bar');
  const sala = voice.channelId || voice.voltando?.id;
  if (!sala) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'call-bar';
    bar.className = 'call-bar';
    $('.main').insertBefore(bar, $('.main .views'));
  }
  const sit = situacaoDaVoz();
  bar.dataset.tipo = sit.tipo;
  pintar(bar, `<button class="cb-abrir" title="Abrir a chamada">${icon(sit.tipo === 'ruim' ? 'triangle-alert' : 'phone', 17)}<span><b data-nt>${esc(nomeDaSala(sala))}</b><small>${sit.tipo === 'boa' ? '<i data-tempo></i>' : esc(sit.titulo)}</small></span></button>
    <button class="ghost-icon ${semVoz() ? 'danger-on' : ''}" data-act="toggle-mute" title="${semVoz() ? 'Ativar microfone' : 'Silenciar microfone'}">${icon(semVoz() ? 'mic-off' : 'mic', 19)}</button>
    <button class="ghost-icon danger" title="Desligar">${icon('phone-off', 19)}</button>`);
  $$('[data-tempo]', bar).forEach(el => { el.textContent = tempoDeChamada(); });
  bar.firstElementChild.onclick = () => { if (salaPrivada(sala)) abrirChamada(); else openServer(voice.serverId); };
  bar.lastElementChild.onclick = () => leaveVoice();
}

function renderVoicePanel() {
  window.niteMusica?.conferir();
  const panel = $('#voice-panel');
  renderCallBar();
  atualizarChamada();
  if (voice.voltando) {
    panel.classList.remove('hidden');
    pintar(panel, `<div class="vp-top"><div class="vp-status" data-tipo="espera">${icon('loader-circle', 15, 'spin')}<div><b>Reconectando…</b><span class="small muted" data-nt>${esc(nomeDaSala(voice.voltando.id))}</span></div></div>
      <button class="ghost-icon danger" id="vp-leave" title="Sair da sala">${icon('phone-off', 18)}</button></div>`);
    $('#vp-leave').onclick = () => leaveVoice();
    return;
  }
  if (!voice.channelId) { panel.classList.add('hidden'); return; }
  const f = findChannel(voice.channelId);
  const privada = salaPrivada();
  const sit = situacaoDaVoz();
  const transmite = podeTransmitir();
  const videos = temTransmissao();
  panel.classList.remove('hidden');
  // o que muda sozinho (tempo, latência, volume) entra depois: redesenhar solta o volume que está sendo arrastado
  pintar(panel, `
    <div class="vp-top">
      <div class="vp-status" data-tipo="${sit.tipo}">${icon(sit.tipo === 'ruim' ? 'triangle-alert' : privada ? 'phone' : 'radio', 15)}<div><b>${esc(sit.titulo)}</b>${privada
        ? `<button class="link small" id="vp-abrir" data-nt>${esc(nomeDaSala())}</button>`
        : `<button class="link small" data-server="${esc(voice.serverId)}">${esc(f?.ch.name || 'Sala')} · ${esc(f?.srv.name || '')}</button>`}</div></div>
      <span class="vp-ping"><i data-tempo></i><i id="vp-ping" title="Latência"></i></span>
      <button class="ghost-icon danger" id="vp-leave" title="${privada ? 'Desligar' : 'Sair da sala'}">${icon('phone-off', 18)}</button>
    </div>
    ${avisosDaVoz(sit)}
    ${temVideo() && (narrowScreen() || !S.activeChannelId) ? `<button class="btn sm primary wide vp-assistir" id="vp-assistir">${videos ? `${icon('monitor', 16)} Assistir transmissão` : `${icon('video', 16)} Ver vídeo`}</button>` : ''}
    <div class="vp-actions">
      <button class="vp-btn ${camera.minha ? 'on' : ''}" id="vp-camera" aria-pressed="${!!camera.minha}" title="${camera.minha ? 'Desligar câmera' : 'Ligar câmera'}">${icon(camera.minha ? 'video-off' : 'video', 18)}</button>
      ${transmite ? `<button class="vp-btn ${transmitindo() ? 'on' : ''}" id="vp-screen" title="${transmitindo() ? 'Parar transmissão' : 'Transmitir tela'}">${icon(transmitindo() ? 'monitor-off' : 'monitor-up', 18)}</button>` : ''}
      <button class="vp-btn ${voice.noiseSuppression && !somDeEstudio() ? 'on' : ''}" id="vp-ns" title="Supressão de ruído">${icon('wand-sparkles', 18)}</button>
      <button class="vp-btn" id="vp-sound" title="Soundboard">${icon('sticker', 18)}</button>
      <button class="vp-btn" id="vp-spatial" title="Áudio espacial">${icon('orbit', 18)}</button>
    </div>
    <div class="vp-stream-row ${transmite || videos ? '' : 'hidden'}" title="Controles da transmissão de tela">
      <span class="vp-stream-ico">${icon('monitor-up', 15)}</span>
      <span class="vp-stream-label">Transmissão</span>
      <button class="vp-chip ${transmite && !ehIphone() ? '' : 'hidden'}" id="vp-quality" style="flex-shrink:1;min-width:0" title="Qualidade da transmissão">${icon('sliders-horizontal', 14)} <span id="vp-quality-label">${esc(rotuloDaQualidade())}</span></button>
      <button class="vp-chip" id="vp-stream-mute" title="Mutar áudio da transmissão">${icon('volume-2', 14)}</button>
      <input class="vp-stream-vol" id="vp-stream-vol" type="range" min="0" max="150" title="Volume das transmissões" aria-label="Volume das transmissões" />
      <span class="vp-stream-val small muted" id="vp-stream-val"></span>
    </div>`);
  $$('[data-tempo]', panel).forEach(el => { el.textContent = tempoDeChamada(); });
  $('#vp-ping').textContent = textoDoPing();
  $('#vp-leave').onclick = () => leaveVoice();
  ligarAvisos(panel);
  if (privada) $('#vp-abrir').onclick = () => abrirChamada();
  if ($('#vp-assistir')) $('#vp-assistir').onclick = () => assistirTransmissao();
  if (transmite) $('#vp-screen').onclick = (e) => alternarTela(e.currentTarget.getBoundingClientRect());
  $('#vp-camera').onclick = () => alternarCamera();
  $('#vp-ns').onclick = () => { setNoiseSuppression(somDeEstudio() || !voice.noiseSuppression); renderVoicePanel(); toast(voice.noiseSuppression ? 'Supressão de ruído ligada.' : 'Supressão de ruído desligada.'); };
  $('#vp-sound').onclick = (e) => soundboardPopover(e.currentTarget.getBoundingClientRect());
  $('#vp-quality').onclick = (e) => qualityPopover(e.currentTarget.getBoundingClientRect());
  const streamVol = $('#vp-stream-vol');
  if (document.activeElement !== streamVol) {
    streamVol.value = Math.round(Number(safeGet('dgr_stream_vol') || 0.8) * 100);
    $('#vp-stream-val').textContent = streamVol.value + '%';
  }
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
    $$('#stage-grid .tile[data-sid]').forEach(t => { if (t.dataset.sid !== 'local') setTileMuted(t, next); });
    syncStreamMuteButton();
    toast(next ? 'Áudio das transmissões mutado.' : 'Áudio das transmissões reativado.');
  };
  syncStreamMuteButton();
  renderVideoQualityLabel();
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

const MAX_MEUS_SONS = 20, MAX_SOM_MB = 15;
function soundboardPopover(rect) {
  const owned = S.me.inventory || [], meus = S.me.sons || [];
  const sounds = [{ id: 'sound-free', name: 'Corneta', icon: 'megaphone' }, ...S.shop.items.filter(i => i.category === 'sound' && (!i.hidden || owned.includes(i.id)))];
  const el = openPopover(rect, `<div class="sb-title">Soundboard</div>
    <div class="sb-abas" role="tablist"><button class="tab active" role="tab" aria-selected="true" data-sb-aba="sons">${icon('sticker', 16)} Sons</button><button class="tab" role="tab" aria-selected="false" data-sb-aba="musicas">${icon('music', 16)} Músicas</button></div>
    <div class="sb-rolar sb-lado-musicas hidden">
      <label class="switch-row inline"><span>Tocar para a chamada</span><input type="checkbox" class="switch" data-mus-todos /></label>
      <div class="sb-musicas"></div>
      <div class="sb-mais"><button class="btn sm" data-mus="arquivos">${icon('plus', 15)} Adicionar</button><button class="btn sm" data-mus="pasta">${icon('folder', 15)} Pasta</button><button class="btn sm" data-mus="abrir">${icon('maximize', 15)} Abrir</button></div>
    </div>
    <div class="sb-rolar sb-lado-sons">
      ${SOM_DIRETO ? '' : `<label class="switch-row inline"><span style="flex-shrink:0">Volume dos sons</span><input type="range" min="0" max="100" value="${Math.round(audioEngine.sonsVolume * 100)}" data-sons-vol aria-label="Volume dos sons" /></label>`}
      <div class="sb-sub">Meus sons <small>${meus.length}/${MAX_MEUS_SONS}</small></div>
      <div class="sb-meus">${meus.map(s => `<div class="sb-meu"><button class="sb-item" data-sound="${esc(s.id)}">${icon('music', 18)}<span data-nt>${esc(s.nome)}</span></button><button class="ghost-icon" data-tirar="${esc(s.id)}" title="Remover som" aria-label="Remover som">${icon('trash-2', 16)}</button></div>`).join('')}</div>
      <button class="btn sm wide" data-act="som-novo" ${meus.length >= MAX_MEUS_SONS ? 'disabled' : ''}>${icon('plus', 16)} Adicionar som ou música</button>
      <div class="sb-sub">Sons do NiteGR</div>
      <div class="sb-grid">${sounds.map(s => {
    const has = s.id === 'sound-free' || owned.includes(s.id);
    return `<button class="sb-item ${has ? '' : 'locked'}" data-sound="${esc(s.id)}">${icon(has ? s.icon : 'lock', 18)}<span>${esc(s.name)}</span></button>`;
  }).join('')}</div>
    </div>
    <div class="sb-pe"><button class="btn sm" data-act="som-parar">${icon('square', 14)} Parar som</button><button class="link small" data-act="shop">Mais sons na Loja</button></div>`, { cls: 'sb-pop', side: 'top' });
  el.querySelectorAll('[data-sb-aba]').forEach(b => b.onclick = () => {
    const musicas = b.dataset.sbAba === 'musicas';
    el.querySelectorAll('[data-sb-aba]').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b); });
    el.querySelector('.sb-lado-musicas').classList.toggle('hidden', !musicas);
    el.querySelector('.sb-lado-sons').classList.toggle('hidden', musicas);
    el.querySelector('.sb-pe').classList.toggle('hidden', musicas);
    if (musicas) niteMusica.noSoundboard(el);
    el.style.top = `${Math.max(8, Math.min(rect.top - el.offsetHeight - 10, innerHeight - el.offsetHeight - 8))}px`;
  });
  const volume = el.querySelector('[data-sons-vol]');
  if (volume) volume.oninput = () => audioEngine.setSonsVolume(volume.value / 100);
  el.querySelectorAll('[data-sound]').forEach(b => b.onclick = () => {
    if (b.classList.contains('locked')) { closePop(); openShop(); return; }
    rpc('voice:soundboard', { soundId: b.dataset.sound });
  });
  el.querySelector('[data-act="som-novo"]').onclick = () => { closePop(); escolherMeuSom(rect); };
  // o meu para para todo mundo; o dos outros para só para mim
  el.querySelector('[data-act="som-parar"]').onclick = () => { audioEngine.pararSom(); rpc('voice:stop-sound', {}, { silent: true }); };
  el.querySelectorAll('[data-tirar]').forEach(b => b.onclick = async () => {
    const som = meus.find(s => s.id === b.dataset.tirar);
    closePop();
    if (await confirmDialog('Remover som', som.nome, { ok: 'Remover', danger: true })) rpc('sons:tirar', { id: som.id });
  });
}

const TIPOS_DE_SOM = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', webm: 'audio/webm' };
function escolherMeuSom(rect) {
  const campo = document.createElement('input');
  campo.type = 'file';
  campo.accept = 'audio/*,' + Object.keys(TIPOS_DE_SOM).map(e => '.' + e).join(',');
  campo.onchange = () => { if (campo.files[0]) guardarMeuSom(campo.files[0], rect); };
  campo.click();
}
async function guardarMeuSom(file, rect) {
  const tipo = TIPOS_DE_SOM[file.name.split('.').pop().toLowerCase()];
  if (!tipo) return toast('Escolha um arquivo MP3, WAV, OGG ou M4A.', 'error');
  if (file.size > MAX_SOM_MB * 1048576) return toast('O som pode ter até 15 MB.', 'error');
  toast('Enviando o som…');
  try {
    const r = await fetch(`${S.serverUrl}/api/upload?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(tipo)}`, { method: 'POST', headers: { Authorization: `Bearer ${S.token}` }, body: file });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.id) return toast(d.error || 'Falha no envio.', 'error');
    const res = await rpc('sons:guardar', { arquivo: d.id, nome: file.name.replace(/\.[^.]+$/, '') });
    if (!res.ok) return;
    S.me.sons = res.sons;
    toast('Som salvo na sua conta.', 'success');
    if (voice.channelId && !popEl) soundboardPopover(rect);
  } catch { toast('Falha na conexão.', 'error'); }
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
// a que vai ser usada se a pessoa transmitir agora
function qualidadePadrao() {
  const livres = allowedQualities().filter(q => !q.locked);
  return livres.find(q => q.id === safeGet('dgr_stream_q')) || livres.filter(q => q.h <= 1080).pop() || livres[0];
}
// curto (1080p, 1080p60, 4K60) para caber no painel sem espremer o volume; o nome inteiro está no menu
const rotuloDaQualidade = () => { const q = voice.screenQuality || qualidadePadrao(); return q ? q.label.split(' ')[0] + (q.fps > 30 ? q.fps : '') : '—'; };
// só para internet fraca de quem assiste; nunca aparecem nos menus
const DEGRAUS_BAIXOS = [
  { id: '360p30', h: 360, w: 640, fps: 30, bitrate: 600000 },
  { id: '480p30', h: 480, w: 854, fps: 30, bitrate: 1200000 }
];
const degraus = () => [...DEGRAUS_BAIXOS, ...allowedQualities().filter(x => !x.locked)];
// Aplica a qualidade escolhida a todos os senders de vídeo da transmissão atual.
// setParameters não renegocia SDP, então pode ser chamado a qualquer momento.
function effectiveBitrate(q) {
  return Math.min(q.bitrate, streamLimits().maxBitrate);
}
// O que mandar para uma pessoa: a qualidade escolhida, menos os degraus que a rede dela não aguenta.
function qualityForPeer(peer) {
  const options = degraus();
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
        maxBitrate: effectiveBitrate(q), maxFramerate: q.fps, priority: 'medium', networkPriority: 'medium',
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
    for (const p of voice.peers.values()) { p.drop = p.bad = p.good = 0; p.espera = 4; }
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
  if (label) label.textContent = rotuloDaQualidade();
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
  const current = (voice.screenQuality || qualidadePadrao())?.id;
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
  const def = qualidadePadrao();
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
      <p class="note small" id="ss-uso"></p>
      <label class="field"><span>Formato do vídeo</span><select id="ss-codec">${[['', 'Automático · o melhor para este computador'], ['h264', 'H.264 · mais leve'], ['vp9', 'VP9 · letra mais nítida'], ['av1', 'AV1 · melhor imagem, pede placa de vídeo nova']].map(([id, l]) => `<option value="${id}" ${id === (safeGet('dgr_stream_codec') || '') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="check ${audioUnsupported ? 'disabled' : ''}"><input type="checkbox" id="ss-audio" ${shareAudio && !audioUnsupported ? 'checked' : ''} ${audioUnsupported ? 'disabled' : ''} /> Compartilhar o som do computador</label>
      <p class="note small">${icon('info', 14)} ${audioUnsupported
        ? 'Seu Windows não permite separar o som do NiteGR do resto do PC (precisa do Windows 10 22H2 ou do Windows 11). Para ninguém ouvir a própria voz de volta, a transmissão vai sem som.'
        : 'O som das vozes da chamada é tirado da transmissão, então ninguém escuta a própria voz de volta.'}</p>`,
    onMount: (m) => {
      m.el.querySelectorAll('[data-src]').forEach(b => b.onclick = () => {
        chosen = b.dataset.src;
        m.el.querySelectorAll('[data-src]').forEach(x => x.classList.toggle('sel', x === b));
      });
      // cada pessoa recebe direto deste computador, então o envio soma
      const campo = m.el.querySelector('#ss-q'), n = Math.max(1, voice.peers.size);
      const mostrarUso = () => {
        const mb = String(Math.round(n * effectiveBitrate(qs.find(q => q.id === campo.value)) / 1e5) / 10).replace('.', ',');
        m.el.querySelector('#ss-uso').textContent = n === 1 ? `Com 1 pessoa ouvindo, usa até ${mb} Mb/s de envio.` : `Com ${n} pessoas ouvindo, usa até ${mb} Mb/s de envio.`;
      };
      campo.addEventListener('change', mostrarUso);
      mostrarUso();
    },
    actions: [{ label: 'Cancelar' }, {
      label: 'Transmitir', kind: 'primary', fn: (m) => {
        const q = QUALITIES.find(x => x.id === m.el.querySelector('#ss-q').value);
        const audio = m.el.querySelector('#ss-audio').checked;
        safeSet('dgr_stream_q', q.id);
        safeSet('dgr_stream_codec', m.el.querySelector('#ss-codec').value);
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
  await publicarTela(stream, quality);
}

async function publicarTela(stream, quality) {
  const video = stream.getVideoTracks()[0];
  stopScreenShare({ notify: false }); // uma transmissão por vez
  voice.codecs = await ordenarCodecs(quality).catch(() => []);
  if (video.readyState !== 'live' || !voice.channelId) return stream.getTracks().forEach(t => t.stop());
  voice.screenStream = stream;
  voice.screenQuality = quality;
  for (const p of voice.peers.values()) { p.drop = p.bad = p.good = 0; p.espera = 4; }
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
  for (const p of voice.peers.values()) if (p.ready) addScreenTracks(p.pc); // quem ainda está entrando recebe em sendMyTracks
  renderVideoTile('local', S.me.id, stream, true);
  renderVoicePanel();
}

function addScreenTracks(pc) {
  const stream = voice.screenStream;
  if (!stream) return;
  for (const t of stream.getTracks()) {
    if (pc.getSenders().some(s => s.track === t)) continue;
    pc.addTrack(t, stream);
    if (t.kind === 'video' && voice.codecs?.length) try { pc.getTransceivers().find(x => x.sender.track === t)?.setCodecPreferences(voice.codecs); } catch (e) { console.info('codec', e.message); }
  }
  tuneScreenSenders();
  ajustarSom();
}

// Adapta a transmissão à rede de cada pessoa: com perda, atraso alto ou banda estreita, ela recebe um degrau
// a menos; depois de uns 20 s estável, sobe de volta. Se cair logo depois de subir, espera mais na próxima,
// para não ficar subindo e descendo. A escolha de quem transmite nunca é alterada.
let adaptiveTimer = null;
async function sampleScreenQuality() {
  const track = voice.screenStream?.getVideoTracks()[0];
  if (!track) return;
  const steps = degraus().findIndex(x => x.id === voice.screenQuality?.id);
  let changed = false;
  for (const p of voice.peers.values()) {
    const sender = p.pc.getSenders().find(s => s.track === track);
    if (!sender) continue;
    let loss = 0, rtt = 0, seen = false, pesado = false;
    try {
      const dados = await sender.getStats(), alvo = qualityForPeer(p).fps;
      let fonte = 0; // tela parada captura poucos quadros, e isso não é internet ruim
      dados.forEach(r => { if (r.type === 'media-source' && r.kind === 'video') fonte = r.framesPerSecond || 0; });
      const pedido = Math.min(fonte, alvo);
      dados.forEach(r => {
        // o computador ou a internet não dá conta: imagem engasgando é pior do que um degrau a menos
        if (r.type === 'outbound-rtp' && r.qualityLimitationReason === 'cpu') pesado = (r.framesPerSecond || 0) < alvo * 0.6;
        if (r.type === 'outbound-rtp' && r.qualityLimitationReason === 'bandwidth') pesado = pedido > 10 && (r.framesPerSecond || 0) < pedido * 0.6;
        if (r.type !== 'remote-inbound-rtp') return;
        seen = true;
        loss = Math.max(loss, Number(r.fractionLost) || 0);
        rtt = Math.max(rtt, Number(r.roundTripTime) || 0);
      });
    } catch {}
    if (!seen) continue;
    if (loss > 0.08 || rtt > 0.6 || pesado) { p.bad++; p.good = 0; }
    else if (loss < 0.02 && rtt < 0.3) { p.good++; p.bad = 0; }
    else p.bad = p.good = 0;
    if (p.bad >= 2 && p.drop < steps) {
      p.drop++; p.bad = 0; changed = true;
      if (Date.now() - p.subiu < 30000) p.espera = Math.min(16, p.espera * 2);
    }
    if (p.good >= p.espera && p.drop > 0) { p.drop--; p.good = 0; p.subiu = Date.now(); changed = true; }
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
// Mostra em cada transmissão o que está chegando de verdade: tamanho, quadros, velocidade e formato.
const medidas = new Map();
async function medirTelas() {
  if (document.hidden || !voice.channelId) return;
  for (const tile of $$('#stage-grid .tile[data-sid]')) {
    const id = tile.dataset.sid, local = id === 'local';
    const peer = local ? Array.from(voice.peers.values()).find(p => p.ligou) : voice.peers.get(id) || telasAssistidas.get(id);
    const faixa = tile.querySelector('video').srcObject?.getVideoTracks()[0], rotulo = tile.querySelector('.tile-quality');
    if (!peer || !faixa || !rotulo) continue;
    const quem = local ? peer.pc.getSenders().find(s => s.track === faixa) : peer.pc.getReceivers().find(r => r.track === faixa);
    const st = await quem?.getStats().catch(() => null);
    if (!st) continue;
    let r = null;
    st.forEach(x => { if (x.kind === 'video' && x.type === (local ? 'outbound-rtp' : 'inbound-rtp')) r = x; });
    if (!r?.frameHeight) continue;
    const antes = medidas.get(id), bytes = r.bytesSent ?? r.bytesReceived ?? 0;
    medidas.set(id, { bytes, em: r.timestamp });
    const mb = antes && r.timestamp > antes.em ? (bytes - antes.bytes) * 8 / (r.timestamp - antes.em) / 1000 : 0;
    const codec = NOMES_DE_CODEC[(st.get(r.codecId)?.mimeType || '').split('/')[1]?.toLowerCase()] || '';
    rotulo.textContent = [`${r.frameHeight}p`, r.framesPerSecond ? `${Math.round(r.framesPerSecond)} fps` : '', mb > 0 ? `${mb.toFixed(1).replace('.', ',')} Mb/s` : '', codec].filter(Boolean).join(' · ');
  }
}
setInterval(medirTelas, 3000);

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
      <div class="tile-top"><span class="live">AO VIVO</span><span class="tile-name">${esc(isLocal ? 'Sua tela' : prof(uid).displayName)}</span><span class="tile-quality"></span></div>
      <div class="tile-controls">
        ${isLocal ? `<span class="tile-note">${icon('eye', 14)} Prévia da sua transmissão (sem som para você)</span>` : `
        <button class="tc-btn" data-tile="mute" title="Mutar a transmissão">${icon('volume-2', 18)}</button>
        <input class="tc-vol" type="range" min="0" max="150" value="${vol}" title="Volume da transmissão" />
        <span class="tc-val">${vol}%</span>
        <span class="tile-note no-audio">${icon('volume-x', 14)} Sem som</span>`}
        <span class="grow"></span>
        ${!isLocal && voice.peers.has(id) ? `<button class="tc-btn" data-tile="pausa" title="Parar de assistir" aria-label="Parar de assistir">${icon('monitor-off', 18)}</button>` : ''}
        <button class="tc-btn" data-tile="pip" title="Janela flutuante">${icon('picture-in-picture-2', 18)}</button>
        <button class="tc-btn" data-tile="full" title="Tela cheia (duplo clique)">${icon('maximize', 18)}</button>
      </div>`;
    $('#stage-grid').appendChild(tile);
    const v = tile.querySelector('video');
    const toggleFull = () => alternarTelaCheia(tile);
    tile.querySelector('[data-tile="full"]').onclick = toggleFull;
    v.ondblclick = toggleFull;
    const pip = tile.querySelector('[data-tile="pip"]');
    if (!document.pictureInPictureEnabled) pip.remove();
    else pip.onclick = () => v.requestPictureInPicture().catch(() => {});
    const pausa = tile.querySelector('[data-tile="pausa"]');
    if (pausa) pausa.onclick = () => pausarTile(tile);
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
      if (safeGet('dgr_stream_muted') === '1') setTileMuted(tile, true); // depois disso vale o que a pessoa escolher aqui
    }
    // mostra os controles ao mexer o mouse, some depois de um tempo parado
    let hideT = null;
    tile.addEventListener('mousemove', () => { tile.classList.add('show-ui'); clearTimeout(hideT); hideT = setTimeout(() => tile.classList.remove('show-ui'), 2500); });
  }
  if (tile._pausa) {
    tile._pausa = null;
    tile.querySelector('[data-assistir-tile]')?.remove();
    tile.querySelector('[data-tile="pausa"]').style.display = '';
    tile.querySelector('.tile-quality').textContent = '';
  }
  const tela = tile.querySelector('video');
  tela.muted = true; // o som sai por outro canal; sem isto o iPhone não começa sozinho
  tela.srcObject = stream;
  tela.play().catch(() => {});
  if (isLocal) renderVideoQualityLabel();
  if (audioEngine.streamNodes.has(id)) markTileAudio(id);
  renderStage();
}

// Parar de assistir: pede para a pessoa não mandar mais esta tela para mim, e o vídeo deixa de gastar internet.
function pausarTile(tile) {
  const id = tile.dataset.sid, pc = voice.peers.get(id)?.pc, video = tile.querySelector('video'), fluxo = video.srcObject;
  const partes = pc && fluxo ? pc.getTransceivers().filter(t => fluxo.getTracks().includes(t.receiver.track)) : [];
  if (!partes.length) return;
  tile._pausa = { partes, fluxo };
  for (const t of partes) try { t.direction = t.direction === 'sendrecv' ? 'sendonly' : 'inactive'; } catch {}
  audioEngine.detachStreamAudio(id);
  tile.classList.remove('has-audio');
  if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
  video.srcObject = null;
  medidas.delete(id);
  tile.querySelector('.tile-quality').textContent = 'Pausada';
  tile.querySelector('[data-tile="pausa"]').style.display = 'none';
  tile.insertAdjacentHTML('beforeend', '<button class="btn primary" data-assistir-tile style="position:absolute;inset:0;margin:auto;width:max-content;height:max-content">Assistir</button>');
  tile.querySelector('[data-assistir-tile]').onclick = () => voltarTile(tile);
  acompanharTelaCheia();
}
function voltarTile(tile) {
  const { partes, fluxo } = tile._pausa || {}, id = tile.dataset.sid;
  if (!partes) return;
  tile.querySelector('[data-assistir-tile]').disabled = true; // até o vídeo chegar
  for (const t of partes) try { t.direction = t.direction === 'sendonly' ? 'sendrecv' : 'recvonly'; } catch {}
  // voltou antes de a pausa ser combinada: o vídeo ainda está aqui e não chega outro
  if (!fluxo.getVideoTracks().length) return;
  renderVideoTile(id, tile.dataset.uid, fluxo);
  if (fluxo.getAudioTracks().length) { audioEngine.attachStreamAudio(id, fluxo); markTileAudio(id); }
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
  if (!tile) return;
  tile.classList.add('has-audio');
  // o som pode chegar antes ou depois da imagem: vale o que está marcado no vídeo
  const range = tile.querySelector('.tc-vol');
  if (range) audioEngine.setStreamVolume(socketId, range.value / 100, false);
  audioEngine.setStreamMuted(socketId, tile.classList.contains('muted'));
}

// ---------------- tela cheia ----------------
// No celular a tela cheia é do próprio NiteGR. A do iPhone derruba o app quando o vídeo é ao vivo
// (câmera ou transmissão), e o app de Android não tem uma. É um segundo <video> por cima de tudo,
// com a mesma imagem: o da chamada continua onde está e nada precisa recomeçar.
const telaCheiaPropria = () => !!window.Capacitor || !document.documentElement.requestFullscreen || matchMedia('(pointer: coarse)').matches;
function alternarTelaCheia(tile) {
  if (telaCheiaPropria()) return abrirTelaCheia(tile);
  if (document.fullscreenElement === tile) document.exitFullscreen?.();
  else tile.requestFullscreen().catch(() => toast('Não foi possível abrir em tela cheia.', 'error'));
}
function abrirTelaCheia(tile) {
  fecharTelaCheia();
  const origem = tile.querySelector('video');
  if (!origem?.srcObject) return;
  const el = document.createElement('div');
  el.id = 'tela-cheia';
  el.className = 'tela-cheia';
  el.dataset.de = tile.id;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Tela cheia');
  el.classList.toggle('espelho', tile.classList.contains('espelho'));
  el.innerHTML = `<video autoplay playsinline muted></video><button type="button" class="tc-btn" title="Sair da tela cheia" aria-label="Sair da tela cheia">${icon('minimize', 22)}</button>`;
  document.body.appendChild(el);
  const v = el.querySelector('video');
  v.muted = true; // o som já sai pela chamada
  v.srcObject = origem.srcObject;
  v.play().catch(() => {});
  el.querySelector('button').onclick = (e) => { e.stopPropagation(); fecharTelaCheia(); };
  // um toque esconde ou mostra o botão
  el.onclick = () => el.classList.toggle('limpa');
}
function fecharTelaCheia() {
  const el = $('#tela-cheia');
  if (!el) return;
  el.querySelector('video').srcObject = null;
  el.remove();
}
// a imagem trocou (câmera virada, transmissão refeita) ou acabou: a tela cheia acompanha
function acompanharTelaCheia() {
  const el = $('#tela-cheia');
  if (!el) return;
  const tile = document.getElementById(el.dataset.de), fluxo = tile?.querySelector('video')?.srcObject;
  if (!fluxo) return fecharTelaCheia();
  el.classList.toggle('espelho', tile.classList.contains('espelho'));
  const v = el.querySelector('video');
  if (v.srcObject !== fluxo) v.srcObject = fluxo;
  v.play().catch(() => {});
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#tela-cheia')) { e.stopPropagation(); fecharTelaCheia(); } }, true);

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
  acompanharTelaCheia();
  const show = has && !!S.activeChannelId && S.view !== 'shop' && S.view !== 'gr';
  $('#stage').classList.toggle('hidden', !show);
  const antes = grid.dataset.count;
  grid.dataset.count = grid.children.length;
  // o botão de assistir depende de ter vídeo
  if (S.ready && antes !== undefined && antes !== grid.dataset.count) renderVoicePanel();
}
