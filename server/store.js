// Contas, senhas, anexos e estrutura dos dados do NiteGR (e migração de formatos antigos).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { env, ROOT } = require('./ambiente');
const { DATA_DIR, VERSAO_ESQUEMA } = require('./database');

// Os anexos ficam junto do banco, fora da pasta do programa: atualizar ou recompilar
// o NiteGR não apaga nada. Arquivos de versões anteriores continuam sendo lidos de onde estavam.
const UPLOAD_DIR = env('ANEXOS') ? path.resolve(env('ANEXOS')) : path.join(DATA_DIR, 'anexos');
const OLD_UPLOAD_DIRS = [env('ANEXOS_ANTIGOS') && path.resolve(env('ANEXOS_ANTIGOS')), path.join(ROOT, 'uploads')].filter(Boolean);
const DB_VERSION = VERSAO_ESQUEMA;

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- utilidades de senha (formato salt:hash, compatível com a versão antiga) ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  // Correção: a versão antiga retornava "true" quando não havia senha salva,
  // permitindo entrar em qualquer conta sem senha.
  if (!stored || typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, key] = stored.split(':');
  if (!salt || !key || key.length !== 128) return false;
  const hash = crypto.scryptSync(String(password || ''), salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (keyBuf.length !== hash.length) return false;
  return crypto.timingSafeEqual(keyBuf, hash);
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

// Senha temporária legível: 3 blocos de 4 caracteres sem caracteres ambíguos
function generateTempPassword() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const block = () => Array.from(crypto.randomBytes(4), b => alphabet[b % alphabet.length]).join('');
  return `${block()}-${block()}-${block()}`;
}

function generateRecoveryCodes(count = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = [];
  for (let i = 0; i < count; i++) {
    const raw = Array.from(crypto.randomBytes(8), b => alphabet[b % alphabet.length]).join('');
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

// ---------- uploads ----------
function uploadPath(id) {
  for (const dir of [UPLOAD_DIR, ...OLD_UPLOAD_DIRS]) {
    const file = path.join(dir, id);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

// Traz para a pasta nova os arquivos registrados no banco que só existem na pasta de uma
// versão anterior. Só copia: a origem nunca é alterada. Um de cada vez, sem travar o servidor.
async function rescueUploads(db) {
  const ids = [...Object.keys(db.uploads || {}), ...(db.flags || []).map(f => path.join('quarentena', String(f.id)))];
  let files = 0, bytes = 0, failed = 0;
  for (const id of ids) {
    const dest = path.join(UPLOAD_DIR, id);
    if (fs.existsSync(dest)) continue;
    const from = uploadPath(id);
    if (!from) continue;
    const partial = `${dest}.copiando`;
    try {
      const { size } = await fs.promises.stat(from);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      const disk = await fs.promises.statfs(UPLOAD_DIR);
      if (Number(disk.bavail) * Number(disk.bsize) < size + 512 * 1048576) {
        console.error('[anexos] pouco espaço livre: os arquivos antigos continuam sendo lidos da pasta antiga.');
        break;
      }
      await fs.promises.copyFile(from, partial);
      if ((await fs.promises.stat(partial)).size !== size) throw new Error('cópia incompleta');
      await fs.promises.rename(partial, dest);
      files++; bytes += size;
    } catch (e) {
      failed++;
      await fs.promises.rm(partial, { force: true }).catch(() => {});
      if (failed === 1) console.error(`[anexos] não consegui copiar ${id}: ${e.message}`);
    }
  }
  if (files) console.log(`[anexos] ${files} arquivo(s) da pasta antiga copiado(s) para ${UPLOAD_DIR} (${(bytes / 1048576).toFixed(1)} MB). Os originais continuam lá.`);
  return { files, failed };
}
// invisíveis e marcas que invertem a leitura: "foto\u202Egpj.exe" aparece como "fotoexe.jpg"
const HIDDEN_CHARS = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad\u115f\u1160\u3164]/g;
const safeFileName = (name) => String(name || '').replace(HIDDEN_CHARS, '').replace(/[\u0000-\u001f\\/:*?"<>|\u007f]/g, '_').slice(0, 120).toWellFormed() || 'arquivo';
const ALLOWED_INLINE = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|ogg)|audio\/(webm|ogg|mpeg|mp4|wav|x-wav))$/;

// confere pelo começo do arquivo se ele é mesmo de som (o tipo quem diz é o aparelho da pessoa)
function pareceSom(arquivo) {
  if (!arquivo) return false;
  const b = Buffer.alloc(12), fd = fs.openSync(arquivo, 'r');
  try { fs.readSync(fd, b, 0, 12, 0); } finally { fs.closeSync(fd); }
  const t = b.toString('latin1');
  return t.startsWith('ID3') || t.startsWith('OggS') || (t.startsWith('RIFF') && t.endsWith('WAVE')) || t.slice(4, 8) === 'ftyp'
    || b.readUInt32BE(0) === 0x1A45DFA3 || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0);
}

function saveUploadBuffer(db, ownerId, buffer, mime, name) {
  const id = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(UPLOAD_DIR, id), buffer);
  db.uploads[id] = {
    ownerId: String(ownerId),
    mime: String(mime || 'application/octet-stream').slice(0, 100),
    name: safeFileName(name),
    size: buffer.length,
    createdAt: Date.now()
  };
  return id;
}

function dataUrlToBuffer(dataUrl, allowed = /^image\/(png|jpeg|gif|webp)$/) {
  const m = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || ''));
  if (!m || !allowed.test(m[1].toLowerCase())) return null;
  return { mime: m[1].toLowerCase(), buffer: Buffer.from(m[2], 'base64') };
}

