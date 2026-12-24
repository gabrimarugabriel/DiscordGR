// Banco de dados do Zênite GR (SQLite).
//
// O servidor continua trabalhando com os dados na memória, e este módulo grava
// cada mudança no arquivo discordgr.db: só as linhas que mudaram, numa transação,
// com o modo WAL do SQLite. Se o PC desligar no meio, o banco continua inteiro.
//
// A tabela "usuarios" tem colunas legíveis (admin = 1/0, gr = 1/0, cristais...).
// Dá para abrir o arquivo no "DB Browser for SQLite" e editar essas colunas;
// o servidor percebe a mudança em poucos segundos, mesmo ligado.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function defaultDataDir() {
  if (process.env.DISCORDGR_DADOS) return path.resolve(process.env.DISCORDGR_DADOS);
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'DiscordGR-Servidor');
  return path.join(os.homedir(), '.discordgr-servidor');
}

const DATA_DIR = defaultDataDir();
const DB_PATH = path.join(DATA_DIR, 'discordgr.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const JSON_FALLBACK = path.join(DATA_DIR, 'db.json');
const KEEP_BACKUPS = Math.max(5, Number(process.env.DISCORDGR_BACKUPS) || 48);
// cópia extra dos backups em outra pasta/drive (opcional): DISCORDGR_BACKUP_ESPELHO
const BACKUP_MIRROR = process.env.DISCORDGR_BACKUP_ESPELHO ? path.resolve(process.env.DISCORDGR_BACKUP_ESPELHO) : null;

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
  else if (t.kind === 'nested') for (const [canal, arr] of Object.entries(src || {})) (arr || []).forEach((m, i) => out.push([`${canal}/${m.id}`, i, m, t.row(m, canal)]));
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

function listDirBackups(dir) {
  try { return fs.readdirSync(dir).filter(n => /^discordgr-.*\.(db|json)$/.test(n)).sort().reverse(); } catch { return []; }
}

// ======================================================================
function openDatabase() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const driver = loadDriver();
  if (!driver) return null;

  let conn;
  const tryOpen = () => {
    conn = driver.open(DB_PATH);
    conn.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 4000;');
    const r = conn.prepare('PRAGMA quick_check').get();
    if (r && Object.values(r)[0] !== 'ok') throw new Error('arquivo danificado');
  };
  try {
    tryOpen();
  } catch (err) {
    try { conn && conn.close(); } catch {}
    const bad = DB_PATH + '.danificado-' + Date.now();
    try { fs.renameSync(DB_PATH, bad); } catch {}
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
      try { fs.copyFileSync(src, DB_PATH); restored = `${path.basename(dir)}/${name}`; break; } catch (e) { console.error(`[banco] Não deu para restaurar ${name}: ${e.message}`); }
    }
    if (restored) console.error(`[banco] Restaurado o backup ${restored}.`);
    else console.error('[banco] Nenhum backup válido encontrado — o servidor vai começar com um banco vazio.');
    tryOpen();
  }
  return { conn, driver: driver.name, openDb: driver.open };
}

function listBackups() {
  return listDirBackups(BACKUP_DIR);
}

