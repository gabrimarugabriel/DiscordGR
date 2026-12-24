// Base dos testes de cartões (combinados e jogos): sobe servidores com pastas próprias e cria contas.
// O servidor sobe como no Render, para cada conta vir de um endereço e não esperar 8 s pela próxima.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const SENHA = 'SenhaForte123';
const espera = (ms) => new Promise(r => setTimeout(r, ms));

function bancada(nome) {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), `nite-${nome}-`));
  const BASE = Number(process.env.NITEGR_TESTE_PORTA) || 35000 + Math.floor(Math.random() * 900);
  const checks = {}, filhos = [], abertos = [];
  let portas = 0, ip = 10;

  async function ligar(dir) {
    dir = path.join(TMP, dir);
    fs.mkdirSync(dir, { recursive: true });
    const url = `http://127.0.0.1:${BASE + (portas++ % 5)}`;
    const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, RENDER: '1', RENDER_EXTERNAL_URL: '', ADMIN_IDS: '1', PORT: url.split(':').pop(), NITEGR_DADOS: dir, DISCORDGR_DADOS: dir, NITEGR_ANEXOS: path.join(dir, 'anexos') }
    });
    filhos.push(p);
    const s = { p, url, dir, log: '' };
    for (const c of [p.stdout, p.stderr]) c.on('data', d => { s.log += d; });
    for (let i = 0; i < 100 && p.exitCode === null; i++) { try { if ((await fetch(url + '/api/health')).ok) return s; } catch {} await espera(150); }
    throw new Error('servidor não subiu: ' + s.log.slice(-800));
  }
  const parar = (s) => new Promise(r => { if (s.p.exitCode !== null || s.p.signalCode) return r(); s.p.once('exit', r); s.p.kill('SIGKILL'); });
  const pedir = (c, ev, d = {}) => c.timeout(10000).emitWithAck(ev, d).catch(() => { throw new Error('sem resposta para ' + ev); });
  // eventos recebidos ficam em c.vistos
  const conectar = (s) => new Promise((ok, erro) => {
    const c = io(s.url, { transports: ['websocket'], reconnection: false, forceNew: true, auth: { device: 'teste-' + crypto.randomBytes(6).toString('hex') }, extraHeaders: { 'cf-connecting-ip': `203.0.113.${++ip}` } });
    c.vistos = [];
    c.onAny((ev, d) => c.vistos.push([ev, d]));
    abertos.push(c);
    c.once('connect', () => ok(c)); c.once('connect_error', erro);
  });
  async function conta(s, displayName) {
    const c = await conectar(s);
    const r = await pedir(c, 'auth:register', { displayName, password: SENHA, passwordMode: 'fixed' });
    if (!r.ok) throw new Error('cadastro: ' + r.error);
    await pedir(c, 'auth:resume', { token: r.token });
    return { id: r.id, token: r.token, c, pedir: (ev, d) => pedir(c, ev, d) };
  }
  async function voltar(s, quem) {
    const c = await conectar(s), r = await pedir(c, 'auth:resume', { token: quem.token });
    if (!r.ok) throw new Error('voltar: ' + r.error);
    return { ...quem, c, pedir: (ev, d) => pedir(c, ev, d) };
  }
  // baixa o banco pelo painel e restaura num servidor vazio; mexer(db) altera a cópia no caminho
  async function copiarPara(s, dono, pasta, mexer) {
    const r = await fetch(s.url + '/api/admin/backup', { headers: { Authorization: `Bearer ${dono.token}` } });
    if (!r.ok) throw new Error('backup: ' + r.status);
    const f = path.join(TMP, 'copia.db');
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    if (mexer) { const { DatabaseSync } = require('node:sqlite'); const k = new DatabaseSync(f); try { mexer(k); } finally { k.close(); } }
    const novo = await ligar(pasta);
    const e = await (await fetch(novo.url + '/api/restaurar/enviar', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(f) })).json();
    const a = await (await fetch(novo.url + '/api/restaurar/aplicar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: e.ticket, senha: SENHA }) })).json();
    if (!a.ok) throw new Error('restaurar: ' + JSON.stringify({ e, a }));
    return novo;
  }
  function rodar(titulo, fn) {
    fn().then(() => {
      const falhas = Object.entries(checks).filter(([, ok]) => ok !== true).map(([k]) => k);
      if (falhas.length) throw new Error('falharam: ' + falhas.join(', '));
      console.log(`  ${titulo}: OK (${Object.keys(checks).length} verificações)`);
    }).catch(e => { console.error(`  ${titulo}: FALHOU —`, e.message); process.exitCode = 1; }).finally(async () => {
      for (const c of abertos) c.close();
      for (const p of filhos) if (p.exitCode === null && !p.signalCode) p.kill('SIGKILL');
      await espera(300);
      try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }); } catch {}
      process.exit();
    });
  }
  return { checks, ligar, parar, conta, voltar, copiarPara, rodar };
}

module.exports = { bancada, espera };
