// Câmera nas salas de voz e nas ligações. Vai na mesma conexão da voz, em um fluxo próprio:
// o servidor conta para os outros qual fluxo é a câmera, para ninguém confundir com a tela.
const camera = {
  minha: null,          // MediaStream da minha câmera
  guardada: null,       // a minha câmera durante uma queda de conexão
  ligando: false,
  frente: true,
  ids: new Map(),       // socketId -> id do fluxo da câmera da pessoa
  fluxos: new Map()     // 'local' ou socketId -> {uid, stream} na tela agora
};
const temCamera = () => !!navigator.mediaDevices?.getUserMedia;
const cameraDe = (uid) => Array.from(camera.fluxos.values()).find(f => f.uid === uid)?.stream || null;
const aparelhoDeToque = () => matchMedia('(hover: none) and (pointer: coarse)').matches || ehIphone();

function cameraErro(e) {
  const n = e?.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return ehIphone()
    ? 'O acesso à câmera está bloqueado. Libere em Ajustes › NiteGR › Câmera.'
    : 'O acesso à câmera está bloqueado. Libere nas permissões do navegador ou do aparelho e tente de novo.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Nenhuma câmera encontrada.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'Outro programa está usando a câmera.';
  return 'Não foi possível abrir a câmera.';
}
const pegarCamera = () => navigator.mediaDevices.getUserMedia({ video: { facingMode: camera.frente ? 'user' : 'environment', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } } });

async function alternarCamera() {
  if (camera.minha) return desligarCamera();
  if (camera.ligando) return;
  if (!voice.channelId) return toast('Entre em uma sala de voz ou ligação para usar a câmera.', 'error');
  if (!voice.canStream) return toast('Você não tem permissão para mostrar vídeo nesta sala.', 'error');
  if (!temCamera()) return toast('A câmera só funciona em endereço seguro (https) ou no aplicativo.', 'error');
  const sala = voice.channelId;
  camera.ligando = true;
  camera.frente = true;
  try {
    const stream = await pegarCamera();
    if (voice.channelId !== sala) return stream.getTracks().forEach(t => t.stop()); // saiu enquanto o aparelho pedia permissão
    await publicarCamera(stream);
  } catch (e) { toast(cameraErro(e), 'error'); }
  finally { camera.ligando = false; }
}

async function publicarCamera(stream) {
  camera.minha = stream;
  vigiarCamera(stream);
  // avisa antes de mandar a imagem, para os outros saberem que ela é da câmera
  const res = await rpc('voice:update', { camera: true, cameraId: stream.id });
  if (camera.minha !== stream) return;
  if (!res.ok) return desligarCamera({ avisar: res.error === 'timeout' });
  for (const p of voice.peers.values()) if (p.ready) mandarCamera(p.pc);
  mostrarCamera('local', S.me.id, stream);
  renderVoicePanel();
}
function vigiarCamera(stream) {
  const t = stream.getVideoTracks()[0];
  t.contentHint = 'motion';
  t.onended = () => { if (camera.minha === stream && stream.getVideoTracks()[0] === t) { desligarCamera(); toast('A câmera foi desligada.'); } };
}
function mandarCamera(pc) {
  const t = camera.minha?.getVideoTracks()[0];
  if (!t || pc.getSenders().some(s => s.track === t)) return;
  pc.addTrack(t, camera.minha);
  ajustarCamera();
}
// Cada pessoa recebe a imagem direto de quem manda: quanto mais gente na sala, menor ela vai.
function ajustarCamera() {
  const t = camera.minha?.getVideoTracks()[0];
  if (!t) return;
  const n = voice.peers.size, { width = 1280, height = 720 } = t.getSettings();
  const [alvo, bitrate] = n <= 1 ? [720, 2500000] : n <= 3 ? [480, 900000] : n <= 8 ? [360, 400000] : [240, 180000];
  for (const p of voice.peers.values()) for (const s of p.pc.getSenders()) {
    if (s.track !== t) continue;
    const params = s.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    Object.assign(params.encodings[0], { maxBitrate: bitrate, scaleResolutionDownBy: Math.max(1, Math.min(width, height) / alvo) });
    s.setParameters(params).catch(() => {});
  }
}

function desligarCamera({ avisar = true } = {}) {
  const stream = camera.minha;
  if (!stream) return;
  camera.minha = null;
  const faixas = stream.getTracks();
  faixas.forEach(t => t.stop());
  for (const p of voice.peers.values()) for (const s of p.pc.getSenders()) if (s.track && faixas.includes(s.track)) { try { p.pc.removeTrack(s); } catch {} }
  if (avisar && voice.channelId) rpc('voice:update', { camera: false }, { silent: true });
  tirarCamera('local');
  renderVoicePanel();
}

