// Transmissão da tela do iPhone. Quem captura a tela no iPhone é um programa à parte (a "extensão de
// transmissão"), que não tem a conta da pessoa. O app pede um passe aqui e entrega para ela; com o passe,
// a extensão entra em /tela e manda vídeo e som direto para cada pessoa da sala.
const crypto = require('crypto');

const PASSE_MS = 3 * 60000;   // tempo para começar depois de tocar em Transmitir
const VOLTA_MS = 45000;       // queda curta (do Wi-Fi para o 4G, por exemplo) não encerra
const texto = (v, n) => String(v ?? '').slice(0, n);

// só passa adiante o que uma negociação de vídeo precisa ter
function limparSinal(data) {
  const out = {};
  if (data?.description && ['offer', 'answer'].includes(data.description.type)) out.description = { type: data.description.type, sdp: texto(data.description.sdp, 200000) };
  if (data?.candidate && typeof data.candidate === 'object') {
    const c = data.candidate;
    out.candidate = { candidate: texto(c.candidate, 1000), sdpMid: c.sdpMid == null ? null : texto(c.sdpMid, 40), sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null, usernameFragment: c.usernameFragment == null ? undefined : texto(c.usernameFragment, 300) };
  }
  return out;
}

function criar({ io, voiceRooms, iceServersFor, emitToUser, broadcastVoice, prazoVolta = VOLTA_MS }) {
  const telas = new Map(); // passe -> {id, uid, canal, sock, ativa, quem, timer, qualidade, modo, som}
  const de = (uid, canal) => Array.from(telas.values()).find(t => t.uid === uid && (!canal || t.canal === canal)) || null;
  const aoVivo = (uid, canal) => !!de(uid, canal)?.ativa;
  const situacao = (t, extra = {}) => emitToUser(t.uid, 'tela:situacao', { id: t.id, canal: t.canal, ativa: t.ativa, ...extra });
  // quem está na sala, menos quem transmite
  const publico = (t) => Array.from(voiceRooms.get(t.canal)?.entries() || []).filter(([, s]) => s.uid !== t.uid).map(([sid]) => sid);

  function encerrar(t, motivo = 'fim') {
    if (telas.get(t.passe) !== t) return;
    telas.delete(t.passe);
    clearTimeout(t.timer);
    clearTimeout(t.semDono);
    const estava = t.ativa;
    t.ativa = false;
    if (t.sock) { t.sock.emit('parar', { motivo }); const s = t.sock; setTimeout(() => s.disconnect(true), 1500).unref(); }
    for (const sid of publico(t)) io.to(sid).emit('tela:fim', { id: t.id });
    situacao(t, { motivo });
    if (estava) broadcastVoice(t.canal);
  }

  function preparar({ uid, canal, qualidade, modo, som }) {
    const antiga = de(uid);
    if (antiga) encerrar(antiga, 'outra');
    const t = { passe: crypto.randomBytes(24).toString('base64url'), id: crypto.randomBytes(9).toString('base64url'), uid, canal, qualidade, modo, som, sock: null, ativa: false, quem: '', timer: null, semDono: null };
    t.timer = setTimeout(() => encerrar(t, 'demorou'), PASSE_MS);
    telas.set(t.passe, t);
    return t;
  }
  function ajustar(uid, mudanca) {
    const t = de(uid);
    if (!t) return false;
    Object.assign(t, mudanca);
    t.sock?.emit('ajuste', { qualidade: t.qualidade, modo: t.modo, som: t.som, ...(mudanca.som ? { forcar: true } : {}) });
    return true;
  }

  // chamado sempre que a lista de uma sala muda
  function salaMudou(canal) {
    for (const t of telas.values()) {
      if (t.canal !== canal) continue;
      const temDono = Array.from(voiceRooms.get(canal)?.values() || []).some(s => s.uid === t.uid);
      if (temDono) { clearTimeout(t.semDono); t.semDono = null; }
      else t.semDono ||= setTimeout(() => encerrar(t, 'caiu'), prazoVolta);
      const quem = publico(t);
      if (t.ativa && quem.join() !== t.quem) { t.quem = quem.join(); t.sock?.emit('quem', { quem }); }
    }
  }

  const nsp = io.of('/tela');
  nsp.use((sock, next) => {
    const t = telas.get(texto(sock.handshake.auth?.passe, 60));
    if (!t) return next(new Error('Abra o NiteGR, entre na chamada e toque em Transmitir tela.'));
    sock.data.tela = t;
    next();
  });
  nsp.on('connection', (sock) => {
    const t = sock.data.tela;
    if (telas.get(t.passe) !== t) return sock.disconnect(true);
    clearTimeout(t.timer);
    const antigo = t.sock, volta = t.ativa;
    t.sock = sock;
    if (antigo && antigo !== sock) antigo.disconnect(true);
    t.ativa = true;
    const quem = publico(t);
    t.quem = quem.join();
    sock.emit('inicio', { id: t.id, quem, iceServers: iceServersFor(t.uid), qualidade: t.qualidade, modo: t.modo, som: t.som });
    if (!volta) { situacao(t); broadcastVoice(t.canal); }

    let cota = 0, desde = Date.now();
    const pode = () => { if (Date.now() - desde > 10000) { cota = 0; desde = Date.now(); } return ++cota <= 1500; };
    sock.on('sinal', (data) => {
      const para = texto(data?.para, 40);
      if (t.sock !== sock || !pode() || !publico(t).includes(para)) return;
      io.to(para).emit('tela:sinal', { id: t.id, uid: t.uid, novo: !!data.novo, ...limparSinal(data) });
    });
    // a extensão pede o apito de teste, ou conta que as vozes da chamada estão entrando no som
    sock.on('aviso', (data) => { if (t.sock === sock && pode()) situacao(t, { aviso: texto(data?.tipo, 20) }); });
    sock.on('fim', () => { if (t.sock === sock) encerrar(t, 'iphone'); });
    sock.on('disconnect', () => {
      if (t.sock !== sock) return;
      t.sock = null;
      clearTimeout(t.timer);
      t.timer = setTimeout(() => encerrar(t, 'caiu'), prazoVolta);
    });
  });

  // resposta de quem assiste
  function responder(sid, uid, data) {
    const t = Array.from(telas.values()).find(x => x.id === data.id);
    if (t?.ativa && uid !== t.uid && publico(t).includes(sid)) t.sock?.emit('sinal', { de: sid, ...limparSinal(data) });
  }
  const marca = (uid, ligada) => de(uid)?.sock?.emit('marca', { ligada: !!ligada });
  const parar = (uid, canal, motivo) => { const t = de(uid, canal); if (t) encerrar(t, motivo); };

  return { preparar, ajustar, salaMudou, responder, marca, parar, aoVivo, limparSinal };
}
module.exports = { criar };
