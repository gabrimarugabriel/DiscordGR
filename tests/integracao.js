// Smoke test ponta a ponta: sobe o servidor em portas/banco temporários e valida
// HTTPS, compressão, CORS, Socket.IO, TURN temporário e 2FA. Roda com `npm test`.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dgr-integ-'));
const PORT = 38000 + Math.floor(Math.random() * 900);
const SPORT = PORT + 1000;
const HTTP = `http://127.0.0.1:${PORT}`;
const HTTPS_URL = `https://127.0.0.1:${SPORT}`;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function get(url, headers = {}) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : http;
    lib.get(url, { headers, rejectUnauthorized: false }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    }).on('error', e => resolve({ error: e.message }));
  });
}
function totp(secret) {
  let bits = '';
  for (const c of String(secret).toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)));
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', key).update(buf).digest();
  const off = h[19] & 15;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 1000000).padStart(6, '0');
}
function connect(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const s = io(url, { transports: ['websocket'], reconnection: false, rejectUnauthorized: false, auth: { device: 'teste-device-0001' }, ...opts });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const emit = (s, event, data = {}) => new Promise(resolve => s.emit(event, data, resolve));
function postUpload(token, key) {
  return new Promise((resolve, reject) => {
    const body = 'hello';
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/api/upload?name=idempotente.txt&type=text/plain', method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': key, 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

(async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), NITEGR_DADOS: DIR, DISCORDGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'anexos'),
      NITEGR_HTTPS: '1', DISCORDGR_HTTPS_PORTA: String(SPORT), // um nome novo e um antigo: os dois valem
      DISCORDGR_ORIGENS: 'https://permitido.example',
      DISCORDGR_TURN_URLS: 'turn:127.0.0.1:3478', DISCORDGR_TURN_SECRET: 'segredo-teste'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', c => stderr += c);
  const sockets = [];
  const checks = {};
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      const r = await get(`${HTTP}/api/health`);
      if (r.status === 200 && (await get(HTTPS_URL + '/api/health')).status === 200) { up = true; break; }
      await sleep(250);
    }
    if (!up) throw new Error('servidor não subiu: ' + stderr.slice(-800));

    const health = await get(`${HTTP}/api/health`);
    const hj = JSON.parse(health.body);
    checks.health = health.status === 200 && hj.https === true && hj.turn === true;
    checks.healthDetalhado = hj.saving === true && Number.isFinite(hj.ws) && typeof hj.db === 'string' && typeof hj.ephemeral === 'boolean';
    const csp = String(health.headers['content-security-policy'] || '');
    checks.csp = csp.includes("default-src 'self'");
    checks.cspConnectRestrito = csp.includes(`ws://127.0.0.1:${PORT}`) && !csp.includes("connect-src 'self' http: https:");
    checks.https = (await get(`${HTTPS_URL}/api/health`)).status === 200;
    checks.compressao = (await get(`${HTTP}/js/core.js`, { 'Accept-Encoding': 'gzip' })).headers['content-encoding'] === 'gzip';
    const audioJs = await get(`${HTTP}/js/audio-engine.js`);
    checks.audioEngineArquivo = audioJs.status === 200 && audioJs.body.includes('window.audioEngine');
    checks.audioEngineAnalisadorAtivo = audioJs.body.includes('analyser.connect(silent)') && audioJs.body.includes('silent.connect(this.ctx.destination)');
    const settingsJs = await get(`${HTTP}/js/settings.js`);
    checks.micTesteAnalisadorAtivo = settingsJs.body.includes('an.connect(silent)') && settingsJs.body.includes('silent.connect(audioEngine.ctx.destination)');
    checks.micDiagnostico = settingsJs.body.includes('v-mic-diag') && settingsJs.body.includes('sem captura:');
    const indexHtml = await get(`${HTTP}/`);
    checks.audioEngineOrdem = indexHtml.body.indexOf('js/core.js') < indexHtml.body.indexOf('js/audio-engine.js');
    checks.cacheBusting = indexHtml.body.includes('js/audio-engine.js?v=') && indexHtml.body.includes('js/settings.js?v=');
    const css = await get(`${HTTP}/style.css`);
    checks.auraDeVoz = /\.voice-user\.speaking[^{]*\.avatar/.test(css.body); // destaque de quem está falando
    checks.corsBloqueado = !(await get(`${HTTP}/api/health`, { Origin: 'https://evil.example' })).headers['access-control-allow-origin'];
    checks.corsLiberado = (await get(`${HTTP}/api/health`, { Origin: 'https://permitido.example' })).headers['access-control-allow-origin'] === 'https://permitido.example';
    const manifest = await get(`${HTTP}/manifest.webmanifest`);
    checks.pwa = manifest.status === 200 && /json/i.test(String(manifest.headers['content-type'] || '')) && (await get(`${HTTP}/icon.svg`)).status === 200;

    const sHttps = await connect(HTTPS_URL);
    checks.socketHttps = sHttps.connected;
    sHttps.close();

    let originBloqueada = false;
    try {
      const sEvil = await connect(HTTPS_URL, { extraHeaders: { Origin: 'https://evil.example' } });
      sEvil.close();
    } catch { originBloqueada = true; }
    checks.socketOrigemBloqueada = originBloqueada;

    const s = await connect(HTTP); sockets.push(s);
    const reg = await emit(s, 'auth:register', { displayName: 'Teste2FA', passwordMode: 'fixed', password: 'SenhaForte123' });
    checks.registro = !!reg.ok;
    checks.nomeEVersao = hj.name === 'NiteGR' && hj.release === require('../server/ambiente').VERSION;
    await emit(s, 'auth:resume', { token: reg.token });

    const nonce = 'teste-idempotente-1';
    const sent = await emit(s, 'message:send', { channelId: 'ch-geral', content: 'busca integrada 123', clientNonce: nonce });
    const repeated = await emit(s, 'message:send', { channelId: 'ch-geral', content: 'busca integrada 123', clientNonce: nonce });
    checks.idempotenciaEnvio = !!sent.ok && repeated.ok === true && repeated.id === sent.id && repeated.duplicate === true;
    await sleep(500); // deixa o índice FTS receber a gravação agendada
    const search = await emit(s, 'message:search', { channelId: 'ch-geral', query: 'busca integrada' });
    checks.buscaNoServidor = search.results?.some(m => m.id === sent.id);
    const context = await emit(s, 'message:context', { channelId: 'ch-geral', id: sent.id });
    checks.contextoMensagem = context.messages?.some(m => m.id === sent.id);

    const start = await emit(s, 'security:totp-start');
    checks.totpStart = !!start.ok && /^[A-Z2-7]{32}$/.test(start.secret || '');
    const enable = await emit(s, 'security:totp-enable', { code: totp(start.secret) });
    checks.totpEnable = !!enable.ok && enable.codes?.length === 8;
    const resume = await emit(s, 'auth:resume', { token: reg.token });
    checks.segredo2faNaoVaza = !!resume.me?.totpEnabled && !JSON.stringify(resume.me).includes(start.secret);
    s.close();

    const s2 = await connect(HTTP); sockets.push(s2);
    checks.loginExige2fa = (await emit(s2, 'auth:login', { id: reg.id, password: 'SenhaForte123' })).needsTotp === true;
    checks.loginComCodigo = !!(await emit(s2, 'auth:login', { id: reg.id, password: 'SenhaForte123', totp: totp(start.secret) })).ok;
    s2.close();

    const s3 = await connect(HTTP); sockets.push(s3);
    const rec = await emit(s3, 'auth:login', { id: reg.id, password: 'SenhaForte123', totp: enable.codes[0] });
    const reuse = await emit(s3, 'auth:login', { id: reg.id, password: 'SenhaForte123', totp: enable.codes[0] });
    checks.codigoUnico = !!rec.ok && reuse.ok === false;
    s3.close();

    const voice = await get(`${HTTP}/api/voice?t=${encodeURIComponent(rec.token)}`);
    const vj = JSON.parse(voice.body || '{}');
    checks.turnTemporario = vj.iceServers?.some(x => String(x.username || '').includes(`:${reg.id}`) && !!x.credential);
    checks.capacidadesStream = vj.capabilitiesVersion === 2 && vj.stream?.maxFps > 0 && vj.stream?.maxBitrate > 0;

    const s4 = await connect(HTTP); sockets.push(s4);
    const resumed = await emit(s4, 'auth:resume', { token: rec.token });
    const tiers = resumed.shop?.grTiers || {};
    checks.quatroPlanos = ['none', 'lite', 'plus', 'ultra'].every(id => !!tiers[id]) && Object.keys(tiers).length === 4;
    checks.precosReais = tiers.free?.priceBRL === undefined && tiers.lite?.priceBRL === 4.9 && tiers.plus?.priceBRL === 10.9 && tiers.ultra?.priceBRL === 24.9;
    checks.limitesPlanos = tiers.none?.uploadMB === 500 && tiers.lite?.uploadMB === 700 && tiers.plus?.uploadMB === 2048 && tiers.ultra?.uploadMB === 7168 && tiers.ultra?.stream?.maxFps === 120 && tiers.ultra?.stream?.maxBitrate === 75000000;
    checks.multiplicadores = tiers.lite?.multiplier === 5 && tiers.plus?.multiplier === 8 && tiers.ultra?.multiplier === 15 && tiers.ultra?.bonus === 20000;
    const compraAlta = await emit(s4, 'gr:buy', { tier: 'ultra' });
    // a conta de teste é o criador (#1), que já nasce com GR vitalício: o Ultra
    // precisa ser reconhecido como plano válido, sem erro de "plano inválido".
    checks.compraUltraAceita = compraAlta.ok === false && /vitalício/i.test(compraAlta.error || '');
    s4.close();

    // Fluxo Pix: QR gerado no servidor, "já paguei" uma vez e aprovação manual do ADM.
    const sPix = await connect(HTTP); sockets.push(sPix);
    const newBuyer = () => emit(sPix, 'auth:register', { displayName: 'CompradorPix', passwordMode: 'fixed', password: 'SenhaPix123' });
    let buyer = await newBuyer();
    // o registro tem cooldown de 8 s por IP; se a conta #1 foi criada agora, espera a janela
    if (!buyer.ok && /Aguarde/i.test(buyer.error || '')) { await sleep(8500); buyer = await newBuyer(); }
    checks.pixCompradorCriado = !!buyer.ok;
    const antesPix = await emit(sPix, 'auth:resume', { token: buyer.token });
    const pedido = await emit(sPix, 'pix:create', { tier: 'lite' });
    checks.pixQrGerado = !!pedido.ok && /^00020126450014br\.gov\.bcb\.pix0123bmarinalva234@gmail\.com/.test(pedido.payload || '')
      && /^NITELITE[A-Z0-9]{1,17}$/.test(pedido.txid) && pedido.payload.includes(pedido.txid)
      && String(pedido.svg || '').includes('<svg')
      && (pedido.expiresAt - Date.now()) > 59 * 60000
      && pedido.key === 'bmarinalva234@gmail.com';
    const pago = await emit(sPix, 'pix:confirm', { orderId: pedido.orderId });
    const pago2 = await emit(sPix, 'pix:confirm', { orderId: pedido.orderId });
    checks.pixConfirmacaoUnica = !!pago.ok && pago2.ok === false;

    const sAdm = await connect(HTTP); sockets.push(sAdm);
    const admLogin = await emit(sAdm, 'auth:login', { id: reg.id, password: 'SenhaForte123', totp: totp(start.secret) });
    checks.pixAdmLogado = !!admLogin.ok;
    await emit(sAdm, 'auth:resume', { token: admLogin.token });
    const listaPix = await emit(sAdm, 'admin:pix-list');
    checks.pixListaAdm = !!listaPix.ok && (listaPix.orders || []).some(o =>
      o.id === pedido.orderId && o.status === 'under_review' && o.userName === 'CompradorPix');
    const aprovado = await emit(sAdm, 'admin:pix-approve', { orderId: pedido.orderId });
    const aprovado2 = await emit(sAdm, 'admin:pix-approve', { orderId: pedido.orderId });
    checks.pixAprovacaoUnica = !!aprovado.ok && aprovado2.ok === false;
    const depois = await emit(sPix, 'auth:resume', { token: buyer.token });
    // 2000 iniciais + 1000 de bônus do Lite: nenhum cristal foi debitado no Pix.
    checks.pixAtivaSemDebitar = antesPix.me?.points === 2000 && depois.me?.points === 3000 && depois.me?.grInfo?.tier === 'lite';
    sAdm.close();
    sPix.close();

    const up1 = await postUpload(rec.token, 'upload-idempotente-1');
    const up2 = await postUpload(rec.token, 'upload-idempotente-1');
    const uj1 = JSON.parse(up1.body || '{}'), uj2 = JSON.parse(up2.body || '{}');
    checks.uploadForaDoProjeto = fs.existsSync(path.join(DIR, 'anexos', uj1.id)) && !fs.existsSync(path.join(ROOT, 'uploads', uj1.id));
    checks.uploadBaixa = (await get(`${HTTP}/uploads/${uj1.id}`)).body === 'hello';
    checks.idempotenciaUpload = up1.status === 200 && up2.status === 200 && uj2.id === uj1.id && uj2.duplicate === true;

    // Conversa: figurinhas, busca com filtros, "li até aqui" e o trecho para baixo do histórico
    const sA = await connect(HTTP), sB = await connect(HTTP); sockets.push(sA, sB);
    const dono = await emit(sA, 'auth:resume', { token: rec.token });
    const antes = await emit(sB, 'auth:resume', { token: buyer.token });
    const dm = `dm:${reg.id}:${buyer.id}`;
    const nomes = [...fs.readFileSync(path.join(ROOT, 'public/js/figurinhas.js'), 'utf8').matchAll(/^    '([a-z-]+)': \[/gm)].map(m => m[1]);
    checks.figurinhasIguais = nomes.length === 16 && nomes.join() === require('../server/catalog').FIGURINHAS.join();
    const oi = await emit(sA, 'message:send', { channelId: dm, content: '[figurinha:oi]' });
    const falsa = await emit(sA, 'message:send', { channelId: dm, content: '[figurinha:<img src=x>]' });
    const editada = await emit(sA, 'message:edit', { channelId: dm, messageId: oi.id, content: 'outra coisa' });
    const comLink = await emit(sA, 'message:send', { channelId: dm, content: 'veja https://exemplo.com' });
    const virar = await emit(sA, 'message:edit', { channelId: dm, messageId: comLink.id, content: '[figurinha:nada]' });
    checks.figurinhaValidada = oi.ok && !falsa.ok && !editada.ok && !virar.ok;
    const comArquivo = await emit(sA, 'message:send', { channelId: dm, content: '', attachments: [{ id: uj1.id }] });

    const volta = await emit(sB, 'auth:resume', { token: buyer.token });
    const nova = volta.naoLidas?.find(x => x.channelId === dm);
    checks.naoLidasGuardadas = Array.isArray(antes.naoLidas) && !antes.naoLidas.some(x => x.channelId === dm) && nova?.count === 3 && nova.mention === 3;
    checks.propriasNaoContam = !(await emit(sA, 'auth:resume', { token: rec.token })).naoLidas.some(x => x.channelId === dm);
    const espiou = await emit(sB, 'channel:open', { channelId: dm, lendo: false });
    const abriu = await emit(sB, 'channel:open', { channelId: dm });
    const reabriu = await emit(sB, 'channel:open', { channelId: dm });
    checks.primeiraNaoLida = espiou.novas?.id === oi.id && abriu.novas?.id === oi.id && abriu.novas.count === 3 && reabriu.novas === null;
    const maisUma = await emit(sA, 'message:send', { channelId: dm, content: 'mais uma' });
    await emit(sB, 'channel:read', { channelId: dm, ate: comLink.id });
    const ainda = await emit(sB, 'channel:open', { channelId: dm, lendo: false });
    await emit(sB, 'channel:read', { channelId: dm, ate: maisUma.id });
    const nenhuma = await emit(sB, 'channel:open', { channelId: dm, lendo: false });
    checks.lidoAte = ainda.novas?.count === 1 && nenhuma.novas === null;
    checks.lidoSoOndeTemAcesso = !(await emit(sB, 'channel:read', { channelId: 'dm:1:999' })).ok;

    const buscar = async (f) => (await emit(sB, 'message:search', { channelId: dm, ...f })).results?.map(m => m.id).join();
    checks.buscaComFiltros = await buscar({ has: 'link' }) === comLink.id && await buscar({ has: 'file' }) === comArquivo.id && await buscar({ has: 'image' }) === ''
      && await buscar({ authorId: buyer.id }) === '' && await buscar({ authorId: reg.id, query: 'uma' }) === maisUma.id
      && await buscar({ query: '' }) === '' && await buscar({ query: 'figurinha' }) === '' && await buscar({ has: 'qualquer' }) === '';
    const abaixo = await emit(sB, 'channel:history', { channelId: dm, after: oi.id });
    checks.historicoParaBaixo = abaixo.messages?.map(m => m.id).join() === [comLink.id, comArquivo.id, maisUma.id].join() && abaixo.hasMore === false;
    const respostaRuim = await emit(sB, 'thread:send', { channelId: dm, messageId: oi.id, content: '[figurinha:nada]' });
    checks.figurinhaNoTopico = !respostaRuim.ok && !!dono.ok;
    sA.close(); sB.close();

    const bk = await get(`${HTTP}/api/admin/backup`, { Authorization: `Bearer ${rec.token}` });
    const bkNegado = await get(`${HTTP}/api/admin/backup`, { Authorization: 'Bearer token-errado' });
    const bkRepetido = await get(`${HTTP}/api/admin/backup`, { Authorization: `Bearer ${rec.token}` });
    checks.backupBaixavel = bk.status === 200 && /attachment/i.test(String(bk.headers['content-disposition'] || '')) && (bk.body || '').length > 100 && bkNegado.status === 403 && bkRepetido.status === 429;

    const falhas = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    if (falhas.length) throw new Error('falharam: ' + falhas.join(', '));
    console.log(`  integração: OK (${Object.keys(checks).length} verificações)`);
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGTERM');
    await sleep(300);
    if (!child.killed) { try { process.kill(child.pid); } catch {} }
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
  }
})().catch(e => { console.error('  integração: FALHOU —', e.message); process.exitCode = 1; });
