// Banco de dados do NiteGR (SQLite).
//
// O servidor continua trabalhando com os dados na memória, e este módulo grava
// cada mudança no arquivo nitegr.db: só as linhas que mudaram, numa transação,
// com o modo WAL do SQLite. Se o PC desligar no meio, o banco continua inteiro.
//
// A tabela "usuarios" tem colunas legíveis (admin = 1/0, gr = 1/0, cristais...).
// Dá para abrir o arquivo no "DB Browser for SQLite" e editar essas colunas;
// o servidor percebe a mudança em poucos segundos, mesmo ligado.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { env, ROOT } = require('./ambiente');

function appDir(winName, unixName) {
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), winName);
  return path.join(os.homedir(), unixName);
}

const CUSTOM_DIR = env('DADOS');
const DATA_DIR = CUSTOM_DIR ? path.resolve(CUSTOM_DIR) : appDir('NiteGR-Servidor', '.nitegr-servidor');
const DB_PATH = path.join(DATA_DIR, 'nitegr.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const JSON_FALLBACK = path.join(DATA_DIR, 'db.json');
// Gravada no arquivo (PRAGMA user_version). Aumente só quando um banco novo não puder ser lido por
// um servidor antigo: a restauração recusa backups de uma versão maior que a sua.
const VERSAO_ESQUEMA = 3;
const KEEP_BACKUPS = Math.max(5, Number(env('BACKUPS')) || 48);
const DIAS_DE_BACKUP = 14; // além desses, fica o último de cada dia das duas últimas semanas
// teto de espaço dos backups: os mais antigos saem primeiro, mas sempre ficam pelo menos 5
const MAX_BACKUP_BYTES = Math.max(100, Number(env('BACKUPS_MB')) || 4096) * 1024 * 1024;
// cópia extra dos backups em outra pasta/drive (opcional): NITEGR_BACKUP_ESPELHO
const BACKUP_MIRROR = env('BACKUP_ESPELHO') ? path.resolve(env('BACKUP_ESPELHO')) : null;

// Pastas onde pode existir o banco do app antigo (DiscordGR). Só lemos delas.
function legacyDirs() {
  const dirs = [DATA_DIR];
  if (process.env.DISCORDGR_DADOS) dirs.push(path.resolve(process.env.DISCORDGR_DADOS));
  else if (!CUSTOM_DIR) dirs.push(appDir('DiscordGR-Servidor', '.discordgr-servidor'));
  return [...new Set(dirs)];
}

// ---------- driver ----------
function loadDriver() {
  // 1) SQLite que já vem no Node (22.13 ou mais novo)
  const origEmit = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    const text = String(w && w.message || w);
    if (/sqlite/i.test(text)) return;
    return origEmit.call(process, w, ...rest);
  };
  try {
    const { DatabaseSync } = require('node:sqlite');
    return { name: 'node:sqlite', open: (file, opts) => opts ? new DatabaseSync(file, opts) : new DatabaseSync(file) };
  } catch { /* Node antigo */ } finally {
    setTimeout(() => { process.emitWarning = origEmit; }, 0);
  }
  // 2) pacote better-sqlite3 (instalado pelo npm install)
  try {
    const Better = require('better-sqlite3');
    return { name: 'better-sqlite3', open: (file, opts) => opts ? new Better(file, opts) : new Better(file) };
  } catch { /* não instalado */ }
  return null;
}