// ---------- estrutura padrão ----------
function createDefaultRoles() {
  return [
    { id: 'role-everyone', name: '@everyone', color: '#cbdccd', separate: false, permissions: ['SEND_MESSAGES', 'CONNECT_VOICE', 'STREAM_SCREEN'] },
    { id: 'role-mod', name: 'Moderação', color: '#a9d08a', separate: true, permissions: ['MANAGE_CHANNELS', 'MANAGE_MESSAGES', 'SEND_MESSAGES', 'CONNECT_VOICE', 'STREAM_SCREEN', 'KICK_MEMBERS', 'TIMEOUT_MEMBERS'] },
    { id: 'role-admin', name: 'Administração', color: '#f5b82e', separate: true, permissions: ['ADMINISTRATOR'] }
  ];
}

function defaultUserFields() {
  return {
    about: '', avatar: '', banner: '', status: 'online', customStatus: '', richPresence: null,
    points: 2000, xp: 0, inventory: [],
    equipped: { frame: null, theme: null, effect: null, nameColor: null, badge: null, bubble: null, nameplate: null },
    friends: [], incoming: [], outgoing: [], blocked: [], notes: {}, dms: [],
    recoveryCodes: [], totp: null, gr: { tier: 'none', expiresAt: 0, lifetime: false },
    daily: { last: '', streak: 0 },
    settings: { friendRequests: 'everyone', quemFala: 'servidores' },
    sons: [], // sons próprios da soundboard: {id, nome, som}
    silenciados: {}, // servidor ou conversa -> até quando (0 = até a pessoa ligar de novo)
    regras: 0, // quando aceitou as regras do servidor de suporte
    muralVisto: 0, // quando abriu "O que há de novo" no Mural de ideias
    profileColors: null,
    ips: [], devices: [], lastSeen: 0, globalMuteUntil: 0, notices: []
  };
}

function freshDB() {
  return {
    version: DB_VERSION,
    meta: { nextUserId: 1, botToken: crypto.randomBytes(18).toString('hex'), createdAt: Date.now(), pixOrders: [] },
    users: {},
    sessions: {},
    servers: [{
      id: 'srv-geral', name: 'NiteGR', icon: '', ownerId: null,
      roles: createDefaultRoles(), members: {}, timeouts: {}, bans: [], auditLog: [], invites: [],
      createdAt: Date.now(),
      channels: [
        { id: 'ch-geral', name: 'geral', type: 'text', isPrivate: false, allowedRoles: [], slowmode: 0, topic: 'Conversa livre' },
        { id: 'ch-anuncios', name: 'anuncios', type: 'announcement', isPrivate: false, allowedRoles: [], slowmode: 0, topic: '' },
        { id: 'ch-staff', name: 'staff', type: 'text', isPrivate: true, allowedRoles: ['role-admin', 'role-mod'], slowmode: 0, topic: '' },
        { id: 'ch-voz-1', name: 'Sala 1', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 },
        { id: 'ch-voz-2', name: 'Sala 2', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 }
      ]
    }],
    groups: [],
    messages: {},
    reports: [],
    uploads: {},
    platformBans: [],
    adminLog: [],
    shopItems: [],
    flags: []
  };
}

