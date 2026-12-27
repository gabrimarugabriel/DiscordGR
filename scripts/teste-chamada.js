// Teste de chamada de verdade: sobe um servidor só para isto, abre dois navegadores sem janela
// (cada um com sua conta e um microfone falso que apita) e confere pelo getStats que o som chega.
//   node scripts/teste-chamada.js            -> tudo
//   node scripts/teste-chamada.js sala tela  -> só as partes que tiverem esse nome
// Opcionais: NITEGR_NAVEGADOR (caminho do Edge/Chrome), NITEGR_TESTE_PORTA, NITEGR_FOTOS (pasta para fotos da tela).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-chamada-'));
const PORT = Number(process.env.NITEGR_TESTE_PORTA) || 3750;
const URL = `http://127.0.0.1:${PORT}`;
const SENHA = 'SenhaForte123';
const FOTOS = process.env.NITEGR_FOTOS || '';
const partes = process.argv.slice(2);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};
const navegador = [process.env.NITEGR_NAVEGADOR,
  ...['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].flatMap(v => process.env[v] ? [
    path.join(process.env[v], 'Microsoft/Edge/Application/msedge.exe'), path.join(process.env[v], 'Google/Chrome/Application/chrome.exe')] : []),
  '/usr/bin/chromium', '/usr/bin/google-chrome'].find(f => f && fs.existsSync(f));

function ver(nome, certo, detalhe = '') {
  checks[nome] = !!certo;
  console.log(`${certo ? '  ok  ' : 'FALHOU'} ${nome}${detalhe !== '' ? '  (' + detalhe + ')' : ''}`);
}

let servidor = null;
async function ligarServidor() {
  servidor = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), NITEGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'up'), NITEGR_TOQUE_S: '6', NITEGR_QUEDA_S: '8' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  servidor.out = '';
  for (const s of [servidor.stdout, servidor.stderr]) s.on('data', c => { servidor.out += c; });
  for (let i = 0; i < 250; i++) {
    try { if ((await fetch(URL + '/api/health')).ok) return; } catch {}
    if (servidor.exitCode !== null) break;
    await wait(150);
  }
  throw new Error('servidor não subiu: ' + servidor.out.slice(-800));
}
const desligarServidor = () => new Promise(r => { if (!servidor || servidor.exitCode !== null) return r(); servidor.once('exit', r); servidor.kill('SIGKILL'); });

const chamar = (s, ev, d = {}) => new Promise(r => s.emit(ev, d, r));
async function conta(nome) {
  const s = io(URL, { transports: ['websocket'], auth: { device: 'conta-' + Math.random().toString(36).slice(2, 12) } });
  await new Promise((res, rej) => { s.once('connect', res); s.once('connect_error', rej); });
  let r = null;
  s.on('connect', () => { if (r?.token) s.emit('auth:resume', { token: r.token }, () => {}); });
  do { r = await chamar(s, 'auth:register', { displayName: nome, passwordMode: 'fixed', password: SENHA }); if (!r.ok) await wait(2100); } while (!r.ok && /Aguarde|rápido/.test(r.error));
  if (!r.ok) throw new Error(r.error);
  await chamar(s, 'auth:resume', { token: r.token });
  return { s, id: r.id, token: r.token, nome };
}