// frente e costas do celular; troca a imagem sem derrubar a chamada
async function virarCamera() {
  const stream = camera.minha, velha = stream?.getVideoTracks()[0];
  if (!velha || camera.ligando) return;
  camera.ligando = true;
  camera.frente = !camera.frente;
  velha.onended = null;
  velha.stop(); // o celular só abre uma câmera por vez
  try {
    let novo;
    try { novo = await pegarCamera(); } catch { camera.frente = !camera.frente; novo = await pegarCamera(); }
    const nova = novo.getVideoTracks()[0];
    if (camera.minha !== stream) return nova.stop();
    for (const p of voice.peers.values()) for (const s of p.pc.getSenders()) if (s.track === velha) await s.replaceTrack(nova);
    stream.removeTrack(velha);
    stream.addTrack(nova);
    vigiarCamera(stream);
    ajustarCamera();
    mostrarCamera('local', S.me.id, stream);
  } catch (e) { toast(cameraErro(e), 'error'); desligarCamera(); }
  finally { camera.ligando = false; }
}

// ---------- na tela ----------
const idDaCamera = (id) => `cam-${id}`;
function mostrarCamera(id, uid, stream) {
  camera.fluxos.set(id, { uid, stream });
  const tileId = idDaCamera(id), local = id === 'local';
  let tile = $(`#tile-${CSS.escape(tileId)}`);
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile camera';
    tile.id = `tile-${tileId}`;
    tile.dataset.uid = uid || '';
    tile.innerHTML = `<video autoplay playsinline muted></video><span class="cam-nome" ${local ? '' : 'data-nt'}>${esc(local ? 'Você' : prof(uid).displayName)}</span>
      <div class="cam-botoes">${local && aparelhoDeToque() ? `<button class="tc-btn" data-virar title="Virar câmera" aria-label="Virar câmera">${icon('switch-camera', 18)}</button>` : ''}
      <button class="tc-btn" data-tile="full" title="Tela cheia (duplo clique)" aria-label="Tela cheia (duplo clique)">${icon('maximize', 18)}</button></div>`;
    $('#stage-grid').appendChild(tile);
    const v = tile.querySelector('video');
    const cheia = () => {
      if (document.fullscreenElement === tile) document.exitFullscreen?.();
      else if (tile.requestFullscreen) tile.requestFullscreen().catch(() => toast('Não foi possível abrir em tela cheia.', 'error'));
      else { try { v.webkitEnterFullscreen(); } catch { toast('Não foi possível abrir em tela cheia.', 'error'); } }
    };
    tile.querySelector('[data-tile="full"]').onclick = cheia;
    v.ondblclick = cheia;
    if (tile.querySelector('[data-virar]')) tile.querySelector('[data-virar]').onclick = virarCamera;
  }
  tile.classList.toggle('espelho', local && camera.frente);
  tocarNo(tile.querySelector('video'), stream);
  renderStage();
  camerasNaLigacao();
}
function tocarNo(video, stream) {
  video.muted = true;
  if (video.srcObject !== stream) video.srcObject = stream;
  video.play().catch(() => {});
}
function tirarCamera(id) {
  if (!camera.fluxos.delete(id)) return;
  removeVideoTile(idDaCamera(id));
  camerasNaLigacao();
}
function cameraDoOutro(socketId, uid, stream, track) {
  mostrarCamera(socketId, uid, stream);
  track.onended = () => tirarCamera(socketId);
}
function esquecerCamera(socketId) {
  camera.ids.delete(socketId);
  tirarCamera(socketId);
}

// Na ligação do celular a pessoa ocupa a tela toda e você fica no cantinho.
function camerasNaLigacao() {
  const el = $('#chamada.ativa');
  if (!el) return;
  const outro = cameraDe(chamada.atual?.uid), eu = camera.minha && camera.fluxos.get('local')?.stream;
  const por = (cls, stream, espelho) => {
    let v = $(`video.${cls}`, el);
    if (!stream) return v?.remove();
    if (!v) {
      v = document.createElement('video');
      v.className = cls; v.autoplay = v.playsInline = v.muted = true;
      v.setAttribute('playsinline', '');
      $('.lig-card', el).prepend(v);
      if (cls === 'ch-eu') v.onclick = virarCamera;
    }
    v.classList.toggle('espelho', espelho);
    tocarNo(v, stream);
  };
  por('ch-outro', outro, false);
  por('ch-eu', eu, camera.frente);
  el.classList.toggle('com-video', !!outro);
}

function bindCameraEvents(sock) {
  sock.on('voice:peer-camera', ({ socketId, camera: ligada, cameraId }) => {
    if (ligada) camera.ids.set(socketId, cameraId); else esquecerCamera(socketId);
  });
}