// Cria o objeto de persistência. ctx = { isAdmin(uid), isBanned(uid) }
function createPersistence(ctx) {
  const opened = openDatabase();
  if (!opened) return null;
  const { conn, driver, openDb } = opened;
  const tables = buildTables(ctx);

  // cria/atualiza tabelas
  for (const t of tables) {
    const extra = Object.entries(t.cols).map(([c, type]) => `, ${c} ${type}`).join('');
    conn.exec(`CREATE TABLE IF NOT EXISTS ${t.name} (chave TEXT PRIMARY KEY, pos INTEGER NOT NULL DEFAULT 0${extra}, dados TEXT NOT NULL)`);
    const have = new Set(conn.prepare(`PRAGMA table_info(${t.name})`).all().map(r => r.name));
    for (const [c, type] of Object.entries(t.cols)) if (!have.has(c)) conn.exec(`ALTER TABLE ${t.name} ADD COLUMN ${c} ${type}`);
  }
  conn.exec('CREATE INDEX IF NOT EXISTS mensagens_canal ON mensagens (canal, pos)');

  // índice de texto completo: a busca deixa de depender do que já foi carregado no navegador.
  // Triggers mantêm o índice sincronizado com a gravação incremental; se o SQLite não
  // tiver FTS5, searchMessages() cai para um LIKE feito pelo próprio SQLite.
  let ftsReady = false;
  try {
    const hadFts = !!conn.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'mensagens_fts'").get();
    conn.exec("CREATE VIRTUAL TABLE IF NOT EXISTS mensagens_fts USING fts5(canal, texto, content = 'mensagens', content_rowid = 'rowid', tokenize = 'unicode61 remove_diacritics 2')");
    conn.exec(`CREATE TRIGGER IF NOT EXISTS mensagens_ai AFTER INSERT ON mensagens BEGIN
      INSERT INTO mensagens_fts(rowid, canal, texto) VALUES (new.rowid, new.canal, new.texto);
    END`);
    conn.exec(`CREATE TRIGGER IF NOT EXISTS mensagens_ad AFTER DELETE ON mensagens BEGIN
      INSERT INTO mensagens_fts(mensagens_fts, rowid, canal, texto) VALUES ('delete', old.rowid, old.canal, old.texto);
    END`);
    conn.exec(`CREATE TRIGGER IF NOT EXISTS mensagens_au AFTER UPDATE ON mensagens BEGIN
      INSERT INTO mensagens_fts(mensagens_fts, rowid, canal, texto) VALUES ('delete', old.rowid, old.canal, old.texto);
      INSERT INTO mensagens_fts(rowid, canal, texto) VALUES (new.rowid, new.canal, new.texto);
    END`);
    if (!hadFts) conn.exec("INSERT INTO mensagens_fts(mensagens_fts) VALUES ('rebuild')");
    ftsReady = true;
  } catch (e) {
    console.error('[banco] FTS5 indisponível; a busca usará LIKE:', e.message);
    ftsReady = false;
  }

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

  // cache do que já está gravado: tabela -> (chave -> texto da linha)
  const written = new Map(tables.map(t => [t.name, new Map()]));
  const userCols = new Map(); // id -> colunas editáveis como estão no arquivo

  function isEmpty() {
    return !conn.prepare('SELECT 1 FROM usuarios LIMIT 1').get() && !conn.prepare('SELECT 1 FROM config LIMIT 1').get();
  }

  // ---------- leitura ----------
  function load() {
    const db = { meta: {}, users: {}, sessions: {}, messages: {}, uploads: {}, servers: [], groups: [], reports: [], platformBans: [], adminLog: [], shopItems: [], flags: [] };
    const edits = [];
    for (const t of tables) {
      const rows = stmts[t.name].all.all();
      const cache = written.get(t.name);
      if (t.kind === 'list') t.set(db, []);
      for (const r of rows) {
        let value;
        try { value = JSON.parse(r.dados); } catch { console.error(`[banco] linha inválida em ${t.name}: ${r.chave}`); continue; }
        if (t.kind === 'map') t.get(db)[r.chave] = value;
        else if (t.kind === 'list') t.get(db).push(value);
        else if (t.kind === 'nested') (db.messages[r.canal] ||= []).push(value);
        else if (t.kind === 'meta') db.meta[r.chave] = value;
        if (t.name === 'usuarios') {
          const cols = pick(r, EDITABLE_USER_COLS);
          userCols.set(r.chave, cols);
          edits.push({ uid: r.chave, cols });
        }
        cache.set(r.chave, null); // força regravar na primeira vez (atualiza colunas)
      }
    }
    return { db, userColumns: edits };
  }

  // ---------- gravação ----------
  let lastError = null;
  const tableByName = new Map(tables.map(t => [t.name, t]));
  // marcações vindas do servidor: mensagem editada, reação, fixada...
  const pendingMsgMarks = new Set();
  // estado incremental das mensagens: evita re-serializar o histórico inteiro a cada gravação
  const msgState = new Map();   // canal -> { ids: string[], idSet: Set }
  const msgKeys = new Map();    // canal -> Set(chave já gravada)
  let forceFullScan = true;

  function markMessage(channelId, messageId) {
    if (channelId === null || channelId === undefined) return;
    if (messageId === null || messageId === undefined) return;
    pendingMsgMarks.add(`${channelId}/${String(messageId)}`);
  }

  const deleteOp = (table, key) => () => {
    stmts[table].del.run(key);
    written.get(table).delete(key);
  };

  function rowOp(table, key, pos, value, cols) {
    const cache = written.get(table);
    const dados = JSON.stringify(value);
    const colVals = stmts[table].cols.map(c => sqlVal(cols[c]));
    const sig = pos + '|' + JSON.stringify(colVals) + '|' + dados;
    if (cache.get(key) === sig) return null;
    return () => {
      stmts[table].upsert.run(key, pos, ...colVals, dados);
      cache.set(key, sig);
      if (table === 'usuarios') userCols.set(key, pick(cols, EDITABLE_USER_COLS));
    };
  }

  // Só grava as mensagens novas/alteradas. O histórico parado não custa CPU.
  function collectMessageOps(db, fullScan) {
    const t = tableByName.get('mensagens');
    const ops = [];
    const src = db.messages || {};
    for (const [canal, raw] of Object.entries(src)) {
      const list = raw || [];
      let keys = msgKeys.get(canal);
      if (!keys) { keys = new Set(); msgKeys.set(canal, keys); }
      const st = msgState.get(canal);
      const ids = list.map(m => String(m.id));
      const idSet = new Set(ids);
      const writeIndexes = new Set();
      const removed = new Set();

      if (fullScan || forceFullScan || !st) {
        for (let i = 0; i < list.length; i++) writeIndexes.add(i);
        for (const key of keys) if (!idSet.has(key.slice(canal.length + 1))) removed.add(key);
      } else {
        const prevLen = st.ids.length;
        // caso comum: nada mudou ou só chegaram mensagens no fim
        if (prevLen <= ids.length && (prevLen === 0 || ids[prevLen - 1] === st.ids[prevLen - 1])) {
          for (let i = prevLen; i < list.length; i++) writeIndexes.add(i);
        } else {
          // mudou no meio (edição estrutural, poda, apagamento): compara conjuntos de IDs
          for (let i = 0; i < ids.length; i++) if (!st.idSet.has(ids[i])) writeIndexes.add(i);
          for (const id of st.ids) if (!idSet.has(id)) removed.add(`${canal}/${id}`);
        }
      }

      // linhas marcadas explicitamente (editar, reagir, fixar)
      for (const key of pendingMsgMarks) {
        if (!key.startsWith(canal + '/')) continue;
        const id = key.slice(canal.length + 1);
        const idx = ids.indexOf(id);
        if (idx >= 0) writeIndexes.add(idx);
        else removed.add(key);
      }

      for (const key of removed) { if (keys.has(key)) { ops.push(deleteOp('mensagens', key)); keys.delete(key); } }
      for (const i of writeIndexes) {
        const m = list[i];
        if (!m || m.id === null || m.id === undefined) continue;
        const key = `${canal}/${m.id}`;
        const op = rowOp('mensagens', key, 0, m, t.row(m, canal));
        if (op) ops.push(op);
        keys.add(key);
      }
      for (const id of ids) keys.add(`${canal}/${id}`);
      msgState.set(canal, { ids, idSet });
    }
    // canais que deixaram de existir
    for (const [canal, keys] of [...msgKeys]) {
      if (src[canal]) continue;
      for (const key of keys) ops.push(deleteOp('mensagens', key));
      msgKeys.delete(canal);
      msgState.delete(canal);
    }
    pendingMsgMarks.clear();
    return ops;
  }

  function save(db, opts = {}) {
    const fullScan = !!opts.full;
    const ops = [];
    for (const t of tables) {
      if (t.name === 'mensagens') { for (const op of collectMessageOps(db, fullScan)) ops.push(op); continue; }
      const cache = written.get(t.name);
      const seen = new Set();
      for (const [key, pos, value, cols] of entriesOf(t, db)) {
        seen.add(key);
        const op = rowOp(t.name, key, pos, value, cols);
        if (op) ops.push(op);
      }
      for (const key of [...cache.keys()]) if (!seen.has(key)) ops.push(deleteOp(t.name, key));
    }
    forceFullScan = false;
    if (!ops.length) return 0;
    conn.exec('BEGIN IMMEDIATE');
    try {
      for (const op of ops) op();
      conn.exec('COMMIT');
      lastError = null;
    } catch (err) {
      try { conn.exec('ROLLBACK'); } catch {}
      // o cache pode ter ficado adiantado: limpa para regravar tudo na próxima
      for (const c of written.values()) for (const k of c.keys()) c.set(k, null);
      msgState.clear();
      msgKeys.clear();
      pendingMsgMarks.clear();
      forceFullScan = true;
      lastError = err;
      throw err;
    }
    return ops.length;
  }

  // ---------- busca no histórico inteiro ----------
  function searchMessages(channelId, query, limit = 40) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const lim = Math.max(1, Math.min(100, Number(limit) || 40));
    const parseRows = (rows) => rows.map(r => { try { return JSON.parse(r.dados); } catch { return null; } }).filter(Boolean);
    if (ftsReady) {
      try {
        const match = q.split(/\s+/).filter(Boolean).slice(0, 8)
          .map(t => `"${t.replace(/"/g, '""')}"*`).join(' AND ');
        const rows = conn.prepare(`SELECT m.dados AS dados FROM mensagens_fts f
          JOIN mensagens m ON m.rowid = f.rowid
          WHERE mensagens_fts MATCH ? AND f.canal = ?
          ORDER BY m.rowid DESC LIMIT ${lim}`).all(match, String(channelId));
        return parseRows(rows);
      } catch (e) { /* termo com sintaxe estranha: tenta LIKE abaixo */ }
    }
    const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    const rows = conn.prepare(`SELECT dados FROM mensagens WHERE canal = ? AND texto LIKE ? ESCAPE '\\'
      ORDER BY rowid DESC LIMIT ${lim}`).all(String(channelId), like);
    return parseRows(rows);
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
    const name = `discordgr-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}-${reason}.db`;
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
        for (const old of listDirBackups(BACKUP_MIRROR).slice(KEEP_BACKUPS)) try { fs.unlinkSync(path.join(BACKUP_MIRROR, old)); } catch {}
      } catch (e) { console.error('[banco] espelho do backup falhou:', e.message); }
    }
    for (const old of listBackups().slice(KEEP_BACKUPS)) try { fs.unlinkSync(path.join(BACKUP_DIR, old)); } catch {}
    return name;
  }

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

  return {
    driver, path: DB_PATH, dataDir: DATA_DIR, backupDir: BACKUP_DIR,
    keepBackups: KEEP_BACKUPS, backupMirror: BACKUP_MIRROR,
    isEmpty, load, save, pollExternal, searchMessages, backup, listBackups, counts, close, integrity, checkpoint, markMessage,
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
  const plano = grTiers[cols.gr_plano] && cols.gr_plano !== 'none' ? cols.gr_plano : 'plus';
  const vital = Number(cols.gr_vitalicio) === 1;
  const exp = parseDate(cols.gr_expira_em);
  if (!wantGr && active) { u.gr = { tier: 'none', expiresAt: 0, lifetime: false }; changed = true; }
  else if (wantGr) {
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
  fs.mkdirSync(DATA_DIR, { recursive: true });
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
    const name = `discordgr-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${reason}.json`;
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
        for (const old of listDirBackups(BACKUP_MIRROR).slice(KEEP_BACKUPS)) try { fs.unlinkSync(path.join(BACKUP_MIRROR, old)); } catch {}
      } catch (e) { console.error('[banco] espelho do backup falhou:', e.message); }
    }
    for (const old of listBackups().slice(KEEP_BACKUPS)) try { fs.unlinkSync(path.join(BACKUP_DIR, old)); } catch {}
    return name;
  }
  return {
    driver: 'json', path: JSON_FALLBACK, dataDir: DATA_DIR, backupDir: BACKUP_DIR,
    keepBackups: KEEP_BACKUPS, backupMirror: BACKUP_MIRROR,
    load, save, backup, pollExternal: () => [], searchMessages: () => [], listBackups, counts: () => null,
    integrity: () => true, checkpoint: () => true, markMessage() {}, close() {}
  };
}

module.exports = { DATA_DIR, DB_PATH, BACKUP_DIR, ROOT, createPersistence, createJsonFallback, applyUserColumns, loadDriver, fmtDate, parseDate, grActive };