// O servidor principal é a central de suporte. Roda uma vez por banco: o que a equipe
// mudar depois fica como ela deixou, e canais e mensagens que já existiam são mantidos.
function montarSuporte(db, main) {
  if (main.name === 'NiteGR') main.name = 'Suporte NiteGR';
  const canal = (id, name, type, topic, extra = {}) => ({ id, name, type, isPrivate: false, allowedRoles: [], slowmode: 0, topic, ...extra });
  const antigos = new Map(main.channels.map(c => [c.id, c]));
  const geral = antigos.get('ch-geral');
  // o "geral" de fábrica vira "dúvidas"; se já teve conversa, continua existindo do jeito que era
  const usado = geral && (geral.name !== 'geral' || (db.messages['ch-geral'] || []).length > 0);
  const novos = [
    canal('ch-bem-vindo', 'comece-aqui', 'announcement', 'Para que serve este servidor'),
    canal('ch-regras', 'regras', 'announcement', 'Leia e aceite para poder escrever'),
    antigos.get('ch-anuncios') || canal('ch-anuncios', 'novidades', 'announcement', ''),
    canal(usado ? 'ch-duvidas' : 'ch-geral', 'dúvidas', 'text', 'Pergunte como usar o app. Quem souber, responde.'),
    canal('ch-ajuda', 'ajuda-com-erros', 'text', 'Algo travou ou não funciona? Conte o que aconteceu e em qual aparelho.', { slowmode: 5 }),
    canal('ch-ideias', 'ideias-de-update', 'text', 'Uma ideia por mensagem. Reaja com 👍 nas que você também quer.', { slowmode: 30 }),
    canal('ch-reclamacoes', 'reclamações', 'text', 'Conte o que incomodou, com respeito. Se for particular, use Falar com a equipe.', { slowmode: 10 })
  ];
  const anuncios = novos[2];
  if (anuncios.name === 'anuncios') { anuncios.name = 'novidades'; anuncios.topic = anuncios.topic || 'O que mudou no NiteGR'; }
  const voz = antigos.get('ch-voz-1');
  if (voz?.name === 'Sala 1') voz.name = 'Atendimento por voz';
  const ids = new Set(novos.map(c => c.id));
  main.channels = [...novos, ...main.channels.filter(c => !ids.has(c.id))];
  db.meta.suporte = 1;
}

// Segunda versão dos textos dos canais (com o Mural de ideias). Só vale se todos os canais ainda
// estão como o app criou: se alguém da equipe mudou, criou, apagou ou moveu um, nada é tocado.
function revisarSuporte(db, main) {
  db.meta.suporte = 2;
  const separado = main.channels.some(c => c.id === 'ch-duvidas'); // o "geral" já tinha conversa e ficou à parte
  const duvidas = ['dúvidas', 'Pergunte como usar o app. Quem souber, responde.', 0];
  const fabrica = [
    ['ch-bem-vindo', 'announcement', 'comece-aqui', 'Para que serve este servidor', 0],
    ['ch-regras', 'announcement', 'regras', 'Leia e aceite para poder escrever', 0],
    ['ch-anuncios', 'announcement', 'novidades', 'O que mudou no NiteGR', 0],
    [separado ? 'ch-duvidas' : 'ch-geral', 'text', ...duvidas],
    ['ch-ajuda', 'text', 'ajuda-com-erros', 'Algo travou ou não funciona? Conte o que aconteceu e em qual aparelho.', 5],
    ['ch-ideias', 'text', 'ideias-de-update', 'Uma ideia por mensagem. Reaja com 👍 nas que você também quer.', 30],
    ['ch-reclamacoes', 'text', 'reclamações', 'Conte o que incomodou, com respeito. Se for particular, use Falar com a equipe.', 10],
    ...(separado ? [['ch-geral', 'text', 'geral', 'Conversa livre', 0]] : []),
    ['ch-staff', 'text', 'staff', '', 0],
    ['ch-voz-1', 'voice', 'Atendimento por voz', '', 0],
    ['ch-voz-2', 'voice', 'Sala 2', '', 0]
  ];
  const igual = main.channels.length === fabrica.length && main.channels.every((c, i) => {
    const [id, type, name, topic, slowmode] = fabrica[i], cargos = (c.allowedRoles || []).join();
    return c.id === id && c.type === type && c.name === name && (c.topic || '') === topic && (Number(c.slowmode) || 0) === slowmode
      && (id === 'ch-staff' ? c.isPrivate && cargos === 'role-admin,role-mod' : !c.isPrivate && !cargos);
  });
  if (!igual) return;
  const canal = (id) => main.channels.find(c => c.id === id);
  canal('ch-bem-vindo').topic = 'O que tem aqui e onde pedir ajuda';
  canal('ch-anuncios').topic = 'O que mudou no NiteGR. Só a equipe publica aqui.';
  canal('ch-ideias').topic = 'Converse sobre as ideias. Para pedir e votar, abra o Mural de ideias.';
  canal('ch-staff').topic = 'Só a equipe vê este canal';
  canal('ch-voz-2').name = 'Conversa por voz';
}

