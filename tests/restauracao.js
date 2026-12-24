// Backup e restauração: arquivo válido, danificado, de outro programa, sem permissão, servidor
// com contas, versão antiga, queda no meio da troca, anexos e desligamento limpo (SIGTERM).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-volta-'));
const BASE = Number(process.env.NITEGR_PORTA_TESTE) || 37000 + Math.floor(Math.random() * 900);
const SENHA = 'SenhaForte123', OUTRA = 'OutraSenha456';
const checks = {};
const espera = (ms) => new Promise(r => setTimeout(r, ms));
let filhos = [], portas = 0;

// Roda dentro do servidor de teste: derruba o processo em volta da troca do arquivo e entrega o
// SIGTERM por mensagem (no Windows, kill('SIGTERM') mata sem avisar o processo).
const GANCHO = path.join(TMP, 'gancho.js');
fs.writeFileSync(GANCHO, `const fs = require('fs'), path = require('path'), rename = fs.renameSync;
fs.renameSync = (de, para) => {
  const troca = path.basename(String(para)) === 'nitegr.db' && String(de).endsWith('.restaurando');
  if (troca && process.env.QUEDA === 'antes') process.kill(process.pid, 'SIGKILL');
  if (troca && process.env.QUEDA === 'erro') throw new Error('disco com defeito');
  rename(de, para);
  if (troca && process.env.QUEDA === 'depois') process.kill(process.pid, 'SIGKILL');
};
process.on('message', (s) => process.emit(s));`);

async function ligar(dir, extra = {}) {
  const porta = BASE + (portas++ % 10);
  const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NITEGR|DISCORDGR)_|^RENDER/.test(k)));
  const p = spawn(process.execPath, ['-r', GANCHO, path.join(ROOT, 'server.js')], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...limpo, PORT: String(porta), NITEGR_DADOS: dir, NITEGR_ANEXOS: path.join(dir, 'anexos'), ...extra }
  });
  filhos.push(p);
  let log = '';
  p.stdout.on('data', c => { log += c; }); p.stderr.on('data', c => { log += c; });
  const url = `http://127.0.0.1:${porta}`;
  const s = { p, url, dir, log: () => log, saiu: new Promise(r => p.once('exit', r)) };
  for (let i = 0; i < 120; i++) {
    if (p.exitCode !== null) break;
    try { if ((await fetch(url + '/api/health')).ok) return s; } catch {}
    await espera(150);
  }
  throw new Error('servidor não subiu: ' + log.slice(-800));
}
const parar = async (s) => { if (s.p.exitCode === null && s.p.signalCode === null) { s.p.kill('SIGKILL'); await s.saiu; } };
const conectar = (s) => new Promise((ok, no) => {
  const c = io(s.url, { transports: ['websocket'], reconnection: false, auth: { device: 'teste-' + crypto.randomBytes(6).toString('hex') } });
  c.once('connect', () => ok(c)); c.once('connect_error', no);
});
const pedir = (c, ev, d = {}) => c.timeout(10000).emitWithAck(ev, d);
async function conta(s, nome, senha = SENHA) {
  const c = await conectar(s);
  let r;
  for (let i = 0; i < 3; i++) { r = await pedir(c, 'auth:register', { displayName: nome, password: senha, passwordMode: 'fixed' }); if (r.ok || !/Aguarde/.test(r.error)) break; await espera(8100); }
  if (!r.ok) throw new Error('cadastro: ' + r.error);
  await pedir(c, 'auth:resume', { token: r.token });
  return { ...r, c };
}
async function entrar(s, id, senha) { const c = await conectar(s); const r = await pedir(c, 'auth:login', { id, password: senha }); c.close(); return r; }
const bearer = (t) => (t ? { Authorization: `Bearer ${t}` } : {});
async function enviar(s, corpo, token) {
  const r = await fetch(s.url + '/api/restaurar/enviar', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...bearer(token) }, body: corpo });
  return { status: r.status, ...(await r.json()) };
}
async function aplicar(s, ticket, senha, token, mais = {}) {
  const r = await fetch(s.url + '/api/restaurar/aplicar', { method: 'POST', headers: { 'Content-Type': 'application/json', ...bearer(token) }, body: JSON.stringify({ ticket, senha, ...mais }) });
  return { status: r.status, ...(await r.json()) };
}
function noDisco(dir) {
  const c = new DatabaseSync(path.join(dir, 'nitegr.db'), { readOnly: true });
  try { return { nomes: c.prepare('SELECT nome FROM usuarios ORDER BY id').all().map(r => r.nome).join(), ok: Object.values(c.prepare('PRAGMA integrity_check').get())[0] === 'ok' }; } finally { c.close(); }
}
const pasta = (n) => { const d = path.join(TMP, n); fs.mkdirSync(d, { recursive: true }); return d; };
// altera uma cópia do backup com SQL e devolve os bytes
function mexer(bytes, sql) {
  const f = path.join(TMP, crypto.randomBytes(6).toString('hex') + '.db');
  fs.writeFileSync(f, bytes);
  const c = new DatabaseSync(f);
  try { typeof sql === 'function' ? sql(c) : c.exec(sql); } finally { c.close(); }
  return fs.readFileSync(f);
}

