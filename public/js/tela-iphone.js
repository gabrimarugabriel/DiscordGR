// Transmissão da tela do iPhone. Uma página não consegue capturar a tela do iPhone: quem faz isso é a
// extensão que vem dentro do app instalado (mobile/ios/App/Tela). Aqui ficam o pedido, a escolha da
// qualidade e, para quem assiste, o recebimento do vídeo.
const TELA_QUALIDADES = [
  ...QUALITIES.filter(q => ['720p30', '1080p30', '1080p60'].includes(q.id)),
  { id: 'nativa60', h: 1440, w: 2560, fps: 60, label: 'Resolução do iPhone · 60 fps · bitrate máximo', bitrate: 50000000 }
];
// as telas de celular valem também no Android; aqui é só o aparelho da Apple
const ehIphone = () => document.documentElement.classList.contains('iphone') && !/Android/.test(navigator.userAgent);
const appSabeTransmitir = () => !!window.Capacitor?.nativePromise && !!window.Capacitor.PluginHeaders?.some(p => p.name === 'Tela');
const transmitindo = () => !!voice.screenStream || !!voice.telaIphone;
const telasAssistidas = new Map(); // id da transmissão -> {pc, uid, fila}

function qualidadesDaTela() {
  const lim = streamLimits();
  return TELA_QUALIDADES.map(q => ({ ...q, locked: q.h > lim.maxHeight || q.fps > lim.maxFps }));
}
const pedidoDaTela = (q, modo) => ({ qualidade: { height: q.h, fps: q.fps, bitrate: Math.min(q.bitrate, streamLimits().maxBitrate) }, modo });

// o botão de tela, em qualquer aparelho
function alternarTela(rect) {
  if (voice.telaIphone) return menuDaTela(rect);
  if (voice.screenStream) return stopScreenShare();
  if (ehIphone()) return dialogoDaTela();
  return screenShareDialog();
}