// ---------- migração do formato antigo (usuários indexados por @username) ----------
function migrateLegacy(old) {
  const db = freshDB();
  const report = [];
  const legacyUsers = old.users || {};
  const mainOld = (old.servers || []).find(s => s.id === 'srv-geral');
  const order = Object.keys(legacyUsers);
  // O dono do servidor principal vira o criador (#1)
  if (mainOld && mainOld.owner && legacyUsers[mainOld.owner]) {
    order.splice(order.indexOf(mainOld.owner), 1);
    order.unshift(mainOld.owner);
  }

  const map = {}; // username -> id
  order.forEach(uname => { map[uname] = String(db.meta.nextUserId++); });
  const mapId = (uname) => (uname === 'Sistema' ? '0' : map[uname] || null);

  for (const uname of order) {
    const u = legacyUsers[uname];
    const id = map[uname];
    const nu = {
      id,
      ...defaultUserFields(),
      displayName: String(u.displayName || uname).slice(0, 32),
      legacyUsername: uname,
      about: String(u.bio || '').slice(0, 190),
      status: ['online', 'idle', 'dnd', 'invisible'].includes(u.status) ? u.status : 'online',
      customStatus: String(u.customStatus || '').slice(0, 60),
      points: Number(u.points) || 0,
      createdAt: Date.now(),
      isCreator: id === '1'
    };
    if (u.passwordHash && verifyHashShape(u.passwordHash)) {
      nu.password = { hash: u.passwordHash, mode: 'fixed', expiresAt: 0, history: [], changedAt: Date.now() };
      report.push({ id, uname, displayName: nu.displayName });
    } else {
      // Conta antiga sem senha: recebe uma senha temporária (antes qualquer um podia entrar nela)
      const temp = generateTempPassword();
      nu.password = { hash: hashPassword(temp), mode: 'temp', expiresAt: Date.now() + 3 * 86400000, history: [], changedAt: Date.now() };
      report.push({ id, uname, displayName: nu.displayName, tempPassword: temp });
    }
    if (nu.isCreator) nu.gr = { tier: 'plus', expiresAt: 0, lifetime: true };
    for (const field of ['avatar', 'banner']) {
      const parsed = dataUrlToBuffer(u[field]);
      if (parsed) nu[field] = `/uploads/${saveUploadBuffer(db, id, parsed.buffer, parsed.mime, field + '.jpg')}`;
    }
    nu.friends = (u.friends || []).map(mapId).filter(Boolean);
    nu.incoming = (u.requests || []).map(mapId).filter(Boolean);
    nu.blocked = (u.blocked || []).map(mapId).filter(Boolean);
    db.users[id] = nu;
  }
  // garante amizades e pedidos simétricos
  for (const u of Object.values(db.users)) {
    for (const f of u.friends) if (db.users[f] && !db.users[f].friends.includes(u.id)) db.users[f].friends.push(u.id);
    for (const r of u.incoming) if (db.users[r] && !db.users[r].outgoing.includes(u.id)) db.users[r].outgoing.push(u.id);
  }

  // servidores
  db.servers = (old.servers || []).map(s => ({
    id: s.id,
    name: String(s.name || 'Servidor').slice(0, 60),
    icon: '',
    ownerId: mapId(s.owner),
    roles: (s.roles && s.roles.length ? s.roles : createDefaultRoles()).map(r => ({ ...r, separate: !!r.separate, permissions: Array.isArray(r.permissions) ? r.permissions : [] })),
    members: Object.fromEntries(Object.entries(s.members || {}).map(([k, v]) => [mapId(k), Array.isArray(v) ? v : ['role-everyone']]).filter(([k]) => k)),
    timeouts: {},
    bans: (s.bans || []).map(mapId).filter(Boolean),
    auditLog: (s.auditLog || []).map(a => ({ id: a.id, actorId: mapId(a.actor), actorName: a.actor, action: a.action, createdAt: Date.now() })),
    invites: [],
    createdAt: Date.now(),
    channels: (s.channels || []).map(c => ({ ...c, topic: c.topic || '', allowedRoles: c.allowedRoles || [], slowmode: Number(c.slowmode) || 0 }))
  }));
  if (!db.servers.find(s => s.id === 'srv-geral')) db.servers.unshift(freshDB().servers[0]);
  for (const s of db.servers) if (s.ownerId && !s.members[s.ownerId]) s.members[s.ownerId] = ['role-everyone', 'role-admin'];

  // mensagens
  const base = Date.now() - 86400000;
  for (const [chId, list] of Object.entries(old.messages || {})) {
    let newChId = chId;
    if (chId.startsWith('dm:')) {
      const ids = chId.split(':').slice(1).map(mapId);
      if (ids.some(x => !x)) continue;
      newChId = 'dm:' + ids.sort((a, b) => a - b).join(':');
    }
    db.messages[newChId] = (list || []).map((m, i) => {
      const authorId = m.isBot ? null : mapId(m.authorUsername);
      const atts = [];
      for (const a of (m.attachments || [])) {
        const parsed = dataUrlToBuffer(a.dataUrl, /.*/);
        if (parsed) {
          const upId = saveUploadBuffer(db, authorId || '0', parsed.buffer, a.type || parsed.mime, a.name);
          atts.push({ id: upId, name: db.uploads[upId].name, type: db.uploads[upId].mime, size: parsed.buffer.length, isSpoiler: !!a.isSpoiler });
        }
      }
      return {
        id: String(m.id || base + i),
        channelId: newChId,
        authorId: authorId || '0',
        botName: m.isBot ? (m.authorName || 'Bot') : undefined,
        isBot: !!m.isBot,
        isSystem: !!m.isSystem,
        content: String(m.content || ''),
        replyTo: m.replyTo ? { id: m.replyTo.id, authorId: mapId(m.replyTo.authorUsername), content: String(m.replyTo.content || '').slice(0, 120) } : null,
        forwardedFrom: m.forwardedFrom ? { authorName: String(m.forwardedFrom) } : null,
        attachments: atts,
        poll: m.poll ? { question: m.poll.question, options: (m.poll.options || []).map(o => ({ id: o.id, text: o.text, votes: (o.votes || []).map(mapId).filter(Boolean) })) } : null,
        reactions: Object.fromEntries(Object.entries(m.reactions || {}).map(([e, us]) => [e, us.map(mapId).filter(Boolean)])),
        pinned: !!m.pinned,
        editedAt: m.edited ? base + i : null,
        thread: (m.thread || []).map(t => ({ id: t.id, authorId: mapId(t.authorUsername) || '0', content: t.content, createdAt: base + i })),
        createdAt: base + i * 1000
      };
    });
  }

  db.reports = (old.reports || []).map(r => ({
    id: r.id, serverId: 'srv-geral', reporterId: mapId(r.reporter), targetId: mapId(r.target),
    category: r.category, reason: r.reason || '', messageContent: r.messageContent || '', createdAt: Date.now(), resolved: false
  }));
  db.groups = (old.groups || []).map(g => ({ id: g.id, name: g.name, ownerId: mapId(g.members[0]), members: g.members.map(mapId).filter(Boolean) }));
  return { db, report };
}