(async () => {
  // ---------- servidor de origem: 2 contas, mensagem, avatar e anexo ----------
  const a = await ligar(pasta('a'), { NITEGR_DISCO: 'volatil', NITEGR_BACKUP_COMPLETO_MB: '1' });
  checks.vazioAparece = (await (await fetch(a.url + '/api/restaurar')).json()).vazio === true;
  const dono = await conta(a, 'Dona Original');
  checks.comContasNaoAparece = (await (await fetch(a.url + '/api/restaurar')).json()).vazio === false;
  checks.mensagem = (await pedir(dono.c, 'message:send', { channelId: 'ch-geral', content: 'mensagem guardada' })).ok;
  const dadosAnexo = crypto.randomBytes(200000);
  const anexo = await (await fetch(a.url + '/api/upload?name=foto.bin&type=application/octet-stream', { method: 'POST', headers: bearer(dono.token), body: dadosAnexo })).json();
  const amigo = await conta(a, 'Amigo');
  const over = await pedir(dono.c, 'admin:overview');
  checks.painelMostraVolatil = over.database.ephemeral === true && over.database.baixadoEm === 0;

  const baixar = async (completo, t = dono.token) => {
    for (let i = 0; ; i++) {
      const res = await fetch(`${a.url}/api/admin/backup${completo ? '?completo=1' : ''}`, { headers: bearer(t) });
      if (res.status !== 429 || i > 11) return res; // há um intervalo de 20 s entre downloads
      await espera(2000);
    }
  };
  checks.downloadSoAdmFixo = (await baixar(false, 'x')).status === 403;
  let r = await baixar(true);
  const completo = Buffer.from(await r.arrayBuffer());
  checks.tamanhoAnunciado = Number(r.headers.get('content-length')) === completo.length && r.headers.get('x-nitegr-anexos') === '1' && /\.tar"/.test(r.headers.get('content-disposition'));
  await espera(100);
  checks.marcaDownload = Date.now() - (await pedir(dono.c, 'admin:overview')).database.baixadoEm < 10000;
  // o backup simples: o mesmo banco que abre o pacote completo
  const tamanhoBanco = parseInt(completo.toString('latin1', 124, 136), 8);
  const simples = completo.subarray(512, 512 + tamanhoBanco);
  checks.bancoDentroDoPacote = simples.toString('latin1', 0, 15) === 'SQLite format 3';

  // ---------- arquivos errados não mudam nada ----------
  const antes = noDisco(a.dir);
  const tortos = {
    outroArquivo: Buffer.from('não sou um banco '.repeat(100)),
    curto: Buffer.from('oi'),
    cortado: simples.subarray(0, simples.length - 9000),
    pacoteCortado: completo.subarray(0, completo.length - 5000),
    outroBanco: mexer(Buffer.alloc(0), 'CREATE TABLE receitas (id INTEGER, nome TEXT); INSERT INTO receitas VALUES (1, \'bolo\');')
  };
  const embaralhado = Buffer.from(simples); embaralhado.fill(0x5a, 4096, 24576);
  tortos.embaralhado = embaralhado;
  // usa um servidor vazio, com 6 envios por IP: o limite de envios é conferido junto
  const v = await ligar(pasta('v'));
  for (const [nome, bytes] of Object.entries(tortos)) { const e = await enviar(v, bytes); checks['recusa_' + nome] = e.status === 422 && !e.ticket && !!e.error; }
  checks.limiteDeEnvios = (await enviar(v, simples)).status === 429;
  checks.continuaVazio = (await (await fetch(v.url + '/api/restaurar')).json()).vazio === true && fs.readdirSync(path.join(v.dir, 'restaurando')).length === 0;
  await parar(v);

  const v2 = await ligar(pasta('v2'));
  checks.recusaContaIlegivel = (await enviar(v2, mexer(simples, "UPDATE usuarios SET dados = '{quebrado' WHERE chave = '2'"))).status === 422;
  checks.recusaSemDono = /conta #1/.test((await enviar(v2, mexer(simples, "DELETE FROM usuarios WHERE chave = '1'"))).error);
  checks.recusaVersaoNova = /mais novo/.test((await enviar(v2, mexer(simples, 'PRAGMA user_version = 99'))).error);
  checks.recusaVisao = (await enviar(v2, mexer(simples, 'ALTER TABLE config RENAME TO c2; CREATE VIEW config AS SELECT * FROM c2'))).status === 422;
  await parar(v2);

  // ---------- quem não pode ----------
  checks.semLogin = (await enviar(a, simples)).status === 403;
  checks.contaComum = (await enviar(a, simples, amigo.token)).status === 403;
  checks.aplicarSemLogin = (await aplicar(a, 'x', SENHA)).status === 403;
  checks.nadaMudou = noDisco(a.dir).nomes === antes.nomes;

  // ---------- servidor vazio + backup + senha da #1 ----------
  const hostil = mexer(completo.subarray(512, 512 + tamanhoBanco), (c) => {
    c.prepare('INSERT INTO moderacao (chave, dados) VALUES (?, ?)').run('x', JSON.stringify({ id: '../../nitegr.db', uid: '1' }));
    c.prepare('INSERT INTO anexos (chave, dados) VALUES (?, ?)').run('../../nitegr.db', JSON.stringify({ mime: 'image/png', name: 'x', size: 1 }));
    c.exec("CREATE TRIGGER armadilha AFTER INSERT ON config BEGIN DELETE FROM usuarios; END");
  });
  const b = await ligar(pasta('b'));
  let e = await enviar(b, hostil);
  checks.resumo = e.ok && e.resumo.contas === 2 && e.resumo.mensagens >= 1 && e.resumo.dono === 'Dona Original' && e.resumo.ignoradas === 2 && e.resumo.anexosNoArquivo === 0;
  checks.senhaErrada = (await aplicar(b, e.ticket, 'errada12345')).status === 403;
  e = await enviar(b, completo);
  checks.anexosContados = e.resumo.anexosNoArquivo === 1 && e.resumo.ignoradas === 0;
  let f = await aplicar(b, e.ticket, SENHA);
  checks.restaurou = f.ok && f.contas === 2 && f.servidores === 1 && f.mensagens >= 1 && f.anexos === 1 && f.mesmaSenha;
  checks.ticketValeUmaVez = [403, 410].includes((await aplicar(b, e.ticket, SENHA)).status);
  checks.loginDepois = (await entrar(b, '1', SENHA)).ok && (await entrar(b, '2', SENHA)).ok;
  const volta = await conectar(b);
  checks.sessaoDoBackupVale = (await pedir(volta, 'auth:resume', { token: amigo.token })).me?.displayName === 'Amigo';
  volta.close();
  const arq = await fetch(`${b.url}/uploads/${anexo.id}`);
  checks.anexoIgual = Buffer.from(await arq.arrayBuffer()).equals(dadosAnexo);
  const nova = await conta(b, 'Depois da volta');
  checks.proximoId = nova.id === '3';
  checks.copiaDeAntes = fs.readdirSync(path.join(b.dir, 'backups')).some(n => n.includes('antes-de-restaurar'));
  checks.naoVazioDeNovo = (await enviar(b, completo)).status === 403;
  nova.c.close();
  await parar(b);
  const c = new DatabaseSync(path.join(b.dir, 'nitegr.db'), { readOnly: true });
  checks.discoOk = noDisco(b.dir).nomes === 'Dona Original,Amigo,Depois da volta' && !!c.prepare("SELECT 1 FROM mensagens WHERE texto = 'mensagem guardada'").get() && c.prepare('PRAGMA user_version').get().user_version >= 3;
  c.close();

  // ---------- servidor com contas: dono atual, senha diferente, sessões de outras pessoas ----------
  const d = await ligar(pasta('d'));
  const novoDono = await conta(d, 'Dona de novo', OUTRA);
  const estranho = await conta(d, 'Estranho', OUTRA);
  e = await enviar(d, hostil, novoDono.token);
  checks.donoPrecisaDaSenhaAtual = (await aplicar(d, e.ticket, SENHA, novoDono.token)).status === 403;
  f = await aplicar(d, e.ticket, OUTRA, novoDono.token);
  checks.avisaOutraSenha = f.status === 409 && f.outraSenha === true && noDisco(d.dir).nomes === 'Dona de novo,Estranho';
  let caiu = 0; for (const x of [novoDono.c, estranho.c]) x.on('disconnect', () => { caiu++; });
  f = await aplicar(d, e.ticket, OUTRA, novoDono.token, { ciente: true });
  checks.donoRestaura = f.ok && f.contas === 2 && f.mesmaSenha === false;
  checks.semIdentidadeAntiga = (await pedir(estranho.c, 'message:send', { channelId: 'ch-geral', content: 'sou outro' })).ok === false;
  await espera(700);
  checks.todosReconectam = caiu === 2;
  const x = await conectar(d);
  checks.tokenDeOutraPessoaNaoVale = (await pedir(x, 'auth:resume', { token: estranho.token })).ok === false && (await pedir(x, 'auth:resume', { token: novoDono.token })).ok === false;
  x.close();
  checks.senhaDoBackupVale = (await entrar(d, '1', SENHA)).ok && !(await entrar(d, '1', OUTRA)).ok;
  const dd = new DatabaseSync(path.join(d.dir, 'nitegr.db'), { readOnly: true });
  checks.armadilhasFicaramDeFora = !dd.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger', 'view')").get()
    && !dd.prepare("SELECT 1 FROM moderacao WHERE dados LIKE '%..%' UNION SELECT 1 FROM anexos WHERE chave LIKE '%..%'").get();
  dd.close();

  // desligamento limpo: a mensagem acabou de ser enviada, ainda dentro dos 300 ms da gravação agendada
  const t = await conectar(d), l = await pedir(t, 'auth:login', { id: '2', password: SENHA });
  await pedir(t, 'auth:resume', { token: l.token });
  await pedir(t, 'rules:accept');
  const m = await pedir(t, 'message:send', { channelId: 'ch-geral', content: 'última antes de desligar' });
  d.p.send('SIGTERM');
  checks.desligaSemErro = (await d.saiu) === 0;
  checks.semSobraDoWal = !fs.existsSync(path.join(d.dir, 'nitegr.db-wal'));
  const fim = new DatabaseSync(path.join(d.dir, 'nitegr.db'), { readOnly: true });
  checks.sigtermGravaTudo = m.ok && !!fim.prepare("SELECT 1 FROM mensagens WHERE texto = 'última antes de desligar'").get();
  fim.close();
  if (!m.ok) console.error('  mensagem recusada:', m.error);

  // sessão encerrada depois do backup não volta a valer quando o dono restaura
  const dois = await conectar(a), ld = await pedir(dois, 'auth:login', { id: '2', password: SENHA });
  await pedir(dois, 'auth:resume', { token: ld.token });
  await pedir(amigo.c, 'auth:logout');
  e = await enviar(a, completo, dono.token);
  f = await aplicar(a, e.ticket, SENHA, dono.token);
  const z = await conectar(a);
  checks.sessaoEncerradaContinuaEncerrada = f.ok && (await pedir(z, 'auth:resume', { token: amigo.token })).ok === false && (await pedir(z, 'auth:resume', { token: dono.token })).ok === true;
  z.close(); dois.close();

  // limite de tamanho (1 MB neste servidor): o que não cabe fica de fora e é avisado; envio enorme é recusado
  await fetch(a.url + '/api/upload?name=grande.bin&type=application/octet-stream', { method: 'POST', headers: bearer(dono.token), body: crypto.randomBytes(850000) });
  r = await baixar(true);
  checks.limiteDoCompleto = r.status === 200 && Number(r.headers.get('x-nitegr-anexos')) === 1 && r.headers.get('x-nitegr-anexos-fora') === '1' && (await r.arrayBuffer()).byteLength <= 1050624;
  checks.envioGrandeDemais = (await enviar(a, Buffer.alloc(3 * 1048576), dono.token)).status === 413;
  await parar(a);

  // ---------- queda e erro no meio da troca ----------
  for (const [queda, esperado] of [['antes', 'Dona Nova'], ['depois', 'Dona Original,Amigo'], ['erro', 'Dona Nova']]) {
    const dir = pasta('q-' + queda);
    const q = await ligar(dir, { QUEDA: queda });
    const n = await conta(q, 'Dona Nova');
    e = await enviar(q, completo, n.token);
    const res = await aplicar(q, e.ticket, SENHA, n.token).catch(() => null);
    if (queda === 'erro') {
      checks.erroMantemTudo = res?.status === 500 && (await entrar(q, '1', SENHA)).ok && !fs.existsSync(path.join(dir, 'anexos', anexo.id));
      // continua gravando no banco de antes
      checks.erroContinuaGravando = (await (await fetch(q.url + '/api/health')).json()).saving && (await conta(q, 'Segunda')).id === '2';
    } else await q.saiu;
    await parar(q);
    const depois = await ligar(dir);
    checks['queda_' + queda] = (await entrar(depois, '1', SENHA)).ok && noDisco(dir).ok && noDisco(dir).nomes === esperado + (queda === 'erro' ? ',Segunda' : '');
    checks['sobras_' + queda] = !fs.existsSync(path.join(dir, 'nitegr.db.restaurando')) && !fs.existsSync(path.join(dir, 'restaurando'));
    await parar(depois);
  }

  // ---------- backup de versão antiga: menos tabelas e colunas, índice de busca e nomes velhos ----------
  const velho = mexer(Buffer.alloc(0), (k) => {
    k.exec(`CREATE TABLE usuarios (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, id INTEGER, nome TEXT, dados TEXT NOT NULL);
      CREATE TABLE mensagens (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, canal TEXT, id TEXT, texto TEXT, dados TEXT NOT NULL);
      CREATE TABLE servidores (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, dados TEXT NOT NULL);
      CREATE TABLE config (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, dados TEXT NOT NULL);
      CREATE VIRTUAL TABLE mensagens_fts USING fts5(canal, texto, content = 'mensagens', content_rowid = 'rowid');`);
    const [sal, h] = [crypto.randomBytes(16).toString('hex'), ''];
    const hash = sal + ':' + crypto.scryptSync(SENHA, sal, 64).toString('hex') + h;
    k.prepare('INSERT INTO usuarios (chave, id, nome, dados) VALUES (?,?,?,?)').run('1', 1, 'Veterana', JSON.stringify({ id: '1', displayName: 'Veterana', points: 55, friends: 'estragado', password: { hash, mode: 'fixed' } }));
    k.prepare('INSERT INTO usuarios (chave, id, nome, dados) VALUES (?,?,?,?)').run('7', 7, 'Sete', JSON.stringify({ id: '7', displayName: 'Sete', points: 1 }));
    k.prepare('INSERT INTO mensagens (chave, canal, id, texto, dados) VALUES (?,?,?,?,?)').run('ch-geral/m1', 'ch-geral', 'm1', 'oi', JSON.stringify({ id: 'm1', channelId: 'ch-geral', authorId: '1', content: 'oi', createdAt: 5 }));
    k.prepare('INSERT INTO servidores (chave, dados) VALUES (?,?)').run('srv-geral', JSON.stringify({ id: 'srv-geral', name: 'DiscordGR', ownerId: '1', roles: [], members: { 1: ['role-everyone'] }, channels: [{ id: 'ch-geral', name: 'geral', type: 'text' }] }));
  });
  const o = await ligar(pasta('o'), { NITEGR_DISCO: 'volatil' });
  e = await enviar(o, velho);
  f = await aplicar(o, e.ticket, SENHA);
  const vet = await conectar(o), lv = await pedir(vet, 'auth:login', { id: '1', password: SENHA });
  const ev = await pedir(vet, 'auth:resume', { token: lv.token });
  checks.versaoAntiga = f.ok && f.contas === 2 && f.mensagens === 1 && ev.me?.points === 55 && Array.isArray(ev.me?.friends) && ev.servers[0].name === 'Suporte NiteGR';
  checks.lembreteDepoisDe24h = !!ev.lembreteBackup;
  checks.versaoAntigaProximoId = (await conta(o, 'Oitava')).id === '8';
  vet.close();
  await parar(o);

  // ---------- com a chave do dono, só ela libera a restauração no servidor vazio ----------
  const ch = await ligar(pasta('ch'), { NITEGR_CHAVE_DONO: 'chaveDoDono123' });
  checks.avisaDaChave = (await (await fetch(ch.url + '/api/restaurar')).json()).chave === true;
  e = await enviar(ch, completo);
  checks.semChaveRecusa = (await aplicar(ch, e.ticket, SENHA)).status === 403;
  checks.chaveErradaRecusa = (await aplicar(ch, e.ticket, SENHA, null, { chave: 'outra12345' })).status === 403;
  f = await aplicar(ch, e.ticket, SENHA, null, { chave: 'chaveDoDono123' });
  checks.chaveCertaRestaura = f.ok === true && (await entrar(ch, '1', SENHA)).ok === true;
  await parar(ch);

  const falhas = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  if (falhas.length) throw new Error('falharam: ' + falhas.join(', '));
  console.log(`  restauração: OK (${Object.keys(checks).length} verificações)`);
})().catch(e => { console.error('  restauração: FALHOU —', e.message, '\n', Object.entries(checks).filter(([, v]) => !v).map(([k]) => k).join(', ')); process.exitCode = 1; })
  .finally(async () => {
    for (const p of filhos) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
    await espera(300);
    try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }); } catch {}
    process.exit();
  });