function dialogoDaTela() {
  if (!voice.channelId) return toast('Entre em uma sala de voz para transmitir.', 'error');
  if (!voice.canStream) return toast('Você não tem permissão para transmitir nesta sala.', 'error');
  if (!appSabeTransmitir()) return openModal({
    title: 'Transmitir tela', size: 'sm',
    body: '<p>Para transmitir, instale a versão nova do NiteGR para iPhone. Baixe no computador e instale com o Sideloadly.</p>',
    actions: [{ label: 'Fechar', kind: 'primary' }]
  });
  const qs = qualidadesDaTela(), livres = qs.filter(q => !q.locked);
  const def = livres.find(q => q.id === safeGet('dgr_tela_q')) || livres[livres.length - 1];
  openModal({
    title: 'Transmitir tela', size: 'md',
    body: `<label class="field"><span>Qualidade</span><select id="ti-q">${qs.map(q => `<option value="${q.id}" ${q.locked ? 'disabled' : ''} ${q.id === def.id ? 'selected' : ''}>${q.label}${q.locked ? ' — com GR' : ''}</option>`).join('')}</select></label>
      <label class="field"><span>Priorizar</span><select id="ti-modo">${STREAM_MODES.filter(([id]) => id !== 'auto').reverse().map(([id, l, d]) => `<option value="${id}" ${id === safeGet('dgr_tela_modo') ? 'selected' : ''}>${l} · ${d}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" id="ti-som" ${safeGet('dgr_tela_som') === '0' ? '' : 'checked'} /> <span>Compartilhar o som do iPhone</span></label>
      <p class="note small">${icon('info', 14)} <span>O iPhone permite no máximo 60 quadros por segundo, na resolução da própria tela. Esse limite é da Apple.</span></p>`,
    actions: [{ label: 'Cancelar' }, {
      label: 'Transmitir', kind: 'primary', fn: (m) => {
        const q = TELA_QUALIDADES.find(x => x.id === m.el.querySelector('#ti-q').value);
        const modo = m.el.querySelector('#ti-modo').value, som = m.el.querySelector('#ti-som').checked;
        safeSet('dgr_tela_q', q.id); safeSet('dgr_tela_modo', modo); safeSet('dgr_tela_som', som ? '1' : '0');
        comecarTela(q, modo, som);
      }
    }]
  });
}

async function comecarTela(q, modo, som) {
  const res = await rpc('tela:preparar', { ...pedidoDaTela(q, modo), som });
  if (!res.ok) return;
  try {
    await window.Capacitor.nativePromise('Tela', 'transmitir', { url: S.serverUrl || location.origin, passe: res.passe });
    toast('Agora toque em “Iniciar Transmissão”. Se a janela não abrir, segure o botão de gravar na Central de Controle e escolha NiteGR.');
  } catch (e) {
    console.warn('tela', e);
    rpc('tela:parar', {}, { silent: true });
  }
}

function menuDaTela(rect) {
  const atual = safeGet('dgr_tela_q'), som = safeGet('dgr_tela_som') !== '0';
  openMenu(rect?.left || 0, Math.max(0, (rect?.top || 0) - 260), [
    { label: 'Parar transmissão', icon: 'monitor-off', fn: () => rpc('tela:parar') },
    { label: 'Compartilhar o som do iPhone', icon: som ? 'check' : 'circle', fn: () => { safeSet('dgr_tela_som', som ? '0' : '1'); rpc('tela:ajustar', { som: !som }); } },
    '-',
    ...qualidadesDaTela().filter(q => !q.locked).map(q => ({ label: q.label, icon: q.id === atual ? 'check' : 'circle', fn: () => { safeSet('dgr_tela_q', q.id); rpc('tela:ajustar', pedidoDaTela(q, safeGet('dgr_tela_modo') || 'smooth')); } }))
  ]);
}

// ---------- quem transmite ----------
function situacaoDaTela({ ativa, motivo, aviso }) {
  if (aviso === 'marca') { if (appSabeTransmitir()) apitoDeTeste(); return; }
  if (aviso === 'memoria') return toast('O iPhone ficou sem memória para essa qualidade. A transmissão continua um pouco menor.', 'error');
  if (aviso === 'voz') {
    if (appSabeTransmitir()) openModal({
      title: 'Transmissão sem som', size: 'sm',
      body: '<p>As vozes da chamada estão entrando no som da transmissão, então o som foi desligado. Se ligar, as pessoas podem ouvir a própria voz de volta.</p>',
      actions: [{ label: 'Deixar sem som' }, { label: 'Ligar o som mesmo assim', kind: 'primary', fn: () => { rpc('tela:ajustar', { som: true }); } }]
    });
    return;
  }
  const estava = voice.telaIphone;
  voice.telaIphone = !!ativa;
  if (ativa && !estava) toast('Você está transmitindo a tela do iPhone.');
  else if (motivo === 'demorou') toast('A transmissão não começou.', 'error');
  else if (motivo === 'caiu') toast('A transmissão caiu.', 'error');
  else if (motivo === 'pedido' || motivo === 'iphone') toast('Transmissão encerrada.');
  renderVoicePanel();
}
// Toca um apito que quase ninguém escuta. Se a extensão ouvir, as vozes da chamada também estão no som.
async function apitoDeTeste() {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  audioEngine.ensureContext();
  const c = audioEngine.ctx, osc = c.createOscillator(), gain = c.createGain();
  osc.frequency.value = 16500; gain.gain.value = 0;
  osc.connect(gain).connect(c.destination);
  osc.start();
  gain.gain.setTargetAtTime(0.015, c.currentTime, 0.02);
  await wait(250);
  await rpc('tela:marca', { ligada: true }, { silent: true });
  await wait(1200);
  await rpc('tela:marca', { ligada: false }, { silent: true });
  gain.gain.setTargetAtTime(0, c.currentTime, 0.02);
  setTimeout(() => { osc.stop(); osc.disconnect(); gain.disconnect(); }, 200);
}

// ---------- quem assiste ----------
function fecharTela(id) {
  const t = telasAssistidas.get(id);
  if (!t) return;
  telasAssistidas.delete(id);
  try { t.pc.close(); } catch {}
  audioEngine.detachStreamAudio(id);
  removeVideoTile(id);
}
const fecharTelas = () => { for (const id of Array.from(telasAssistidas.keys())) fecharTela(id); };

// sem isto o som chega em mono
function somEstereo(sdp) {
  const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1];
  return pt ? sdp.replace(new RegExp(`(a=fmtp:${pt} [^\\r\\n]*)`), (l) => (/;?\bstereo=/.test(l) ? l : `${l};stereo=1`)) : sdp;
}
function abrirTela(id, uid) {
  const pc = new RTCPeerConnection(rtcConfig());
  const t = { pc, uid, fila: Promise.resolve() };
  telasAssistidas.set(id, t);
  pc.onicecandidate = ({ candidate }) => { if (candidate) S.socket.emit('tela:sinal', { id, candidate }); };
  pc.ontrack = ({ track, streams, receiver }) => {
    try { receiver.jitterBufferTarget = 80; } catch {} // uma folga pequena evita engasgos sem atrasar
    const stream = streams[0] || new MediaStream([track]);
    if (track.kind === 'video') renderVideoTile(id, uid, stream);
    else { audioEngine.attachStreamAudio(id, stream); markTileAudio(id); }
  };
  return t;
}
function sinalDaTela({ id, uid, novo, description, candidate }) {
  if (!voice.channelId && !voice.entrando) return;
  if (novo) fecharTela(id);
  const t = telasAssistidas.get(id) || (description?.type === 'offer' ? abrirTela(id, uid) : null);
  if (!t) return;
  // um de cada vez: os caminhos de rede chegam antes de a oferta terminar de entrar
  t.fila = t.fila.then(async () => {
    if (telasAssistidas.get(id) !== t) return;
    if (description) {
      await t.pc.setRemoteDescription(description);
      const resposta = await t.pc.createAnswer();
      await t.pc.setLocalDescription({ type: 'answer', sdp: somEstereo(resposta.sdp) });
      S.socket.emit('tela:sinal', { id, description: { type: 'answer', sdp: t.pc.localDescription.sdp } });
    } else if (candidate) await t.pc.addIceCandidate(candidate);
  }).catch(e => { if (t.pc.signalingState !== 'closed') console.warn('tela', e); });
}

function bindTelaEvents(sock) {
  sock.on('tela:sinal', sinalDaTela);
  sock.on('tela:fim', ({ id }) => fecharTela(id));
  sock.on('tela:situacao', situacaoDaTela);
}
