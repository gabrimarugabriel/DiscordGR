// Teste de sobrevivência: morte abrupta do processo, dados visíveis no SQLite,
// backup espelhado e restauração automática com o banco principal corrompido.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dgr-dur-'));
const MIRROR = fs.mkdtempSync(path.join(os.tmpdir(), 'dgr-espelho-'));
const PORT = 39000 + Math.floor(Math.random() * 900);
const HTTP = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'SenhaForte123';
const TEXTO = 'mensagem que nao pode sumir';

process.env.NITEGR_DADOS = process.env.DISCORDGR_DADOS = DIR;
process.env.DISCORDGR_BACKUP_ESPELHO = MIRROR;
const database = require('../server/database');

const ctx = { isAdmin: () => false, isBanned: () => false };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

function get(url) {
  return new Promise(resolve => {
    http.get(url, res => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0));
  });
}
function spawnServer() {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), NITEGR_DADOS: DIR, DISCORDGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'anexos'), DISCORDGR_BACKUP_ESPELHO: MIRROR },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.resume();
  let stderr = '';
  child.stderr.on('data', c => { stderr += c; });
  child.stderrText = () => stderr;
  return child;
}
async function waitUp(child) {
  for (let i = 0; i < 60; i++) {
    if (await get(`${HTTP}/api/health`) === 200) return;
    if (child.exitCode !== null) throw new Error('servidor saiu: ' + child.stderrText().slice(-600));
    await sleep(250);
  }
  throw new Error('servidor não subiu: ' + child.stderrText().slice(-600));
}
function connect() {
  return new Promise((resolve, reject) => {
    const s = io(HTTP, { transports: ['websocket'], reconnection: false, auth: { device: 'teste-device-0001' } });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const emit = (s, event, data = {}) => new Promise(resolve => s.emit(event, data, resolve));

function rawDb() {
  return database.loadDriver().open(database.DB_PATH, { readOnly: true });
}
function accountOnDisk(id) {
  const c = rawDb();
  try { return c.prepare('SELECT id, nome FROM usuarios WHERE id = ?').get(Number(id)) || null; }
  finally { c.close(); }
}
function messageOnDisk() {
  const c = rawDb();
  try { return c.prepare('SELECT texto FROM mensagens WHERE texto LIKE ?').get(`%${TEXTO}%`) || null; }
  finally { c.close(); }
}

(async () => {
  let child = spawnServer();
  try {
    await waitUp(child);
    const s = await connect();
    const reg = await emit(s, 'auth:register', { displayName: 'Sobrevivente', passwordMode: 'fixed', password: PASSWORD });
    checks.registro = !!reg.ok;
    await emit(s, 'auth:resume', { token: reg.token });
    const msg = await emit(s, 'message:send', { channelId: 'ch-geral', content: TEXTO });
    checks.mensagemEnviada = !!msg.ok;
    s.close();
    // a gravação da mensagem é agendada: espera ela aparecer (até 5 s, para PC carregado)
    for (let i = 0; i < 25 && !messageOnDisk(); i++) await sleep(200);

    checks.dadosNoSqlite = !!(accountOnDisk(reg.id) && messageOnDisk());

    const exited = new Promise(r => child.once('exit', r));
    child.kill('SIGKILL'); // queda de energia / mata-processo: sem desligamento limpo
    await exited;
    checks.sobreviveuKill = !!(accountOnDisk(reg.id) && messageOnDisk());

    const persist = database.createPersistence(ctx);
    const backupName = persist.backup('teste');
    persist.close();
    checks.backupEspelhado = !!backupName
      && fs.existsSync(path.join(database.BACKUP_DIR, backupName))
      && fs.existsSync(path.join(MIRROR, backupName));

    // simula perda do disco principal: some com os backups locais e corrompa o DB
    fs.rmSync(database.BACKUP_DIR, { recursive: true, force: true });
    for (const ext of ['-wal', '-shm']) fs.rmSync(database.DB_PATH + ext, { force: true });
    const fd = fs.openSync(database.DB_PATH, 'r+');
    try { fs.writeSync(fd, Buffer.alloc(8192), 0, 8192, 0); } finally { fs.closeSync(fd); }

    const recovered = database.createPersistence(ctx);
    const loaded = recovered.load().db;
    checks.restauradoDoEspelho = !!loaded.users[reg.id]
      && (loaded.messages['ch-geral'] || []).some(m => m.content === TEXTO);
    checks.integridade = recovered.integrity();
    recovered.close();
    if (!checks.restauradoDoEspelho) throw new Error('a restauração pelo espelho não recuperou a conta');

    child = spawnServer();
    await waitUp(child);
    const s2 = await connect();
    const login = await emit(s2, 'auth:login', { id: reg.id, password: PASSWORD });
    checks.loginAposRestauracao = !!login.ok;
    s2.close();

    const falhas = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    if (falhas.length) throw new Error('falharam: ' + falhas.join(', '));
    console.log(`  durabilidade: OK (${Object.keys(checks).length} verificações)`);
  } finally {
    if (child && child.exitCode === null && !child.killed) { try { child.kill('SIGKILL'); } catch {} }
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(MIRROR, { recursive: true, force: true }); } catch {}
  }
})().catch(e => { console.error('  durabilidade: FALHOU —', e.message); process.exitCode = 1; });