// Um navegador = uma pessoa, com pasta de dados própria.
async function abrir(c, { iphone = false } = {}) {
  const perfil = fs.mkdtempSync(path.join(DIR, 'nav-'));
  const proc = spawn(navegador, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--no-first-run', '--inprivate', '--incognito', '--disable-sync', '--no-default-browser-check', '--disable-features=msImplicitSignin',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--mute-audio',
    iphone ? '--window-size=393,852' : '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
  const arq = path.join(perfil, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(arq); i++) await wait(100);
  const porta = fs.readFileSync(arq, 'utf8').split('\n')[0].trim();
  const pagina = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const espera = new Map(), erros = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { espera.get(m.id)?.(m); espera.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') erros.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) erros.push(m.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise(r => { espera.set(++seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });
  const run = async (expression) => {
    const { result, error } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (error) throw new Error(`${c.nome}: ${error.message}\n${expression.slice(0, 200)}`);
    if (result.exceptionDetails) throw new Error(`${c.nome}: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}\n${expression.slice(0, 200)}`);
    return result.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  if (iphone) await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
  // Conta todas as conexões abertas e troca a captura de tela por um desenho: nada da tela real é lido.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.protocol.startsWith('http')) {
      localStorage.setItem('dgr_token', ${JSON.stringify(c.token)});
      localStorage.setItem('dgr_idioma', 'pt');
      localStorage.setItem('dgr_welcomed_${c.id}', '1');
      ${iphone ? "localStorage.setItem('dgr_iphone', '1');" : ''}
    }
    window.__pcs = [];
    window.RTCPeerConnection = class extends RTCPeerConnection { constructor(...a) { super(...a); window.__pcs.push(this); } };
    ${iphone ? 'delete MediaDevices.prototype.getDisplayMedia;' : `MediaDevices.prototype.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360;
      const g = c.getContext('2d'); let n = 0;
      setInterval(() => { g.fillStyle = 'hsl(' + (n += 7) % 360 + ' 60% 50%)'; g.fillRect(0, 0, 640, 360); }, 40);
      const s = c.captureStream(25), v = s.getVideoTracks()[0], gs = v.getSettings.bind(v);
      v.getSettings = () => ({ ...gs(), displaySurface: 'browser' });
      const ctx = new AudioContext(), o = ctx.createOscillator(), d = ctx.createMediaStreamDestination();
      o.connect(d); o.start(); s.addTrack(d.stream.getAudioTracks()[0]);
      return s;
    };`}` });
  const p = {
    ...c, run, send, erros, proc,
    ate: async (expressao, ms = 15000) => {
      const fim = Date.now() + ms;
      for (;;) { if (await run(`!!(${expressao})`)) return true; if (Date.now() > fim) return false; await wait(120); }
    },
    // soma do que chegou e saiu em todas as conexões abertas agora
    trafego: () => run(`(async () => {
      const t = { conexoes: 0, estado: [], audioIn: 0, audioOut: 0, videoIn: 0, quadros: 0 };
      for (const peer of voice.peers.values()) {
        t.conexoes++; t.estado.push(peer.pc.connectionState);
        (await peer.pc.getStats()).forEach(r => {
          if (r.type === 'inbound-rtp' && r.kind === 'audio') { t.audioIn += r.bytesReceived; }
          if (r.type === 'outbound-rtp' && r.kind === 'audio') t.audioOut += r.bytesSent;
          if (r.type === 'inbound-rtp' && r.kind === 'video') { t.videoIn += r.bytesReceived; t.quadros += r.framesDecoded || 0; }
        });
      }
      return t;
    })()`),
    foto: async (nome) => {
      if (!FOTOS) return;
      const { result } = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(FOTOS, { recursive: true });
      fs.writeFileSync(path.join(FOTOS, nome + '.png'), Buffer.from(result.data, 'base64'));
    },
    fechar: async () => { try { await Promise.race([send('Browser.close'), wait(1500)]); ws.close(); } catch {} if (proc.exitCode === null) proc.kill(); }
  };
  await send('Page.navigate', { url: URL });
  if (!await p.ate('typeof S !== "undefined" && S.ready', 20000)) throw new Error(c.nome + ' não entrou: ' + erros.join(' | '));
  return p;
}

// Volume mais alto que saiu do programa para as caixas de som (depois de mudo, volume e tudo mais).
const ouvido = (ms) => `(async () => {
  const c = audioEngine.ctx, an = c.createAnalyser(), v = new Float32Array(2048); let pico = 0;
  an.fftSize = 2048; audioEngine.masterGain.connect(an);
  const fim = Date.now() + ${ms};
  while (Date.now() < fim) { an.getFloatTimeDomainData(v); for (const x of v) pico = Math.max(pico, Math.abs(x)); await new Promise(r => setTimeout(r, 30)); }
  audioEngine.masterGain.disconnect(an);
  return pico;
})()`;
// o que passou nos dois sentidos durante alguns segundos
// Os dois microfones falsos apitam juntos e o cancelador de eco apaga um deles: aqui ele fica desligado.
const SEM_FILTRO = 'micConstraints = () => ({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })';
async function medir(a, b, ms = 2500) {
  const [a0, b0] = await Promise.all([a.trafego(), b.trafego()]);
  const [pa, pb] = await Promise.all([a.run(ouvido(ms)), b.run(ouvido(ms))]);
  const [a1, b1] = await Promise.all([a.trafego(), b.trafego()]);
  const d = (x, y) => Object.fromEntries(['audioIn', 'audioOut', 'videoIn', 'quadros'].map(k => [k, y[k] - x[k]]));
  return { a: { ...d(a0, a1), som: pa }, b: { ...d(b0, b1), som: pb }, estado: [...a1.estado, ...b1.estado], conexoes: [a1.conexoes, b1.conexoes] };
}
const SOM = 1200; // bytes em 2,5 s: calado passa uns 400, apitando passa de 2000
const OUVE = 0.01, MUDO = 0.0005;
const doisLados = (m) => m.a.audioIn > SOM && m.b.audioIn > SOM && m.a.som > OUVE && m.b.som > OUVE;
const resumo = (m) => `volume ouvido ${m.a.som.toFixed(3)}/${m.b.som.toFixed(3)}; chegou em A ${m.a.audioIn} B, em B ${m.b.audioIn} B; ${m.estado.join(',')}`;

(async () => {
  if (!navegador) throw new Error('não achei Edge nem Chrome. Informe o caminho em NITEGR_NAVEGADOR.');
  let a = null, b = null, z = null;
  const quero = (n) => !partes.length || partes.includes(n);
  try {
    await ligarServidor();
    console.log('criando contas (uma a cada 8 s)...');
    const contas = [];
    for (const nome of ['Dona', 'Ana', 'Beto', 'Caio', 'Duda', 'Edu']) contas.push(await conta(nome));
    const [, , , caio, duda, edu] = contas;
    for (const [x, y] of [[caio, duda], [duda, edu]]) { await chamar(x.s, 'friends:request', { id: y.id }); await chamar(y.s, 'friends:accept', { id: x.id }); }
    // no servidor de suporte só fala quem aceitou as regras
    for (const c of contas) await chamar(c.s, 'rules:accept', {});
    for (const c of contas.slice(0, 5)) c.s.close();
    [a, b] = await Promise.all([abrir(caio), abrir(duda)]);
    for (const p of [a, b]) await p.run(SEM_FILTRO);
    const SALA = await a.run(`S.servers.flatMap(s => s.channels).find(c => c.type === 'voice' && c.name === 'Atendimento por voz').id`);
    const entrar = (p) => p.run(`joinVoice('${SALA}')`);
    const ligados = (p, n = 1) => p.ate(`voice.channelId && voice.peers.size === ${n} && [...voice.peers.values()].every(x => x.pc.connectionState === 'connected')`);

    if (quero('sala')) {
      console.log('\nsala de voz');
      await entrar(a); await entrar(b);
      ver('sala: os dois se conectam', await ligados(a) && await ligados(b));
      let m = await medir(a, b);
      ver('sala: som nos dois sentidos', doisLados(m), resumo(m));
      ver('sala: quem fala acende para o outro', await a.ate(`audioEngine.lastSpeaking.includes('${duda.id}')`, 5000) && await b.ate(`audioEngine.lastSpeaking.includes('${caio.id}')`, 5000));

      await a.run('toggleMute()'); await wait(700);
      m = await medir(a, b);
      ver('mudo: A para de ser ouvido, B continua', m.b.som < MUDO && m.a.audioIn > SOM && m.a.som > OUVE, resumo(m));
      ver('mudo: B vê que A está mudo', await b.run(`S.voiceStates['${SALA}'].find(u => u.uid === '${caio.id}').muted`));
      await a.run('toggleMute()'); await wait(700);
      m = await medir(a, b);
      ver('mudo: volta a ser ouvido', doisLados(m));

      await b.run('toggleDeafen()'); await wait(700);
      m = await medir(a, b);
      ver('sem áudio: B não ouve nem fala', m.a.som < MUDO && m.b.som < MUDO, resumo(m));
      await b.run('toggleDeafen()'); await wait(500);
      ver('sem áudio: volta ao normal', await b.run('audioEngine.masterGain.gain.value > 0 && !voice.muted'));

      await b.run('leaveVoice()');
      ver('sair: A fica sozinho', await a.ate('voice.peers.size === 0', 4000) && await b.run('!voice.localStream && !voice.peers.size'));
      await entrar(b); await ligados(a); await ligados(b);
      m = await medir(a, b);
      ver('voltar: som nos dois sentidos', doisLados(m), resumo(m));
    }

    if (quero('tela')) {
      console.log('\ntransmissão de tela');
      await entrar(a); await entrar(b); await ligados(a); await ligados(b);
      await a.run(`startScreenShare({ quality: QUALITIES[0], audio: true })`);
      ver('tela: o vídeo aparece para B', await b.ate(`document.querySelector('#stage-grid .tile video')?.videoWidth > 0 || [...document.querySelectorAll('#stage-grid video')].some(v => v.srcObject?.getVideoTracks().length)`));
      let m = await medir(a, b);
      ver('tela: quadros chegando', m.b.quadros > 15, `${m.b.quadros} quadros, ${m.b.videoIn} B`);
      ver('tela: som da tela em canal separado', await b.run('audioEngine.streamNodes.size === 1 && audioEngine.peerNodes.size === 1'));
      ver('tela: a voz continua nos dois sentidos', m.a.som > OUVE && m.b.som > OUVE);
      // os dois transmitindo ao mesmo tempo: as duas pontas negociam juntas
      await b.run(`startScreenShare({ quality: QUALITIES[0], audio: true })`);
      m = (await wait(1500), await medir(a, b));
      ver('tela: os dois transmitindo juntos', m.a.quadros > 15 && m.b.quadros > 15, `${m.a.quadros} e ${m.b.quadros} quadros`);
      await a.run('stopScreenShare()'); await b.run('stopScreenShare()');
      ver('tela: parar tira o vídeo do outro', await b.ate(`!document.querySelector('#stage-grid .tile')`, 4000) && await a.ate(`!document.querySelector('#stage-grid .tile')`, 4000));
    }

    if (quero('camera')) {
      console.log('\ncâmera');
      await entrar(a); await entrar(b); await ligados(a); await ligados(b);
      const vendo = (p, q = '.tile.camera:not(#tile-cam-local)') => p.ate(`document.querySelector('#stage-grid ${q} video')?.videoWidth > 0`);
      await a.run('alternarCamera()');
      ver('câmera: B vê A, com o nome certo', await vendo(b) && await b.run(`document.querySelector('.tile.camera').dataset.uid === '${caio.id}'`));
      ver('câmera: A se vê espelhado', await vendo(a, '#tile-cam-local.espelho'));
      ver('câmera: B sabe pela lista da sala', await b.run(`S.voiceStates['${SALA}'].find(u => u.uid === '${caio.id}').camera`));
      await b.run('alternarCamera()');
      ver('câmera: os dois se veem', await vendo(a) && await vendo(b));
      let m = await medir(a, b);
      ver('câmera: imagem e voz nos dois sentidos', doisLados(m) && m.a.quadros > 15 && m.b.quadros > 15, `${m.a.quadros} e ${m.b.quadros} quadros`);
      await a.run(`startScreenShare({ quality: QUALITIES[0], audio: false })`);
      ver('câmera e tela juntas, sem trocar uma pela outra', await vendo(b, '.tile:not(.camera)') && await vendo(b) && await b.run(`document.querySelectorAll('#stage-grid .tile').length === 3`));
      await b.foto('cameras');
      await a.run('stopScreenShare()');
      ver('parar a tela deixa a câmera', await b.ate(`document.querySelectorAll('#stage-grid .tile').length === 2`, 4000) && await vendo(b));
      await a.run('virarCamera()'); m = await medir(a, b, 1500);
      ver('câmera: virar não interrompe', m.b.quadros > 8 && await vendo(b), `${m.b.quadros} quadros`);
      await a.run('desligarCamera()');
      ver('câmera: desligar tira a imagem e apaga a luz', await b.ate(`!document.querySelector('#stage-grid .tile.camera:not(#tile-cam-local)')`, 4000) && await a.run('!camera.minha'));
      await a.run('alternarCamera()');
      ver('câmera: liga de novo', await vendo(b));
      await b.run('leaveVoice()'); await wait(500); await entrar(b); await ligados(b);
      ver('câmera: quem chega depois já vê', await vendo(b));
      await b.run('alternarCamera()'); await vendo(a);
      await b.run('void S.socket.io.engine.close()');
      ver('câmera: volta depois de uma queda', await b.ate(`voice.channelId === '${SALA}' && camera.minha && !camera.guardada`, 15000) && await ligados(b) && await vendo(a) && await vendo(b));
      const tocando = (p, quem) => p.ate(`(() => { const s = audioEngine.tocando.get('${caio.id}'); return !!s && s.src.includes('${quem}') && s.currentTime > 0.05; })()`, 5000);
      await a.run(`rpc('voice:soundboard', { soundId: 'sound-free' })`);
      ver('sons: a corneta toca para o outro', await tocando(b, 'corneta.mp3'));
      await wait(3200);
      await a.run(`fetch('/sons/batidao.mp3').then(r => r.blob()).then(f => guardarMeuSom(new File([f], 'Minha música.mp3'), document.querySelector('#vp-sound').getBoundingClientRect()))`);
      ver('sons: o meu aparece na lista', await a.ate(`document.querySelector('.sb-meu span')?.textContent === 'Minha música'`, 5000));
      await a.foto('meus-sons');
      await a.run(`document.querySelector('.sb-meu .sb-item').click()`);
      ver('sons: o meu toca para o outro', await tocando(b, '/uploads/'));
      await a.run(`document.querySelector('[data-act="som-parar"]').click()`);
      ver('sons: parar vale para todos', await b.ate('audioEngine.tocando.size === 0', 3000));
      await a.run('closePop()');
      await a.run('leaveVoice()'); await b.run('leaveVoice()');
      ver('câmera: sair fecha tudo', await a.run('!camera.minha && !camera.fluxos.size && !document.querySelector("#stage-grid .tile")'));
    }

    if (quero('queda')) {
      console.log('\nquedas e conexões difíceis');
      await entrar(a); await entrar(b); await ligados(a); await ligados(b);
      // os dois refazem o caminho ao mesmo tempo, várias vezes: as ofertas se cruzam
      for (let i = 0; i < 6; i++) { await Promise.all([a, b].map(p => p.run('for (const x of voice.peers.values()) x.pc.restartIce()'))); await wait(150); }
      await wait(1500);
      let m = await medir(a, b);
      ver('ofertas cruzadas: ninguém perde o som', doisLados(m) && await a.run(`[...voice.peers.values()][0].pc.signalingState === 'stable'`), resumo(m));

      // a conexão com o servidor cai de repente em B, com a tela sendo transmitida
      await b.run(`startScreenShare({ quality: QUALITIES[0], audio: false })`);
      const antes = await b.run('S.socket.id');
      await b.run('void S.socket.io.engine.close()');
      ver('queda: B avisa que está reconectando', await b.ate(`document.querySelector('#voice-panel').textContent.includes('Reconectando')`, 3000));
      ver('queda: B volta sozinho para a sala', await b.ate(`voice.channelId === '${SALA}' && S.socket.id !== '${antes}'`, 12000) && await ligados(b) && await ligados(a));
      m = await medir(a, b);
      ver('queda: som nos dois sentidos de novo', doisLados(m), resumo(m));
      ver('queda: a transmissão de B continua', m.a.quadros > 15, `${m.a.quadros} quadros`);
      await b.run('stopScreenShare()');

      // o servidor reinicia (acontece a cada atualização)
      await desligarServidor(); await wait(1500); await ligarServidor();
      ver('servidor reiniciou: os dois voltam sozinhos', await a.ate(`voice.channelId === '${SALA}'`, 25000) && await b.ate(`voice.channelId === '${SALA}'`, 25000) && await ligados(a) && await ligados(b));
      m = await medir(a, b);
      ver('servidor reiniciou: som nos dois sentidos', doisLados(m), resumo(m));

      // entrou sem microfone e abre depois
      await b.run('leaveVoice()'); await wait(300);
      await b.run(`window.__gum = MediaDevices.prototype.getUserMedia; MediaDevices.prototype.getUserMedia = async () => { throw new DOMException('não', 'NotAllowedError'); }; joinVoice('${SALA}')`);
      await ligados(b); await wait(700); m = await medir(a, b);
      ver('sem microfone: B ouve A e aparece mudo', m.b.som > OUVE && m.a.som < MUDO && await a.run(`S.voiceStates['${SALA}'].find(u => u.uid === '${duda.id}').muted`), resumo(m));
      await b.run(`MediaDevices.prototype.getUserMedia = window.__gum; document.querySelector('[data-voz=mic]').click()`);
      await b.ate('voice.localStream', 4000); await wait(800);
      m = await medir(a, b);
      ver('sem microfone: abrir depois faz A ouvir', doisLados(m), resumo(m));

      // volume por pessoa e bloqueio no meio da conversa
      await a.run(`audioEngine.setPeerVolume('${duda.id}', 0)`); m = await medir(a, b, 1500);
      ver('volume da pessoa em zero cala só ela', m.a.som < MUDO && m.b.som > OUVE, resumo(m));
      ver('volume em zero: o aviso de fala continua', await a.ate(`audioEngine.speaking.has('${duda.id}')`, 3000));
      await a.run(`audioEngine.setPeerVolume('${duda.id}', 1)`);

      // rede que não deixa ligar direto (só aceita TURN e não há TURN)
      await b.run('leaveVoice()');
      await Promise.all([a, b].map(p => p.run(`window.__rtc = rtcConfig; rtcConfig = () => ({ iceServers: [], iceTransportPolicy: 'relay' })`)));
      await entrar(b);
      ver('rede fechada: B recebe a explicação', await b.ate(`document.querySelector('#voice-panel').textContent.includes('bloqueia chamadas diretas')`, 40000));
      await b.foto('rede-fechada');
      await Promise.all([a, b].map(p => p.run('rtcConfig = window.__rtc')));
      ver('rede fechada: conecta sozinho quando a rede deixa', await b.ate(`[...voice.peers.values()].every(x => x.pc.connectionState === 'connected')`, 45000) && await b.run(`!document.querySelector('#voice-panel').textContent.includes('bloqueia')`));
      await a.run('leaveVoice()'); await b.run('leaveVoice()');
    }

    if (quero('ligacao')) {
      console.log('\nligação privada');
      const dm = `dm:${caio.id}:${duda.id}`;
      const ligar = (p, uid) => p.run(`openDM('${uid}'); new Promise(r => setTimeout(r, 600)).then(() => { document.querySelector('#topbar [data-act=call]').click(); })`);
      const tocando = (p) => p.ate(`chamada.atual?.fase === 'tocando' && document.querySelector('#chamada [data-ch=atender]')`, 6000);
      const parado = (p) => p.ate('!chamada.atual && !document.querySelector("#chamada") && !voice.channelId && !voice.localStream', 6000);
      const avisos = (p) => p.run(`(async () => { const r = await rpc('channel:open', { channelId: '${dm}' }); return r.messages.filter(m => m.isSystem).map(m => m.content); })()`);

      await ligar(a, duda.id);
      ver('ligar: toca em B', await tocando(b));
      await wait(400); await a.foto('chamando'); await b.foto('tocando');
      await b.run(`document.querySelector('[data-ch=atender]').click()`);
      ver('atender: os dois se conectam', await ligados(a) && await ligados(b) && await a.run(`voice.channelId === '${dm}'`));
      let m = await medir(a, b);
      ver('atender: som nos dois sentidos', doisLados(m), resumo(m));
      ver('relógio da ligação anda', await a.ate(`/^00:0[2-9]/.test(document.querySelector('#voice-panel [data-tempo]')?.textContent)`, 5000));
      await a.run('abrirChamada()'); await wait(300); await a.foto('em-ligacao'); await a.run('minimizarChamada()'); await wait(300); await a.foto('em-ligacao-painel');

      await a.run(`startScreenShare({ quality: QUALITIES[0], audio: false })`);
      m = (await wait(1200), await medir(a, b));
      ver('ligação: tela compartilhada chega', m.b.quadros > 15, `${m.b.quadros} quadros`);
      await a.run('stopScreenShare()');

      await b.run('void S.socket.io.engine.close()');
      ver('queda na ligação: volta sozinha', await b.ate(`voice.channelId === '${dm}'`, 7500) && await ligados(b) && await ligados(a));
      m = await medir(a, b);
      ver('queda na ligação: som de novo', doisLados(m), resumo(m));

      const ocupado = await chamar(edu.s, 'call:start', { id: duda.id });
      ver('ocupado: terceiro não toca', ocupado.ok && ocupado.motivo === 'ocupado' && await b.run(`voice.channelId === '${dm}'`));
      const penetra = await chamar(edu.s, 'voice:join', { channelId: dm });
      ver('terceiro não entra na ligação', !penetra.ok, penetra.error);

      await b.run(`document.querySelector('#vp-leave').click()`);
      ver('desligar: acaba para os dois', await parado(a) && await parado(b));
      ver('desligar: fica o aviso com a duração', (await avisos(a)).some(t => t.startsWith('Ligação encerrada')));

      await ligar(b, caio.id); await tocando(a);
      await a.run(`document.querySelector('[data-ch=recusar]').click()`);
      ver('recusar: para nos dois', await parado(a) && await parado(b));

      const perdidas = async () => (await avisos(b)).filter(t => t.startsWith('Ligação perdida')).length;
      const n0 = await perdidas();
      await ligar(a, duda.id); await tocando(b);
      await a.run(`document.querySelector('[data-ch=desligar]').click()`);
      ver('cancelar: para nos dois e vira ligação perdida', await parado(a) && await parado(b) && await perdidas() === n0 + 1);

      await wait(1500);
      await ligar(a, duda.id); await tocando(b);
      ver('ninguém atende: para sozinho e avisa', await a.ate('!chamada.atual', 9000) && await parado(b) && await perdidas() === n0 + 2);

      await b.run(`rpc('profile:update', { status: 'dnd' })`); await wait(300);
      await ligar(a, duda.id); await wait(900);
      ver('não perturbe: não toca e deixa aviso', await b.run('!chamada.atual') && await parado(a) && await perdidas() === n0 + 3);
      await b.run(`rpc('profile:update', { status: 'online' })`);

      // os dois apertam ligar juntos
      await a.run('ligarPara("' + duda.id + '")').catch(() => {});
      await wait(200);
      ver('ligar de volta enquanto toca vira a mesma ligação', (await chamar(edu.s, 'call:hangup', { id: await a.run('chamada.atual.id') }), await b.run(`(fimDaChamada(), ligarPara('${caio.id}'), true)`)) && await ligados(a) && await ligados(b));
      await a.run('desligarChamada()'); await parado(a); await parado(b);

      // regras conferidas direto no servidor
      await wait(10000); // limite de ritmo
      const so = async (id) => chamar(edu.s, 'call:start', { id });
      ver('servidor: só amigos', !(await so(contas[4 - 1].id)).ok && !(await so('99999')).ok && !(await so(edu.id)).ok && !(await so({})).ok);
      await b.run(`rpc('user:block', { id: '${edu.id}' })`);
      const blo = await so(duda.id);
      ver('servidor: bloqueado não liga', !blo.ok && !/bloque/i.test(blo.error), blo.error);
      ver('servidor: aceitar ligação inventada falha', !(await chamar(edu.s, 'call:accept', { id: 'lig-x' })).ok && !(await chamar(edu.s, 'call:accept', null)).ok);
      ver('servidor: conversa sem ligação não vira sala', !(await a.run(`rpc('voice:join', { channelId: '${dm}' }, { silent: true })`)).ok);
      let r, vezes = 0;
      do { r = await a.run(`rpc('call:start', { id: '${duda.id}' }, { silent: true })`); if (r.ligacao) { vezes++; await a.run(`rpc('call:hangup', { id: '${r.ligacao.id}' })`); } } while (r.ok && vezes < 9);
      ver('servidor: insistir demais é barrado', !r.ok && vezes <= 5, `${vezes} e ${r.error}`);
    }

    if (quero('iphone')) {
      console.log('\ntela de iPhone (medidas e telas do iPhone, mas o motor continua sendo o do Edge)');
      await a.fechar(); a = null;
      z = await abrir(caio, { iphone: true });
      await z.run(`localStorage.setItem('dgr_som_direto', '1'); location.reload()`).catch(() => {});
      await wait(1500); await z.ate('typeof S !== "undefined" && S.ready');
      await z.run(SEM_FILTRO);
      if (await b.run('!!voice.channelId')) await b.run('leaveVoice()');
      await wait(600);
      await b.run(`(ligarPara('${caio.id}'), true)`);
      ver('iphone: toca', await z.ate(`chamada.atual?.fase === 'tocando'`, 6000));
      await wait(500); await z.foto('iphone-tocando');
      await z.run(`document.querySelector('[data-ch=atender]').click()`);
      ver('iphone: conecta', await ligados(z) && await ligados(b));
      await wait(1200); await z.foto('iphone-em-ligacao');
      await z.run(`document.querySelector('[data-ch=tela]').click()`);
      ver('iphone: sem o app novo, explica como instalar', await z.ate(`/Sideloadly/.test(document.querySelector('.modal')?.textContent || '')`, 3000));
      await z.run(`document.querySelector('.modal button.primary').click()`); await wait(300);
      // Faz o papel da extensão do app (mobile/ios/App/Tela): mesma conversa com o servidor, com um desenho no lugar da tela.
      await z.run(`window.Capacitor = { PluginHeaders: [{ name: 'Tela' }], nativePromise: async (nome, metodo, d) => {
        if (nome !== 'Tela') return;
        window.__pedido = d;
        const c = document.createElement('canvas'); c.width = 1290; c.height = 2796;
        const g = c.getContext('2d'); let n = 0;
        window.__desenho = setInterval(() => { g.fillStyle = 'hsl(' + (n += 7) % 360 + ' 60% 50%)'; g.fillRect(0, 0, 1290, 2796); }, 16);
        const midia = c.captureStream(60), ctx = new AudioContext(), o = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
        o.connect(dest); o.start(); midia.addTrack(dest.stream.getAudioTracks()[0]);
        const s = window.__ext = io(d.url + '/tela', { transports: ['websocket'], forceNew: true, auth: { passe: d.passe } }), pcs = window.__extPcs = {};
        s.eventos = []; s.onAny((e, x) => s.eventos.push([e, x]));
        const abrir = async (id) => {
          const pc = pcs[id] = new RTCPeerConnection();
          pc.onicecandidate = ({ candidate }) => { if (candidate) s.emit('sinal', { para: id, candidate: candidate.toJSON() }); };
          for (const t of midia.getTracks()) pc.addTransceiver(t, { direction: 'sendonly', streams: [midia] });
          await pc.setLocalDescription();
          s.emit('sinal', { para: id, novo: true, description: pc.localDescription.toJSON() });
        };
        const quem = (l) => { for (const id of Object.keys(pcs)) if (!l.includes(id)) { pcs[id].close(); delete pcs[id]; } l.filter(id => !pcs[id]).forEach(abrir); };
        s.on('inicio', (x) => { quem(x.quem); s.emit('aviso', { tipo: 'marca' }); }); s.on('quem', (x) => quem(x.quem));
        s.on('sinal', async (x) => { const pc = pcs[x.de]; if (!pc) return; if (x.description) { window.__resposta = x.description.sdp; await pc.setRemoteDescription(x.description); } else if (x.candidate) pc.addIceCandidate(x.candidate).catch(() => {}); });
        s.on('parar', () => { clearInterval(window.__desenho); quem([]); });
      } }; true`);
      await z.run('abrirChamada()'); await wait(400);
      await z.run(`document.querySelector('[data-ch=tela]').click()`); await wait(600);
      await z.foto('iphone-transmitir');
      await z.run(`[...document.querySelectorAll('.modal button')].find(b => b.textContent.trim() === 'Transmitir').click()`);
      ver('iphone: transmitir a tela mostra o vídeo para o outro', await b.ate(`[...document.querySelectorAll('#stage-grid video')].some(v => v.videoWidth > 0)`, 9000));
      ver('iphone: o som da tela chega em canal separado e em estéreo', await b.ate('audioEngine.streamNodes.size === 1 && audioEngine.peerNodes.size === 1', 4000) && await z.run(`/stereo=1/.test(window.__resposta)`));
      const quadros = () => b.run(`(async () => { let n = 0; for (const t of telasAssistidas.values()) (await t.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') n += r.framesDecoded || 0; }); return n; })()`);
      const q0 = await quadros(); await wait(2000); const q1 = await quadros();
      ver('iphone: quadros chegando', q1 - q0 > 15, `${q1 - q0} em 2 s`);
      ver('iphone: apito de teste do som é pedido e respondido', await z.ate(`window.__ext.eventos.filter(([e]) => e === 'marca').length >= 2`, 4000));
      ver('iphone: quem transmite sabe', await z.run('voice.telaIphone === true && transmitindo()'));
      await b.foto('assistindo-iphone');
      await z.run('abrirChamada()'); await wait(400); await z.foto('iphone-transmitindo');
      ver('iphone: os botões da ligação cabem em uma linha', await z.run(`new Set([...document.querySelectorAll('.ch-botao .round-btn')].map(b => Math.round(b.getBoundingClientRect().top))).size === 1`));
      await z.run('minimizarChamada(); assistirTransmissao(); true'); await wait(500); await z.foto('iphone-sala');
      ver('iphone: os cinco botões da sala cabem na tela', await z.run(`(() => { const l = [...document.querySelectorAll('.tela-call footer button')]; return l.length === 5 && l.every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= 393 && b.scrollWidth <= b.clientWidth + 1; }); })()`));
      await z.run(`rpc('tela:parar')`);
      ver('iphone: parar tira o vídeo do outro', await b.ate(`!document.querySelector('#stage-grid .tile') && telasAssistidas.size === 0`, 4000) && await z.ate('!voice.telaIphone', 3000));
      await z.run('delete window.Capacitor; true');
      await z.run('abrirChamada()'); await wait(300);
      ver('iphone: a voz sai pelo elemento de áudio', await z.run(`[...audioEngine.peerNodes.values()].every(n => n.direct && !n.keep.muted && !n.keep.paused)`));
      await z.run('alternarCamera()'); await b.run('alternarCamera()');
      ver('iphone: a câmera do outro enche a tela e a minha fica no canto', await z.ate(`document.querySelector('#chamada.com-video video.ch-outro')?.videoWidth > 0 && document.querySelector('#chamada video.ch-eu')?.videoWidth > 0`, 8000));
      ver('iphone: o PC vê a câmera do celular', await b.ate(`document.querySelector('#stage-grid .tile.camera:not(#tile-cam-local) video')?.videoWidth > 0`, 8000));
      await z.foto('iphone-camera'); await b.foto('pc-camera');
      await z.run('desligarCamera()'); await b.run('desligarCamera()');
      ver('iphone: aviso de fala funciona', await z.ate(`audioEngine.speaking.has('${duda.id}')`, 4000));
      await z.run('toggleDeafen()');
      ver('iphone: desativar áudio cala o elemento', await z.run(`[...audioEngine.peerNodes.values()].every(n => n.keep.muted)`));
      await z.run('toggleDeafen()');
      await z.run(`audioEngine.setPeerVolume('${duda.id}', 0.5)`);
      ver('iphone: volume mexido passa para o AudioContext', await z.run(`[...audioEngine.peerNodes.values()].every(n => !n.direct && n.keep.muted && n.gain.gain.value === 0.5)`));
      await z.run(`audioEngine.setPeerVolume('${duda.id}', 1)`);
      await b.run(`startScreenShare({ quality: QUALITIES[0], audio: false })`);
      ver('iphone: aparece o botão de assistir', await z.ate(`document.querySelector('#chamada [data-assistir]')`, 6000));
      await z.run(`document.querySelector('#chamada [data-assistir]').click()`); await wait(1200);
      ver('iphone: assistir mostra o vídeo tocando', await z.ate(`document.querySelector('#stage:not(.hidden) video')?.videoWidth > 0`, 5000));
      ver('iphone: barra da chamada na conversa', await z.run(`(() => { const r = [...document.querySelectorAll('.barra-call')].find(e => e.offsetHeight).getBoundingClientRect(); return r.height > 40 && r.right <= 393 && r.left >= 0; })()`));
      await z.foto('iphone-assistindo');
      await z.run(`[...document.querySelectorAll('.barra-call')].find(e => e.offsetHeight).lastElementChild.click()`);
      ver('iphone: desligar pela barra', await z.ate('!voice.channelId && !chamada.atual', 4000) && await b.ate('!voice.channelId && !chamada.atual', 4000));
    }

    ver('nenhum erro solto no navegador', [a, b, z].every(p => !p || !p.erros.length), [a, b, z].flatMap(p => p?.erros || []).slice(0, 6).join(' | '));
    ver('nenhum erro no servidor', !/\[socket:|Error/.test(servidor.out), servidor.out.match(/.*(\[socket:|Error).*/)?.[0] || '');
    edu.s.close();
  } catch (e) {
    ver('o teste chegou ao fim', false, e.stack);
    console.log([a, b, z].flatMap(p => p?.erros || []).join('\n'));
  } finally {
    await Promise.all([a, b, z].map(p => p?.fechar()));
    await desligarServidor();
    await wait(400);
    try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
  const ruins = Object.entries(checks).filter(([, v]) => !v);
  console.log(`\n${Object.keys(checks).length - ruins.length} de ${Object.keys(checks).length} certos`);
  process.exit(ruins.length ? 1 : 0);
})();