function verifyHashShape(h) {
  return typeof h === 'string' && /^[0-9a-f]{32}:[0-9a-f]{128}$/.test(h);
}

// Preenche campos faltantes (para bancos v3 criados por versões futuras/antigas desta mesma estrutura)
function normalize(db) {
  db.meta = db.meta || {};
  if (!db.meta.nextUserId) db.meta.nextUserId = Math.max(0, ...Object.keys(db.users || {}).map(Number)) + 1;
  if (!db.meta.botToken) db.meta.botToken = crypto.randomBytes(18).toString('hex');
  for (const key of ['users', 'sessions', 'messages', 'uploads']) if (!db[key] || typeof db[key] !== 'object') db[key] = {};
  for (const key of ['servers', 'groups', 'reports', 'platformBans', 'adminLog', 'shopItems', 'flags', 'tickets', 'ideias', 'temas']) if (!Array.isArray(db[key])) db[key] = [];
  if (!Array.isArray(db.meta.hiddenItems)) db.meta.hiddenItems = [];
  // pedidos Pix pendentes: mesma versão de banco, sem migração e sem tocar nas contas
  if (!Array.isArray(db.meta.pixOrders)) db.meta.pixOrders = [];
  db.meta.automod = {
    enabled: true,
    sexual: { action: 'ban', threshold: 0.85 },
    gore: { action: 'ban', threshold: 0.85 },
    ...(db.meta.automod || {})
  };
  if (db.meta.announcement === undefined) db.meta.announcement = null;
  const defaults = defaultUserFields();
  for (const u of Object.values(db.users)) {
    for (const [k, v] of Object.entries(defaults)) if (u[k] === undefined) u[k] = JSON.parse(JSON.stringify(v));
    u.equipped = { ...defaults.equipped, ...(u.equipped || {}) };
    // conserta contas afetadas por uma falha antiga da loja (plano inexistente e saldo inválido)
    if (!Number.isFinite(u.points)) u.points = 0;
    if (!['none', 'lite', 'plus', 'ultra'].includes(u.gr?.tier)) u.gr = { tier: 'none', expiresAt: 0, lifetime: false };
  }
  // servidor principal ainda com o nome de fábrica antigo; nome escolhido pela pessoa não muda
  const main = db.servers.find(s => s.id === 'srv-geral');
  if (main && ['Zênite GR', 'DiscordGR'].includes(main.name)) main.name = 'NiteGR';
  if (main && !db.meta.suporte) montarSuporte(db, main);
  if (main && db.meta.suporte < 2) revisarSuporte(db, main);
  for (const s of db.servers) {
    s.roles = s.roles || createDefaultRoles();
    s.members = s.members || {};
    s.timeouts = s.timeouts || {};
    s.bans = s.bans || [];
    s.auditLog = s.auditLog || [];
    s.invites = s.invites || [];
    s.channels = s.channels || [];
  }
  return db;
}

// Lê um db.json (de qualquer versão) e devolve { db, migrated }.
function loadJsonFile(file) {
  if (!file || !fs.existsSync(file)) return null;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (err) {
    console.error(`[banco] ${file} está ilegível (${err.message}) e foi ignorado.`);
    return null;
  }
  return parseRawDB(raw, file);
}

function parseRawDB(raw, file) {
  if (raw.version === DB_VERSION) return { db: normalize(raw), migrated: null };
  // formato antigo (contas por @usuario)
  if (file) try { fs.copyFileSync(file, file.replace(/\.json$/, '') + '.backup-v2.json'); } catch {}
  const { db, report } = migrateLegacy(raw);
  return { db: normalize(db), migrated: report };
}

module.exports = {
  UPLOAD_DIR, uploadPath, rescueUploads, ALLOWED_INLINE, HIDDEN_CHARS, safeFileName,
  hashPassword, verifyPassword, sha256, generateTempPassword, generateRecoveryCodes, newId,
  saveUploadBuffer, pareceSom, dataUrlToBuffer, createDefaultRoles, defaultUserFields,
  DB_VERSION, freshDB, normalize, loadJsonFile, parseRawDB,
  ROOT
};
