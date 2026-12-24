// Banco do app antigo (DiscordGR): o NiteGR copia tudo para o arquivo novo e o
// original continua byte a byte igual, inclusive o que só estava no -wal.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-antigo-'));
const DATABASE = JSON.stringify(path.join(__dirname, '..', 'server', 'database'));
const checks = {};
const hashDir = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(String).sort()
  .filter(n => fs.statSync(path.join(dir, n)).isFile())
  .map(n => [n, crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex')]));

// Banco no formato do app antigo, com índice de busca, aberto sem fechar: sobra um -wal
// com dados que ainda não chegaram ao arquivo principal, como numa queda de energia.
function makeOld(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const live = path.join(TMP, 'vivo-' + path.basename(dir) + '.db');
  const c = new DatabaseSync(live);
  c.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE usuarios (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, id INTEGER, nome TEXT, admin INTEGER, gr INTEGER, gr_plano TEXT, gr_vitalicio INTEGER, gr_expira_em TEXT, cristais INTEGER, dados TEXT NOT NULL);
    CREATE TABLE mensagens (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, canal TEXT, id TEXT, autor_id TEXT, enviada_em TEXT, texto TEXT, dados TEXT NOT NULL);
    CREATE TABLE config (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0, dados TEXT NOT NULL);
    CREATE VIRTUAL TABLE mensagens_fts USING fts5(canal, texto, content = 'mensagens', content_rowid = 'rowid');
    CREATE TRIGGER mensagens_ai AFTER INSERT ON mensagens BEGIN INSERT INTO mensagens_fts(rowid, canal, texto) VALUES (new.rowid, new.canal, new.texto); END;
    PRAGMA wal_checkpoint(TRUNCATE);`);
  const user = { id: '1', displayName: 'Conta Antiga', points: 777, friends: [], gr: { tier: 'none', expiresAt: 0 }, password: { hash: 'x' } };
  c.prepare('INSERT INTO usuarios (chave, id, nome, admin, gr, gr_plano, gr_vitalicio, cristais, dados) VALUES (?,?,?,?,?,?,?,?,?)').run('1', 1, 'Conta Antiga', 0, 0, 'none', 0, 777, JSON.stringify(user));
  c.prepare('INSERT INTO config (chave, dados) VALUES (?, ?)').run('nextUserId', '2');
  c.prepare('INSERT INTO config (chave, dados) VALUES (?, ?)').run('pixOrders', JSON.stringify([{ id: 'pix-velho', status: 'under_review' }]));
  const ins = c.prepare('INSERT INTO mensagens (chave, canal, id, autor_id, texto, dados) VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < 300; i++) ins.run(`ch-geral/m${i}`, 'ch-geral', 'm' + i, '1', 'oi ' + i, JSON.stringify({ id: 'm' + i, authorId: '1', content: 'oi ' + i, createdAt: i }));
  for (const ext of ['', '-wal', '-shm']) fs.copyFileSync(live + ext, path.join(dir, 'discordgr.db' + ext));
  c.close();
}
// cada caso roda num processo próprio porque a pasta é lida ao carregar o módulo
function run(env) {
  const code = `const d = require(${DATABASE}); const p = d.createPersistence({ isAdmin: () => false, isBanned: () => false });
    const { db } = p.load(); p.save(db); const integro = p.integrity(); p.close();
    console.log('RESULTADO' + JSON.stringify({ arquivo: d.DB_PATH, integro, nome: db.users['1']?.displayName, pontos: db.users['1']?.points, msgs: (db.messages['ch-geral'] || []).length, ultima: db.messages['ch-geral']?.at(-1)?.content, pix: db.meta.pixOrders?.[0]?.id }));`;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NITEGR|DISCORDGR)_/.test(k)));
  const r = spawnSync(process.execPath, ['-e', code], { env: { ...clean, ...env }, encoding: 'utf8', timeout: 60000 });
  const m = /RESULTADO(.*)/.exec(r.stdout);
  return { ...(m ? JSON.parse(m[1]) : {}), status: r.status, err: r.stderr };
}
const complete = (r) => r.integro && r.nome === 'Conta Antiga' && r.pontos === 777 && r.msgs === 300 && r.ultima === 'oi 299' && r.pix === 'pix-velho';

try {
  // 1) pastas padrão: DiscordGR-Servidor -> NiteGR-Servidor
  const home = path.join(TMP, 'home');
  const win = process.platform === 'win32';
  const oldDir = path.join(home, win ? 'DiscordGR-Servidor' : '.discordgr-servidor');
  makeOld(oldDir);
  checks.walTemDados = fs.statSync(path.join(oldDir, 'discordgr.db-wal')).size > 10000;
  const before = hashDir(oldDir);
  const env = { APPDATA: home, HOME: home, USERPROFILE: home };
  const first = run(env);
  checks.copiaCompleta = complete(first);
  checks.pastaNova = path.dirname(first.arquivo || '') === path.join(home, win ? 'NiteGR-Servidor' : '.nitegr-servidor') && path.basename(first.arquivo) === 'nitegr.db';
  checks.antigoIntacto = JSON.stringify(hashDir(oldDir)) === JSON.stringify(before);
  checks.semSobras = !fs.readdirSync(path.dirname(first.arquivo)).some(n => n.includes('copiando'));

  // 2) da segunda vez usa o novo: mudança no novo não é desfeita pela cópia antiga
  const c = new DatabaseSync(first.arquivo);
  c.exec("UPDATE usuarios SET dados = replace(dados, '777', '888')");
  c.close();
  checks.naoCopiaDeNovo = run(env).pontos === 888;
  checks.antigoAindaIntacto = JSON.stringify(hashDir(oldDir)) === JSON.stringify(before);

  // 3) pasta informada pela variável antiga: copia dentro da mesma pasta
  const custom = path.join(TMP, 'personalizada');
  makeOld(custom);
  const customBefore = hashDir(custom);
  const third = run({ ...env, DISCORDGR_DADOS: custom });
  checks.variavelAntiga = complete(third) && path.dirname(third.arquivo) === custom;
  const customAfter = hashDir(custom);
  checks.variavelAntigaIntacta = Object.entries(customBefore).every(([k, v]) => customAfter[k] === v);

  // 4) a variável nova isola: não puxa o banco padrão de ninguém
  const fourth = run({ ...env, NITEGR_DADOS: path.join(TMP, 'isolada') });
  checks.variavelNovaIsola = fourth.status === 0 && fourth.nome === undefined;

  // 5) banco antigo ilegível e sem backup: avisa e para, em vez de começar vazio
  const broken = path.join(TMP, 'quebrada');
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, 'discordgr.db'), 'isto não é um banco');
  const fifth = run({ ...env, DISCORDGR_DADOS: broken });
  checks.danificadoNaoViraVazio = fifth.status !== 0 && /Nada foi apagado/.test(fifth.err) && !fs.existsSync(path.join(broken, 'nitegr.db'));
  // 6) com um backup antigo bom ao lado, usa o backup
  fs.mkdirSync(path.join(broken, 'backups'), { recursive: true });
  fs.copyFileSync(path.join(path.dirname(first.arquivo), 'nitegr.db'), path.join(broken, 'backups', 'discordgr-2026-01-01_00-00-00-auto.db'));
  checks.usaBackupAntigo = run({ ...env, DISCORDGR_DADOS: broken }).msgs === 300;

  // 7) anexos da versão anterior ficavam dentro da pasta do programa
  const app = path.join(TMP, 'programa'), data = path.join(TMP, 'dados-anexos'), id = (c) => c.repeat(24);
  fs.mkdirSync(path.join(app, 'uploads', 'quarentena'), { recursive: true });
  fs.writeFileSync(path.join(app, 'uploads', id('a')), 'arquivo antigo');
  fs.writeFileSync(path.join(app, 'uploads', id('b')), 'sem registro no banco');
  fs.writeFileSync(path.join(app, 'uploads', id('c')), 'versão antiga');
  fs.writeFileSync(path.join(app, 'uploads', 'quarentena', 'flag-1'), 'evidência');
  fs.mkdirSync(path.join(data, 'anexos'), { recursive: true });
  fs.writeFileSync(path.join(data, 'anexos', id('c')), 'já estava na nova');
  const appBefore = hashDir(app);
  const code = `const s = require(${JSON.stringify(path.join(__dirname, '..', 'server', 'store'))});
    s.rescueUploads({ uploads: { ${id('a')}: {}, ${id('c')}: {}, ${id('d')}: {} }, flags: [{ id: 'flag-1' }] }).then(r => console.log('RESULTADO' + JSON.stringify({ ...r, pasta: s.UPLOAD_DIR })));`;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NITEGR|DISCORDGR)_/.test(k)));
  const r7 = spawnSync(process.execPath, ['-e', code], { env: { ...clean, ...env, NITEGR_RAIZ: app, NITEGR_DADOS: data }, encoding: 'utf8', timeout: 60000 });
  const out = JSON.parse(/RESULTADO(.*)/.exec(r7.stdout)?.[1] || '{}');
  const read = (n) => { try { return fs.readFileSync(path.join(data, 'anexos', n), 'utf8'); } catch { return null; } };
  checks.anexosNosDados = out.pasta === path.join(data, 'anexos') && out.files === 2 && out.failed === 0;
  checks.anexosCopiados = read(id('a')) === 'arquivo antigo' && read(path.join('quarentena', 'flag-1')) === 'evidência';
  checks.anexosSoRegistrados = read(id('b')) === null && read(id('c')) === 'já estava na nova';
  checks.anexosOrigemIntacta = JSON.stringify(hashDir(app)) === JSON.stringify(appBefore);

  const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (failed.length) { console.error('  banco antigo: FALHOU —', failed.join(', '), first.err || ''); process.exitCode = 1; }
  else console.log(`  banco antigo: OK (${Object.keys(checks).length} verificações)`);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
