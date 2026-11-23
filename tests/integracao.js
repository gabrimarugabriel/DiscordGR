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

(async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), DISCORDGR_DADOS: DIR,
      DISCORDGR_HTTPS: '1', DISCORDGR_HTTPS_PORTA: String(SPORT),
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
      if (r.status === 200) { up = true; break; }
      await sleep(250);
    }
    if (!up) throw new Error('servidor não subiu: ' + stderr.slice(-800));

    const health = await get(`${HTTP}/api/health`);
    const hj = JSON.parse(health.body);
    checks.health = health.status === 200 && hj.https === true && hj.turn === true;
    const csp = String(health.headers['content-security-policy'] || '');
    checks.csp = csp.includes("default-src 'self'");
    checks.cspConnectRestrito = csp.includes(`ws://127.0.0.1:${PORT}`) && !csp.includes("connect-src 'self' http: https:");
    checks.https = (await get(`${HTTPS_URL}/api/health`)).status === 200;
    checks.compressao = (await get(`${HTTP}/js/core.js`, { 'Accept-Encoding': 'gzip' })).headers['content-encoding'] === 'gzip';
    checks.corsBloqueado = !(await get(`${HTTP}/api/health`, { Origin: 'https://evil.example' })).headers['access-control-allow-origin'];
    checks.corsLiberado = (await get(`${HTTP}/api/health`, { Origin: 'https://permitido.example' })).headers['access-control-allow-origin'] === 'https://permitido.example';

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
    await emit(s, 'auth:resume', { token: reg.token });

    const sent = await emit(s, 'message:send', { channelId: 'ch-geral', content: 'busca integrada 123' });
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