// ---------- utilidades ----------
const pad = (n) => String(n).padStart(2, '0');
function fmtDate(ms) {
  if (!ms) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function parseDate(text) {
  if (text === null || text === undefined || text === '') return 0;
  if (typeof text === 'number') return text;
  const t = new Date(String(text).trim().replace(' ', 'T')).getTime();
  return Number.isFinite(t) ? t : 0;
}
const bit = (v) => (v ? 1 : 0);
const sqlVal = (v) => (v === undefined ? null : typeof v === 'boolean' ? bit(v) : v);

// Assinatura de 53 bits (cyrb53) do que já está gravado. Guardar só o número, em vez do
// texto inteiro de cada linha, evita manter uma segunda cópia do banco na memória.
function signature(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

// ---------- esquema ----------
// Cada tabela tem: chave (texto, única), pos (ordem na lista), dados (o registro completo em JSON)
// e colunas extras para leitura/edição fácil.
function grActive(u) { return !!(u.gr && u.gr.tier && u.gr.tier !== 'none' && (u.gr.lifetime || u.gr.expiresAt > Date.now())); }

function buildTables(ctx) {
  return [
    {
      name: 'usuarios', kind: 'map', get: (db) => db.users,
      cols: {
        id: 'INTEGER', nome: 'TEXT', criado_em: 'TEXT', ultimo_acesso: 'TEXT',
        criador: 'INTEGER', admin: 'INTEGER', gr: 'INTEGER', gr_plano: 'TEXT', gr_vitalicio: 'INTEGER', gr_expira_em: 'TEXT',
        cristais: 'INTEGER', xp: 'INTEGER', banido: 'INTEGER', silenciado: 'INTEGER', senha_temporaria: 'INTEGER', amigos: 'INTEGER'
      },
      row: (u) => ({
        id: Number(u.id), nome: u.displayName || '', criado_em: fmtDate(u.createdAt), ultimo_acesso: fmtDate(u.lastSeen),
        criador: bit(u.id === '1'), admin: bit(ctx.isAdmin(u.id)), gr: bit(grActive(u)), gr_plano: grActive(u) ? u.gr.tier : 'none',
        gr_vitalicio: bit(u.gr?.lifetime), gr_expira_em: u.gr?.lifetime ? null : fmtDate(u.gr?.expiresAt),
        cristais: Math.round(Number(u.points) || 0), xp: Math.round(Number(u.xp) || 0),
        banido: bit(ctx.isBanned(u.id)), silenciado: bit(u.globalMuteUntil > Date.now()),
        senha_temporaria: bit(u.password?.mode === 'temp'), amigos: (u.friends || []).length
      })
    },
    {
      name: 'sessoes', kind: 'map', get: (db) => db.sessions,
      cols: { usuario_id: 'INTEGER', expira_em: 'TEXT' },
      row: (s) => ({ usuario_id: Number(s.uid), expira_em: fmtDate(s.expiresAt) })
    },
    {
      name: 'mensagens', kind: 'nested', get: (db) => db.messages,
      cols: { canal: 'TEXT', id: 'TEXT', autor_id: 'TEXT', enviada_em: 'TEXT', texto: 'TEXT' },
      row: (m, canal) => ({ canal, id: m.id, autor_id: m.authorId, enviada_em: fmtDate(m.createdAt), texto: String(m.content || '').slice(0, 200) })
    },
    {
      name: 'servidores', kind: 'list', get: (db) => db.servers, set: (db, v) => { db.servers = v; },
      cols: { nome: 'TEXT', dono_id: 'TEXT', membros: 'INTEGER' },
      row: (s) => ({ nome: s.name, dono_id: s.ownerId, membros: Object.keys(s.members || {}).length })
    },
    { name: 'grupos', kind: 'list', get: (db) => db.groups, set: (db, v) => { db.groups = v; }, cols: { nome: 'TEXT' }, row: (g) => ({ nome: g.name || '' }) },
    { name: 'anexos', kind: 'map', get: (db) => db.uploads, cols: { dono_id: 'TEXT', nome: 'TEXT', tamanho: 'INTEGER' }, row: (a) => ({ dono_id: a.ownerId, nome: a.name, tamanho: a.size || 0 }) },
    {
      name: 'banimentos', kind: 'list', get: (db) => db.platformBans, set: (db, v) => { db.platformBans = v; },
      cols: { usuario_id: 'TEXT', ativo: 'INTEGER', permanente: 'INTEGER', automatico: 'INTEGER', motivo: 'TEXT', expira_em: 'TEXT' },
      row: (b) => ({ usuario_id: b.uid, ativo: bit(b.active && (!b.expiresAt || b.expiresAt > Date.now())), permanente: bit(!b.expiresAt), automatico: bit(b.auto), motivo: b.reason || '', expira_em: fmtDate(b.expiresAt) })
    },
    { name: 'itens_loja', kind: 'list', get: (db) => db.shopItems, set: (db, v) => { db.shopItems = v; }, cols: { nome: 'TEXT', categoria: 'TEXT', preco: 'INTEGER' }, row: (i) => ({ nome: i.name, categoria: i.category, preco: i.price || 0 }) },
    { name: 'denuncias', kind: 'list', get: (db) => db.reports, set: (db, v) => { db.reports = v; }, cols: {}, row: () => ({}) },
    { name: 'pedidos_suporte', kind: 'list', get: (db) => db.tickets, set: (db, v) => { db.tickets = v; }, cols: { usuario_id: 'TEXT', tipo: 'TEXT', situacao: 'TEXT', titulo: 'TEXT' }, row: (t) => ({ usuario_id: t.uid, tipo: t.kind, situacao: t.status, titulo: t.title }) },
    { name: 'ideias', kind: 'list', get: (db) => db.ideias, set: (db, v) => { db.ideias = v; }, cols: { usuario_id: 'TEXT', situacao: 'TEXT', votos: 'INTEGER', titulo: 'TEXT' }, row: (i) => ({ usuario_id: i.uid, situacao: i.situacao, votos: i.votos.length, titulo: i.titulo }) },
    { name: 'temas', kind: 'list', get: (db) => db.temas, set: (db, v) => { db.temas = v; }, cols: { usuario_id: 'TEXT', nome: 'TEXT', usos: 'INTEGER' }, row: (t) => ({ usuario_id: t.uid, nome: t.nome, usos: t.usos.length }) },
    { name: 'registro_adm', kind: 'list', get: (db) => db.adminLog, set: (db, v) => { db.adminLog = v; }, cols: { acao: 'TEXT' }, row: (e) => ({ acao: e.action || '' }) },
    { name: 'moderacao', kind: 'list', get: (db) => db.flags, set: (db, v) => { db.flags = v; }, cols: { usuario_id: 'TEXT', resultado: 'TEXT' }, row: (f) => ({ usuario_id: f.uid, resultado: f.verdict }) },
    { name: 'config', kind: 'meta', get: (db) => db.meta, cols: {}, row: () => ({}) }
  ];
}

// colunas de "usuarios" que podem ser editadas direto no banco
const EDITABLE_USER_COLS = ['nome', 'cristais', 'admin', 'gr', 'gr_plano', 'gr_vitalicio', 'gr_expira_em'];

function entriesOf(t, db) {
  const out = [];
  const src = t.get(db);
  if (t.kind === 'map') for (const [k, v] of Object.entries(src || {})) out.push([k, 0, v, t.row(v)]);
  else if (t.kind === 'list') (src || []).forEach((v, i) => out.push([String(v.id ?? i), i, v, t.row(v)]));
  else if (t.kind === 'meta') for (const [k, v] of Object.entries(src || {})) out.push([k, 0, v, {}]);
  return out;
}

// Abre um arquivo só para validar (não altera o banco em uso).
function verifyDbFile(openDb, file) {
  if (!file || !fs.existsSync(file)) return false;
  let c = null;
  try {
    c = openDb(file, { readOnly: true });
    const r = c.prepare('PRAGMA quick_check').get();
    return !!r && String(Object.values(r)[0]).toLowerCase() === 'ok';
  } catch {
    return false;
  } finally {
    try { c && c.close(); } catch {}
  }
}

// Aceita também os backups com o nome antigo; ordena pela data que está no nome.
const backupDate = (n) => n.replace(/^(nitegr|discordgr)-/, '');
function listDirBackups(dir) {
  try {
    return fs.readdirSync(dir).filter(n => /^(nitegr|discordgr)-.*\.(db|json)$/.test(n))
      .sort((a, b) => (backupDate(a) < backupDate(b) ? 1 : -1));
  } catch { return []; }
}

// Apaga só os backups feitos pelo NiteGR: os do app antigo nunca são tocados.
function pruneBackups(dir) {
  let total = 0, kept = 0;
  const dias = new Set(), limite = fmtDate(Date.now() - DIAS_DE_BACKUP * 86400000).slice(0, 10);
  for (const [i, name] of listDirBackups(dir).filter(n => n.startsWith('nitegr-')).entries()) {
    const file = path.join(dir, name), dia = backupDate(name).slice(0, 10);
    const fica = i < KEEP_BACKUPS || (dia > limite && !dias.has(dia)); // do mais novo para o mais antigo: o primeiro do dia é o mais novo dele
    dias.add(dia);
    try {
      const { size } = fs.statSync(file);
      if (!fica || (kept >= 5 && total + size > MAX_BACKUP_BYTES)) { fs.unlinkSync(file); continue; }
      total += size;
      kept++;
    } catch { /* arquivo em uso: tenta no próximo */ }
  }
}

// ---------- banco do app antigo (DiscordGR) ----------
// Copia os dados antigos para o arquivo novo. O original nunca é aberto pelo SQLite,
// movido ou apagado: só lido byte a byte. A cópia entra em uso apenas depois de conferida.
const statKey = (file) => { try { const s = fs.statSync(file); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; } };
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const dropFiles = (base) => { for (const ext of ['', '-wal', '-shm']) fs.rmSync(base + ext, { force: true }); };

// Índice de busca das versões antigas: a busca agora usa as mensagens já carregadas na
// memória (as mesmas do arquivo). Sem ele o banco fica menor e grava mais rápido.
function dropSearchIndex(conn) {
  conn.exec('DROP TRIGGER IF EXISTS mensagens_ai; DROP TRIGGER IF EXISTS mensagens_ad; DROP TRIGGER IF EXISTS mensagens_au;');
  conn.exec('DROP TABLE IF EXISTS mensagens_fts; DROP INDEX IF EXISTS mensagens_canal;');
}

function copyLegacy(driver, src, tmp) {
  // se o app antigo estiver gravando agora, espera um momento e copia de novo
  for (let attempt = 0; attempt < 8; attempt++) {
    dropFiles(tmp);
    const before = statKey(src) + statKey(src + '-wal');
    fs.copyFileSync(src, tmp);
    // o -wal tem as últimas gravações; o -shm vai junto só para a cópia ficar completa,
    // mas é descartado: o SQLite o recria a partir do -wal
    if (fs.existsSync(src + '-wal')) fs.copyFileSync(src + '-wal', tmp + '-wal');
    if (before === statKey(src) + statKey(src + '-wal')) break;
    sleepSync(250);
  }
  const c = driver.open(tmp);
  try {
    c.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    dropSearchIndex(c);
    if (Object.values(c.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw new Error('arquivo danificado');
    const n = c.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n;
    c.exec('PRAGMA journal_mode = DELETE'); // junta tudo num arquivo só antes de renomear
    return n;
  } finally { c.close(); }
}

function migrateLegacy(driver) {
  if (fs.existsSync(DB_PATH)) return null;
  const dir = legacyDirs().find(d => fs.existsSync(path.join(d, 'discordgr.db')));
  if (!dir) {
    // sem SQLite antigo: aproveita o db.json do modo reserva, se houver
    const old = legacyDirs().map(d => path.join(d, 'db.json')).find(f => f !== JSON_FALLBACK && fs.existsSync(f));
    if (old && !fs.existsSync(JSON_FALLBACK)) fs.copyFileSync(old, JSON_FALLBACK);
    return null;
  }
  const tmp = DB_PATH + '.copiando';
  const sources = [path.join(dir, 'discordgr.db'), ...listDirBackups(path.join(dir, 'backups')).filter(n => n.endsWith('.db')).map(n => path.join(dir, 'backups', n))];
  const errors = [];
  for (const src of sources) {
    try {
      const users = copyLegacy(driver, src, tmp);
      fs.renameSync(tmp, DB_PATH);
      dropFiles(tmp);
      console.log(`[banco] Dados do app antigo copiados de ${src} (${users} contas). O arquivo antigo continua intacto.`);
      return src;
    } catch (e) {
      errors.push(`${path.basename(src)}: ${e.message}`);
      try { dropFiles(tmp); } catch {}
    }
  }
  if (env('IGNORAR_BANCO_ANTIGO') === '1') return null;
  // começar vazio aqui pareceria perda de dados: melhor parar e explicar
  throw new Error(`Encontrei o banco antigo em ${dir}, mas não consegui copiar (${errors[0]}). `
    + 'Nada foi apagado. Feche o app antigo e tente de novo, ou defina NITEGR_IGNORAR_BANCO_ANTIGO=1 para começar um banco novo.');
}

// O erro é do conteúdo do arquivo? 11 e 26 são SQLITE_CORRUPT e SQLITE_NOTADB; o better-sqlite3 dá o nome por extenso.
const estragou = (e) => !!e.danificado || [11, 26].includes(e.errcode & 255) || /^SQLITE_(CORRUPT|NOTADB)/.test(String(e.code));

// ======================================================================
function openDatabase() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const driver = loadDriver();
  if (!driver) return null;
  dropFiles(DB_PATH + '.restaurando'); // restauração interrompida antes da troca: o banco em uso é o certo
  migrateLegacy(driver);

  let conn;
  const tryOpen = () => {
    conn = driver.open(DB_PATH);
    conn.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 4000;');
    const r = conn.prepare('PRAGMA quick_check').get();
    if (r && Object.values(r)[0] !== 'ok') throw Object.assign(new Error('arquivo danificado'), { danificado: true });
  };
  try {
    tryOpen();
  } catch (err) {
    try { conn && conn.close(); } catch {}
    // disco cheio, arquivo preso ou sem permissão passa sozinho: só dano de verdade troca o banco pelo backup
    if (!estragou(err)) throw new Error(`Não foi possível abrir o banco ${DB_PATH}: ${err.message}. Nada foi alterado.`);
    const bad = DB_PATH + '.danificado-' + Date.now();
    try { fs.renameSync(DB_PATH, bad); } catch (e) {
      // arquivo preso por outro programa não é banco danificado: não troca nada
      throw new Error(`Não foi possível abrir o banco ${DB_PATH}: ${err.message} (${e.message})`);
    }
    for (const ext of ['-wal', '-shm']) try { fs.renameSync(DB_PATH + ext, bad + ext); } catch {}
    console.error(`[banco] O banco estava danificado (${err.message}). Cópia guardada em ${bad}.`);
    // tenta os backups do mais novo para o mais antigo, validando cada um antes de restaurar.
    // Se o disco principal morreu, o espelho (outro disco/pasta) entra na fila também.
    const candidates = [
      ...listDirBackups(BACKUP_DIR).filter(n => n.endsWith('.db')).map(name => ({ name, dir: BACKUP_DIR })),
      ...(BACKUP_MIRROR ? listDirBackups(BACKUP_MIRROR).filter(n => n.endsWith('.db')).map(name => ({ name, dir: BACKUP_MIRROR })) : [])
    ];
    let restored = null;
    for (const { name, dir } of candidates) {
      const src = path.join(dir, name);
      if (!verifyDbFile(driver.open, src)) {
        console.error(`[banco] O backup ${name} (${path.basename(dir)}) também está inválido. Tentando o anterior.`);
        continue;
      }
      const novo = DB_PATH + '.restaurando'; // copia ao lado e só depois troca: uma queda no meio não deixa meio banco
      try { fs.copyFileSync(src, novo); fs.renameSync(novo, DB_PATH); restored = `${path.basename(dir)}/${name}`; break; } catch (e) { console.error(`[banco] Não deu para restaurar ${name}: ${e.message}`); }
    }
    if (restored) console.error(`[banco] Restaurado o backup ${restored}.`);
    else if (env('COMECAR_VAZIO') === '1') console.error('[banco] Nenhum backup válido encontrado — o servidor vai começar com um banco vazio.');
    else {
      dropFiles(DB_PATH + '.restaurando');
      for (const ext of ['', '-wal', '-shm']) try { fs.renameSync(bad + ext, DB_PATH + ext); } catch {}
      throw new Error(`O banco ${DB_PATH} está danificado (${err.message}) e nenhum backup serviu. Nada foi apagado. `
        + 'Coloque um backup bom no lugar dele, ou defina NITEGR_COMECAR_VAZIO=1 para começar um banco vazio (o danificado fica guardado ao lado).');
    }
    tryOpen();
  }
  return { conn, driver: driver.name, openDb: driver.open };
}

function listBackups() {
  return listDirBackups(BACKUP_DIR);
}

// abre um arquivo avulso (usado para montar o banco restaurado antes da troca)
function openLoose(file) {
  const driver = loadDriver();
  if (!driver) return null;
  dropFiles(file);
  const conn = driver.open(file);
  conn.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;');
  return { conn, driver: driver.name, openDb: driver.open };
}

// Cria as tabelas e colunas que faltam: o arquivo pode ser de uma versão anterior.
function prepararTabelas(conn, tables) {
  for (const t of tables) {
    const extra = Object.entries(t.cols).map(([c, type]) => `, ${c} ${type}`).join('');
    conn.exec(`CREATE TABLE IF NOT EXISTS ${t.name} (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0${extra}, dados TEXT NOT NULL)`);
    const have = new Set(conn.prepare(`PRAGMA table_info(${t.name})`).all().map(r => r.name));
    for (const [c, type] of Object.entries(t.cols)) if (!have.has(c)) conn.exec(`ALTER TABLE ${t.name} ADD COLUMN ${c} ${type}`);
  }
}

// Põe num arquivo de banco as mudanças que o cofre guardou depois da foto. Devolve quantas contas ficaram.
function aplicarDiario(file, linhas) {
  const driver = loadDriver();
  if (!driver) throw new Error('SQLite indisponível');
  if (!verifyDbFile(driver.open, file)) throw new Error('arquivo danificado');
  const conn = driver.open(file);
  try {
    const feito = {}, puladas = new Map(), tables = buildTables({ isAdmin: () => false, isBanned: () => false });
    prepararTabelas(conn, tables);
    for (const t of tables) {
      const cols = ['chave', 'pos', ...Object.keys(t.cols), 'dados'];
      feito[t.name] = {
        n: cols.length,
        poe: conn.prepare(`INSERT INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(chave) DO UPDATE SET ${cols.slice(1).map(c => `${c} = excluded.${c}`).join(', ')}`),
        tira: conn.prepare(`DELETE FROM ${t.name} WHERE chave = ?`)
      };
    }
    conn.exec('BEGIN IMMEDIATE');
    for (const [tabela, chave, valores] of linhas) {
      const f = feito[tabela];
      if (!f) { puladas.set(tabela, (puladas.get(tabela) || 0) + 1); continue; } // tabela de uma versão mais nova
      if (valores && valores.length !== f.n - 1) throw new Error('mudança desconhecida em ' + tabela);
      if (valores) f.poe.run(chave, ...valores); else f.tira.run(chave);
    }
    conn.exec('COMMIT');
    for (const [tabela, n] of puladas) console.warn(`[banco] ${n} mudança(s) da tabela ${tabela} ficaram de fora: esta versão não a conhece.`);
    if (Object.values(conn.prepare('PRAGMA quick_check').get())[0] !== 'ok') throw new Error('arquivo danificado');
    return conn.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n;
  } finally { conn.close(); }
}

// Cria o objeto de persistência. ctx = { isAdmin(uid), isBanned(uid) }
function createPersistence(ctx, looseFile = null) {
  const opened = looseFile ? openLoose(looseFile) : openDatabase();
  if (!opened) return null;
  const { conn, driver, openDb } = opened;
  const tables = buildTables(ctx);

  prepararTabelas(conn, tables);
  if (conn.prepare('PRAGMA user_version').get().user_version < VERSAO_ESQUEMA) conn.exec(`PRAGMA user_version = ${VERSAO_ESQUEMA}`);
  try { dropSearchIndex(conn); }
  catch (e) { console.error('[banco] Não deu para remover o índice de busca antigo:', e.message); }

  const stmts = {};
  for (const t of tables) {
    const cols = ['chave', 'pos', ...Object.keys(t.cols), 'dados'];
    stmts[t.name] = {
      cols: Object.keys(t.cols),
      upsert: conn.prepare(`INSERT INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
        ON CONFLICT(chave) DO UPDATE SET ${cols.slice(1).map(c => `${c} = excluded.${c}`).join(', ')}`),
      del: conn.prepare(`DELETE FROM ${t.name} WHERE chave = ?`),
      // mensagens usam o rowid (ordem de inserção, estável) para não precisar
      // reescrever a posição de todo o histórico quando o canal é podado
      all: conn.prepare(`SELECT * FROM ${t.name} ORDER BY ${t.name === 'mensagens' ? 'rowid' : 'pos, rowid'}`)
    };
  }

  // o que já está gravado: tabela -> (chave -> assinatura da linha). Mensagens ficam em msgState.
  const written = new Map(tables.map(t => [t.name, new Map()]));
  const userCols = new Map(); // id -> colunas editáveis como estão no arquivo

  function isEmpty() {
    return !conn.prepare('SELECT 1 FROM usuarios LIMIT 1').get() && !conn.prepare('SELECT 1 FROM config LIMIT 1').get();
  }

  const rowSig = (pos, colVals, dados) => signature(pos + '|' + JSON.stringify(colVals) + '|' + dados);

  // ---------- leitura ----------
  function load() {
    const db = { meta: {}, users: {}, sessions: {}, messages: {}, uploads: {}, servers: [], groups: [], reports: [], platformBans: [], adminLog: [], shopItems: [], flags: [], tickets: [], ideias: [], temas: [] };
    const edits = [];
    for (const t of tables) {
      const cache = written.get(t.name);
      const cols = stmts[t.name].cols;
      if (t.kind === 'list') t.set(db, []);
      // iterate() lê linha por linha, sem montar a tabela inteira na memória
      const all = stmts[t.name].all;
      for (const r of all.iterate ? all.iterate() : all.all()) {
        let value;
        try { value = JSON.parse(r.dados); } catch { console.error(`[banco] linha inválida em ${t.name}: ${r.chave}`); continue; }
        const sig = rowSig(Number(r.pos), cols.map(c => r[c]), r.dados);
        if (t.kind === 'nested') {
          (db.messages[r.canal] ||= []).push(value);
          stateOf(r.canal).sigs.set(String(value.id), sig);
          continue;
        }
        if (t.kind === 'map') t.get(db)[r.chave] = value;
        else if (t.kind === 'list') t.get(db).push(value);
        else db.meta[r.chave] = value;
        if (t.name === 'usuarios') {
          const editable = pick(r, EDITABLE_USER_COLS);
          userCols.set(r.chave, editable);
          edits.push({ uid: r.chave, cols: editable });
        }
        cache.set(r.chave, sig);
      }
    }
    return { db, userColumns: edits };
  }

  // ---------- gravação ----------
  let lastError = null;
  let diario = null; // linhas desta gravação, para o cofre (server/cofre.js)
  const tMsg = tables.find(t => t.name === 'mensagens');
  // marcações vindas do servidor: mensagem editada, reação, fixada... (canal -> Set de ids)
  let msgMarks = new Map();
  // por canal: a lista vista na última gravação e a assinatura de cada mensagem gravada.
  // Canal parado custa só a comparação das pontas, sem re-serializar o histórico.
  const msgState = new Map();
  let forceFullScan = true, needsResync = false;
  function stateOf(canal) {
    let st = msgState.get(canal);
    if (!st) { st = { len: 0, first: null, last: null, sigs: new Map() }; msgState.set(canal, st); }
    return st;
  }

  function markMessage(channelId, messageId) {
    if (channelId === null || channelId === undefined || messageId === null || messageId === undefined) return;
    const canal = String(channelId);
    if (!msgMarks.has(canal)) msgMarks.set(canal, new Set());
    msgMarks.get(canal).add(String(messageId));
  }

  // devolve a operação de gravar a linha, ou null se ela já está igual no arquivo
  function rowOp(table, sigs, sigKey, key, pos, value, cols) {
    const dados = JSON.stringify(value);
    const colVals = stmts[table].cols.map(c => sqlVal(cols[c]));
    const sig = rowSig(pos, colVals, dados);
    if (sigs.get(sigKey) === sig) return null;
    return () => {
      diario?.push([table, key, [pos, ...colVals, dados]]);
      stmts[table].upsert.run(key, pos, ...colVals, dados);
      sigs.set(sigKey, sig);
      if (table === 'usuarios') userCols.set(key, pick(cols, EDITABLE_USER_COLS));
    };
  }
  const deleteOp = (table, sigs, sigKey, key) => () => { diario?.push([table, key]); stmts[table].del.run(key); sigs.delete(sigKey); };

  // Só grava as mensagens novas/alteradas. O histórico parado não custa CPU.
  function collectMessageOps(db, fullScan) {
    const ops = [];
    const src = db.messages || {};
    const full = fullScan || forceFullScan;
    for (const canal of Object.keys(src)) {
      const list = src[canal] || [];
      const st = stateOf(canal);
      const marks = msgMarks.get(canal);
      const idAt = (i) => (list[i] ? String(list[i].id) : null);
      const push = (m) => {
        if (!m || m.id === null || m.id === undefined) return;
        const id = String(m.id);
        const op = rowOp('mensagens', st.sigs, id, `${canal}/${id}`, 0, m, tMsg.row(m, canal));
        if (op) ops.push(op);
      };
      const drop = (id) => ops.push(deleteOp('mensagens', st.sigs, id, `${canal}/${id}`));
      const samePrefix = st.len > 0 && list.length >= st.len && idAt(0) === st.first && idAt(st.len - 1) === st.last;
      if (full || !samePrefix) {
        // mudou no meio (poda, apagamento) ou é a varredura de segurança: compara tudo
        const ids = new Set();
        for (const m of list) {
          const id = String(m?.id);
          ids.add(id);
          if (full || !st.sigs.has(id) || marks?.has(id)) push(m);
        }
        for (const id of st.sigs.keys()) if (!ids.has(id)) drop(id);
      } else {
        for (let i = st.len; i < list.length; i++) push(list[i]);
        if (marks) {
          const found = new Set();
          for (let i = 0; i < st.len; i++) { const id = idAt(i); if (marks.has(id)) { found.add(id); push(list[i]); } }
          for (const id of marks) if (!found.has(id) && st.sigs.has(id)) drop(id);
        }
      }
      st.len = list.length;
      st.first = idAt(0);
      st.last = idAt(list.length - 1);
    }
    // canais que deixaram de existir
    for (const [canal, st] of [...msgState]) {
      if (src[canal]) continue;
      for (const id of st.sigs.keys()) ops.push(deleteOp('mensagens', st.sigs, id, `${canal}/${id}`));
      ops.push(() => msgState.delete(canal));
    }
    return ops;
  }

  // Depois de uma gravação que falhou, relê do arquivo quais linhas existem de verdade:
  // assim o que foi apagado da memória também é apagado do disco na próxima tentativa.
  function resync() {
    for (const t of tables) {
      if (t.name === 'mensagens') continue;
      const cache = written.get(t.name);
      cache.clear();
      for (const r of conn.prepare(`SELECT chave FROM ${t.name}`).all()) cache.set(r.chave, null);
    }
    msgState.clear();
    for (const r of conn.prepare('SELECT canal, id FROM mensagens').all()) stateOf(r.canal).sigs.set(String(r.id), null);
    forceFullScan = true;
    needsResync = false;
  }

  function save(db, opts = {}) {
    if (needsResync) resync();
    const ops = [];
    for (const t of tables) {
      if (t.name === 'mensagens') { for (const op of collectMessageOps(db, !!opts.full)) ops.push(op); continue; }
      const cache = written.get(t.name);
      const seen = new Set();
      for (const [key, pos, value, cols] of entriesOf(t, db)) {
        seen.add(key);
        const op = rowOp(t.name, cache, key, key, pos, value, cols);
        if (op) ops.push(op);
      }
      for (const key of cache.keys()) if (!seen.has(key)) ops.push(deleteOp(t.name, cache, key, key));
    }
    if (ops.length) {
      try {
        diario = ctx.aoGravar ? [] : null;
        conn.exec('BEGIN IMMEDIATE');
        for (const op of ops) op();
        conn.exec('COMMIT');
      } catch (err) {
        try { conn.exec('ROLLBACK'); } catch {}
        needsResync = true; // as assinaturas podem ter ficado adiantadas
        lastError = err;
        throw err;
      }
    }
    lastError = null;
    forceFullScan = false;
    msgMarks = new Map();
    if (ops.length && diario) ctx.aoGravar(diario);
    diario = null;
    return ops.length;
  }

  // ---------- edições feitas por fora (DB Browser etc.) ----------
  let dataVersion = conn.prepare('PRAGMA data_version').get().data_version;
  function pollExternal() {
    const v = conn.prepare('PRAGMA data_version').get().data_version;
    if (v === dataVersion) return [];
    dataVersion = v;
    const changes = [];
    for (const r of conn.prepare(`SELECT chave, ${EDITABLE_USER_COLS.join(', ')} FROM usuarios`).all()) {
      const now = pick(r, EDITABLE_USER_COLS);
      const before = userCols.get(r.chave);
      if (!before) continue;
      const diff = {};
      for (const c of EDITABLE_USER_COLS) if (String(now[c] ?? '') !== String(before[c] ?? '')) diff[c] = now[c];
      if (Object.keys(diff).length) {
        changes.push({ uid: r.chave, cols: now, diff });
        userCols.set(r.chave, now);
        written.get('usuarios').set(r.chave, null);
      }
    }
    return changes;
  }

  // ---------- backup ----------
  function backup(reason = 'auto') {
    const d = new Date();
    const name = `nitegr-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}-${reason}.db`;
    const file = path.join(BACKUP_DIR, name);
    try { conn.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
    conn.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    // backup só vale se abrir e passar no quick_check
    if (!verifyDbFile(openDb, file)) {
      try { fs.unlinkSync(file); } catch {}
      throw new Error('o backup saiu corrompido');
    }
    // espelho opcional em outra pasta/drive (protege contra falha do disco principal)
    if (BACKUP_MIRROR) {
      try {
        fs.mkdirSync(BACKUP_MIRROR, { recursive: true });
        fs.copyFileSync(file, path.join(BACKUP_MIRROR, name));
        pruneBackups(BACKUP_MIRROR);
      } catch (e) { console.error('[banco] espelho do backup falhou:', e.message); }
    }
    pruneBackups(BACKUP_DIR);
    return name;
  }

  // cópia inteira e compacta num arquivo avulso (usada pelo cofre)
  function copiarPara(file) { conn.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); }

  // checagem de integridade do banco em uso (chamada periodicamente)
  function integrity() {
    try {
      const r = conn.prepare('PRAGMA quick_check').get();
      return !!r && String(Object.values(r)[0]).toLowerCase() === 'ok';
    } catch { return false; }
  }
  function checkpoint() {
    try { conn.exec('PRAGMA wal_checkpoint(TRUNCATE)'); return true; } catch { return false; }
  }

  function counts() {
    const n = (t) => conn.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    return { usuarios: n('usuarios'), servidores: n('servidores'), mensagens: n('mensagens'), sessoes: n('sessoes') };
  }

  function close() { try { conn.close(); } catch {} }

  // Troca o arquivo em uso por outro já pronto. O modo DELETE junta o -wal ao banco e só funciona sem
  // nenhum outro programa com o arquivo aberto: um -wal antigo ao lado do banco novo estragaria os dados.
  // A troca em si é um rename: numa queda de energia fica o banco de antes ou o novo, nunca metade.
  function swapFile(ready) {
    try {
      if (conn.prepare('PRAGMA journal_mode = DELETE').get().journal_mode !== 'delete') throw new Error('em uso');
    } catch (e) {
      try { conn.exec('PRAGMA journal_mode = WAL'); } catch {}
      throw new Error('o banco está aberto em outro programa: ' + e.message);
    }
    conn.close();
    for (const ext of ['-wal', '-shm']) fs.rmSync(DB_PATH + ext, { force: true });
    for (let i = 0; ; i++) {
      try { fs.renameSync(ready, DB_PATH); break; } catch (e) { if (i >= 5) throw e; sleepSync(100); } // antivírus segurando o arquivo
    }
    try { const d = fs.openSync(DATA_DIR, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* o Windows não sincroniza pastas */ }
  }

  return {
    driver, path: looseFile || DB_PATH, swapFile, dataDir: DATA_DIR, backupDir: BACKUP_DIR,
    keepBackups: KEEP_BACKUPS, backupMirror: BACKUP_MIRROR,
    isEmpty, load, save, copiarPara, pollExternal, backup, listBackups, counts, close, integrity, checkpoint, markMessage,
    get lastError() { return lastError; }
  };
}

function pick(obj, keys) { const o = {}; for (const k of keys) o[k] = obj[k] ?? null; return o; }

// Aplica no usuário (memória) as colunas editáveis vindas do arquivo.
// Retorna { adminWanted: bool|null, changed: bool }
function applyUserColumns(u, cols, grTiers) {
  let changed = false;
  if (typeof cols.nome === 'string' && cols.nome.trim() && cols.nome.trim().slice(0, 32) !== u.displayName) { u.displayName = cols.nome.trim().slice(0, 32); changed = true; }
  const pts = Math.max(0, Math.round(Number(cols.cristais)));
  if (Number.isFinite(pts) && pts !== Math.round(u.points || 0)) { u.points = pts; changed = true; }
  // GR
  const wantGr = Number(cols.gr) === 1;
  const active = grActive(u);
  const plano = Object.hasOwn(grTiers, cols.gr_plano ?? '') && cols.gr_plano !== 'none' ? cols.gr_plano : 'plus';
  const vital = Number(cols.gr_vitalicio) === 1;
  const exp = parseDate(cols.gr_expira_em);
  if (!wantGr && active) { u.gr = { tier: 'none', expiresAt: 0, lifetime: false }; changed = true; }
  // data que já passou não vira nada aqui: o relógio do servidor encerra o plano e avisa a pessoa
  else if (wantGr && (vital || !(exp > 0 && exp <= Date.now()))) {
    // gr = 1 sem data válida vira vitalício
    const next = !vital && exp > Date.now() ? { tier: plano, lifetime: false, expiresAt: exp } : { tier: plano, lifetime: true, expiresAt: 0 };
    if (next.tier !== u.gr?.tier || next.lifetime !== !!u.gr?.lifetime || (!next.lifetime && Math.abs((u.gr?.expiresAt || 0) - next.expiresAt) > 60000)) {
      u.gr = next; changed = true;
    }
  }
  const adminWanted = cols.admin === null || cols.admin === undefined ? null : Number(cols.admin) === 1;
  return { adminWanted, changed };
}

// ---------- modo reserva (sem SQLite): arquivo JSON gravado com segurança ----------
function createJsonFallback() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  function load() {
    if (!fs.existsSync(JSON_FALLBACK)) return null;
    try {
      return JSON.parse(fs.readFileSync(JSON_FALLBACK, 'utf-8'));
    } catch (err) {
      const bad = JSON_FALLBACK + '.danificado-' + Date.now();
      try { fs.renameSync(JSON_FALLBACK, bad); } catch {}
      console.error(`[banco] O arquivo JSON estava ilegível (${err.message}). Cópia guardada em ${bad}.`);
      const candidates = [
        ...listDirBackups(BACKUP_DIR).filter(n => n.endsWith('.json')).map(name => path.join(BACKUP_DIR, name)),
        ...(BACKUP_MIRROR ? listDirBackups(BACKUP_MIRROR).filter(n => n.endsWith('.json')).map(name => path.join(BACKUP_MIRROR, name)) : [])
      ];
      for (const file of candidates) {
        try {
          const value = JSON.parse(fs.readFileSync(file, 'utf-8'));
          fs.copyFileSync(file, JSON_FALLBACK);
          console.error(`[banco] Restaurado o backup ${path.basename(file)} (${path.basename(path.dirname(file))}).`);
          return value;
        } catch {}
      }
      console.error('[banco] Nenhum backup JSON válido encontrado.');
      return null;
    }
  }
  function save(db) {
    const tmp = JSON_FALLBACK + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, JSON.stringify(db)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    for (let i = 0; i < 5; i++) {
      try { fs.renameSync(tmp, JSON_FALLBACK); return 1; } catch (e) {
        if (i === 4) { fs.copyFileSync(tmp, JSON_FALLBACK); fs.unlinkSync(tmp); return 1; }
        const until = Date.now() + 60; while (Date.now() < until) { /* espera o antivírus soltar o arquivo */ }
      }
    }
    return 1;
  }
  function backup(reason = 'auto') {
    if (!fs.existsSync(JSON_FALLBACK)) return null;
    const d = new Date();
    const name = `nitegr-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${reason}.json`;
    const file = path.join(BACKUP_DIR, name);
    fs.copyFileSync(JSON_FALLBACK, file);
    try { JSON.parse(fs.readFileSync(file, 'utf-8')); }
    catch {
      try { fs.unlinkSync(file); } catch {}
      throw new Error('o backup saiu corrompido');
    }
    if (BACKUP_MIRROR) {
      try {
        fs.mkdirSync(BACKUP_MIRROR, { recursive: true });
        fs.copyFileSync(file, path.join(BACKUP_MIRROR, name));
        pruneBackups(BACKUP_MIRROR);
      } catch (e) { console.error('[banco] espelho do backup falhou:', e.message); }
    }
    pruneBackups(BACKUP_DIR);
    return name;
  }
  return {
    driver: 'json', path: JSON_FALLBACK, dataDir: DATA_DIR, backupDir: BACKUP_DIR,
    keepBackups: KEEP_BACKUPS, backupMirror: BACKUP_MIRROR,
    load, save, backup, pollExternal: () => [], listBackups, counts: () => null,
    integrity: () => true, checkpoint: () => true, markMessage() {}, close() {}
  };
}

// Escreve um banco novo, completo e conferido, num arquivo ao lado do atual.
function writeLoose(db, ctx) {
  const file = DB_PATH + '.restaurando';
  const p = createPersistence(ctx, file);
  if (!p) throw new Error('SQLite indisponível');
  try {
    p.save(db, { full: true });
    const n = p.counts();
    const mensagens = Object.values(db.messages).reduce((a, l) => a + new Set(l.map(m => String(m.id))).size, 0);
    if (n.usuarios !== Object.keys(db.users).length || n.mensagens !== mensagens || !p.integrity()) throw new Error('o banco restaurado não conferiu');
  } catch (e) { p.close(); dropFiles(file); throw e; }
  p.close();
  return file;
}

module.exports = { aplicarDiario, VERSAO_ESQUEMA, buildTables, writeLoose, verifyDbFile, DATA_DIR, DB_PATH, BACKUP_DIR, ROOT, createPersistence, createJsonFallback, applyUserColumns, loadDriver, fmtDate, parseDate, grActive };
