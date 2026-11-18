// DiscordGR — servidor (Express + Socket.IO)
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');
const { Server } = require('socket.io');

const store = require('./server/store');
const catalog = require('./server/catalog');

const { db, migrated } = store.loadDB();
const { scheduleSave, writeNow } = store.createSaver(() => db);

if (migrated) {
  writeNow();
  const lines = [
    'DiscordGR — migração para contas por ID',
    'Cada conta antiga recebeu um ID. Entre usando o ID e a senha de antes.',
    'Contas que não tinham senha receberam uma senha temporária (válida por 3 dias).',
    ''
  ];
  for (const r of migrated) {
    lines.push(`#${r.id}  ${r.displayName} (antigo @${r.uname})${r.tempPassword ? `  senha temporária: ${r.tempPassword}` : ''}`);
  }
  fs.writeFileSync(path.join(__dirname, 'MIGRACAO-IDS.txt'), lines.join('\n'));
  console.log('\n' + lines.join('\n') + '\n(Esta lista também foi salva em MIGRACAO-IDS.txt)\n');
}

// ====================== CONSTANTES ======================
const ALL_PERMISSIONS = [
  'ADMINISTRATOR', 'MANAGE_SERVER', 'MANAGE_CHANNELS', 'MANAGE_ROLES', 'MANAGE_MESSAGES',
  'SEND_MESSAGES', 'MENTION_EVERYONE', 'CONNECT_VOICE', 'STREAM_SCREEN',
  'KICK_MEMBERS', 'BAN_MEMBERS', 'TIMEOUT_MEMBERS', 'CREATE_INVITE'
];
const SYSTEM_ID = '0';
const SESSION_TTL = 30 * 86400000;
const TEMP_PASSWORD_TTL = 7 * 86400000;
const FILE_LIMIT = catalog.FILE_LIMIT_MB * 1024 * 1024;
const GAMES = ['Valorant', 'Counter-Strike 2', 'League of Legends', 'Minecraft', 'Fortnite', 'Roblox', 'EA FC', 'Spotify'];
const STATUSES = ['online', 'idle', 'dnd', 'invisible'];
const PAGE = 50;

// ====================== HTTP ======================
const app = express();
app.disable('x-powered-by');
app.use(cors());
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/node_modules/socket.io-client/dist', express.static(path.join(__dirname, 'node_modules/socket.io-client/dist')));

function userFromBearer(req) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const s = db.sessions[store.sha256(token)];
  if (!s || s.expiresAt < Date.now() || !db.users[s.uid]) return null;
  return db.users[s.uid];
}

// Upload de anexos (limite de 10 MB por arquivo)
const uploadWindow = new Map(); // uid -> {start, bytes}
app.post('/api/upload', express.raw({ type: () => true, limit: FILE_LIMIT + 1024 }), (req, res) => {
  const u = userFromBearer(req);
  if (!u) return res.status(401).json({ error: 'Sessão inválida. Entre novamente.' });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return res.status(400).json({ error: 'Arquivo vazio.' });
  if (buf.length > FILE_LIMIT) return res.status(413).json({ error: `O limite é ${catalog.FILE_LIMIT_MB} MB por arquivo.` });
  // anti-abuso: no máximo 200 MB a cada 10 minutos por pessoa
  const t = Date.now();
  const w = uploadWindow.get(u.id) || { start: t, bytes: 0 };
  if (t - w.start > 600000) { w.start = t; w.bytes = 0; }
  if (w.bytes + buf.length > 200 * 1024 * 1024) return res.status(429).json({ error: 'Muitos envios seguidos. Aguarde alguns minutos.' });
  w.bytes += buf.length;
  uploadWindow.set(u.id, w);
  let name = 'arquivo';
  try { name = decodeURIComponent(String(req.query.name || 'arquivo')); } catch {}
  const mime = String(req.query.type || 'application/octet-stream').toLowerCase().slice(0, 100);
  const id = store.saveUploadBuffer(db, u.id, buf, mime, name.slice(0, 120));
  scheduleSave();
  res.json({ id, name: db.uploads[id].name, type: db.uploads[id].mime, size: buf.length });
});
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: `O limite é ${catalog.FILE_LIMIT_MB} MB por arquivo.` });
  console.error('[http]', err);
  res.status(500).json({ error: 'Erro interno.' });
});

app.get('/uploads/:id', (req, res) => {
  const id = String(req.params.id);
  const meta = db.uploads[id];
  if (!/^[0-9a-f]{24}$/.test(id) || !meta) return res.status(404).end();
  const file = path.join(store.UPLOAD_DIR, id);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  if (store.ALLOWED_INLINE.test(meta.mime)) {
    res.setHeader('Content-Type', meta.mime);
  } else {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
  }
  res.sendFile(file);
});

app.get('/api/health', (req, res) => res.json({ ok: true, name: 'DiscordGR' }));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 4e6 });

// ====================== ESTADO EM MEMÓRIA ======================
const presence = new Map();       // uid -> Set(socketId)
const idleUsers = new Set();      // ausentes automaticamente
const voiceRooms = new Map();     // channelId -> Map(socketId -> {uid, muted, deafened, streaming, streamId})
const cooldowns = new Map();
const loginAttempts = new Map();  // chave -> {fails, until}
const expiredTickets = new Map(); // ticket -> {uid, exp}

// ====================== HELPERS ======================
const now = () => Date.now();
const str = (v, max = 200) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max);
const cleanName = (v, max = 32) => str(v, max * 2).replace(/\s+/g, ' ').trim().slice(0, max);
const parseId = (v) => { const m = /^#?\s*(\d{1,9})$/.exec(String(v ?? '').trim()); return m ? String(Number(m[1])) : null; };
const isHex = (c) => /^#[0-9a-f]{6}$/i.test(String(c));
function cooldown(key, ms) {
  const last = cooldowns.get(key) || 0;
  if (now() - last < ms) return false;
  cooldowns.set(key, now());
  return true;
}
const msgId = () => `${now()}${crypto.randomBytes(3).toString('hex')}`;

function grTier(u) {
  if (!u || !u.gr) return 'none';
  if (u.gr.lifetime) return u.gr.tier || 'plus';
  return u.gr.expiresAt > now() ? u.gr.tier : 'none';
}
const tierInfo = (u) => catalog.GR_TIERS[grTier(u)] || catalog.GR_TIERS.none;
const levelFromXp = (xp) => Math.floor(Math.sqrt((xp || 0) / 40)) + 1;
const isOnline = (uid) => presence.has(uid) && presence.get(uid).size > 0;

function visibleStatus(u) {
  if (!isOnline(u.id) || u.status === 'invisible') return 'offline';
  if (u.status === 'online' && idleUsers.has(u.id)) return 'idle';
  return u.status;
}

function publicProfile(u) {
  if (!u) return null;
  return {
    id: u.id,
    displayName: u.displayName,
    avatar: u.avatar || '',
    banner: u.banner || '',
    about: u.about || '',
    status: visibleStatus(u),
    customStatus: u.customStatus || '',
    richPresence: u.richPresence || null,
    equipped: u.equipped,
    gr: grTier(u),
    isCreator: !!u.isCreator,
    level: levelFromXp(u.xp),
    createdAt: u.createdAt || 0,
    profileColors: grTier(u) === 'plus' ? u.profileColors : null
  };
}

const systemProfile = () => ({ id: SYSTEM_ID, displayName: 'Sistema', avatar: '', banner: '', about: 'Mensagens automáticas do DiscordGR.', status: 'online', customStatus: '', equipped: {}, gr: 'none', isCreator: false, level: 0, isSystem: true });

function allProfiles() {
  const map = { [SYSTEM_ID]: systemProfile() };
  for (const u of Object.values(db.users)) map[u.id] = publicProfile(u);
  return map;
}

function privateUser(u) {
  return {
    ...publicProfile(u),
    status: u.status,
    points: u.points,
    xp: u.xp,
    inventory: u.inventory,
    friends: u.friends,
    incoming: u.incoming,
    outgoing: u.outgoing,
    blocked: u.blocked,
    notes: u.notes,
    dms: u.dms,
    daily: u.daily,
    settings: u.settings,
    profileColors: u.profileColors,
    grInfo: { tier: grTier(u), expiresAt: u.gr.expiresAt, lifetime: !!u.gr.lifetime },
    limits: tierInfo(u),
    fileLimitMB: catalog.FILE_LIMIT_MB,
    password: { mode: u.password?.mode || 'fixed', expiresAt: u.password?.expiresAt || 0 },
    recoveryCodesLeft: (u.recoveryCodes || []).filter(c => !c.used).length,
    legacyUsername: u.legacyUsername || null
  };
}

const emitToUser = (uid, event, payload) => io.to(`user:${uid}`).emit(event, payload);
function pushMe(uid) { const u = db.users[uid]; if (u) emitToUser(uid, 'me:update', privateUser(u)); }
function pushProfile(uid) { const u = db.users[uid]; if (u) io.emit('profile:update', publicProfile(u)); }

// ====================== SERVIDORES / PERMISSÕES ======================
const findServer = (id) => db.servers.find(s => s.id === id);
const roleIndex = (srv, rid) => srv.roles.findIndex(r => r.id === rid);

function getPerms(srv, uid) {
  if (!srv || !uid) return new Set();
  if (srv.ownerId === uid) return new Set(ALL_PERMISSIONS);
  const mine = srv.members[uid];
  if (!mine) return new Set();
  const perms = new Set();
  for (const r of srv.roles) if (r.id === 'role-everyone' || mine.includes(r.id)) r.permissions.forEach(p => perms.add(p));
  return perms.has('ADMINISTRATOR') ? new Set(ALL_PERMISSIONS) : perms;
}
const hasPerm = (srv, uid, perm) => getPerms(srv, uid).has(perm);
function topRolePos(srv, uid) {
  if (srv.ownerId === uid) return Infinity;
  let top = 0;
  for (const rid of (srv.members[uid] || [])) top = Math.max(top, roleIndex(srv, rid));
  return top;
}
// hierarquia: só age sobre quem está abaixo (antes um moderador podia expulsar o admin)
function outranks(srv, actor, target) {
  if (target === srv.ownerId || actor === target) return false;
  return topRolePos(srv, actor) > topRolePos(srv, target);
}
function canManageRole(srv, uid, roleId) {
  if (roleId === 'role-everyone') return hasPerm(srv, uid, 'ADMINISTRATOR');
  const idx = roleIndex(srv, roleId);
  return idx >= 0 && hasPerm(srv, uid, 'MANAGE_ROLES') && topRolePos(srv, uid) > idx;
}

function canViewChannel(srv, ch, uid) {
  if (!srv.members[uid]) return false;
  if (!ch.isPrivate) return true;
  if (hasPerm(srv, uid, 'ADMINISTRATOR')) return true;
  const mine = srv.members[uid] || [];
  return (ch.allowedRoles || []).some(r => mine.includes(r));
}

const isTimedOut = (srv, uid) => (srv.timeouts?.[uid] || 0) > now();

function serverView(srv, uid) {
  const perms = getPerms(srv, uid);
  const admin = perms.has('ADMINISTRATOR');
  const mod = admin || perms.has('BAN_MEMBERS') || perms.has('KICK_MEMBERS');
  return {
    id: srv.id,
    name: srv.name,
    icon: srv.icon || '',
    ownerId: srv.ownerId,
    roles: srv.roles,
    members: srv.members,
    timeouts: srv.timeouts,
    channels: srv.channels.filter(ch => canViewChannel(srv, ch, uid)),
    myPerms: Array.from(perms),
    bans: perms.has('BAN_MEMBERS') ? srv.bans : [],
    auditLog: (admin || perms.has('MANAGE_SERVER')) ? srv.auditLog.slice(0, 80) : [],
    invites: (perms.has('MANAGE_SERVER') || perms.has('CREATE_INVITE')) ? srv.invites : [],
    reports: mod ? db.reports.filter(r => r.serverId === srv.id).slice(0, 80) : []
  };
}

const serversFor = (uid) => db.servers.filter(s => s.members[uid] && !s.bans.includes(uid)).map(s => serverView(s, uid));

function syncServerRooms(uid) {
  for (const sid of (presence.get(uid) || [])) {
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    for (const srv of db.servers) {
      const room = `server:${srv.id}`;
      if (srv.members[uid] && !sock.rooms.has(room)) sock.join(room);
      if (!srv.members[uid] && sock.rooms.has(room)) sock.leave(room);
    }
    for (const room of sock.rooms) {
      if (room.startsWith('server:') && !findServer(room.slice(7))) sock.leave(room);
    }
  }
}

function pushServer(srv, extraUids = []) {
  const uids = new Set([...Object.keys(srv.members), ...extraUids]);
  const exists = db.servers.includes(srv);
  for (const uid of uids) {
    if (!isOnline(uid)) continue;
    if (exists && srv.members[uid]) emitToUser(uid, 'server:update', serverView(srv, uid));
    else emitToUser(uid, 'server:removed', { serverId: srv.id });
    syncServerRooms(uid);
  }
}

function addAudit(srv, actorId, action) {
  srv.auditLog.unshift({ id: msgId(), actorId, actorName: db.users[actorId]?.displayName || 'Sistema', action: str(action, 200), createdAt: now() });
  srv.auditLog = srv.auditLog.slice(0, 120);
}

const sharesServer = (a, b) => db.servers.some(s => s.members[a] && s.members[b]);

function addMember(srv, uid) {
  if (srv.members[uid]) return false;
  srv.members[uid] = ['role-everyone'];
  return true;
}

// ====================== CANAIS ======================
function resolveChannel(channelId) {
  const id = str(channelId, 120);
  if (id.startsWith('dm:')) {
    const parts = id.split(':').slice(1);
    if (parts.length !== 2 || !parts.every(p => db.users[p]) || parts[0] === parts[1]) return null;
    if ([...parts].sort((a, b) => a - b).join(':') !== parts.join(':')) return null;
    return { kind: 'dm', id, members: parts };
  }
  if (id.startsWith('gdm-')) {
    const g = db.groups.find(x => x.id === id);
    return g ? { kind: 'group', id, group: g, members: g.members } : null;
  }
  for (const srv of db.servers) {
    const ch = srv.channels.find(c => c.id === id);
    if (ch) return { kind: 'server', id, srv, ch };
  }
  return null;
}

function canRead(uid, ctx) {
  if (!ctx) return false;
  if (ctx.kind === 'server') return ctx.ch.type !== 'voice' && canViewChannel(ctx.srv, ctx.ch, uid);
  return ctx.members.includes(uid);
}

function writeError(uid, ctx) {
  if (!canRead(uid, ctx)) return 'Você não tem acesso a este canal.';
  if (ctx.kind === 'server') {
    if (!hasPerm(ctx.srv, uid, 'SEND_MESSAGES')) return 'Sem permissão para enviar mensagens aqui.';
    if (isTimedOut(ctx.srv, uid)) return 'Você está de castigo neste servidor e não pode enviar mensagens agora.';
    if (ctx.ch.type === 'announcement' && !hasPerm(ctx.srv, uid, 'MANAGE_CHANNELS')) return 'Só a moderação pode postar em canais de anúncio.';
  }
  if (ctx.kind === 'dm') {
    const other = ctx.members.find(m => m !== uid);
    const me = db.users[uid], them = db.users[other];
    if (me.blocked.includes(other)) return 'Você bloqueou esta pessoa. Desbloqueie para conversar.';
    if (them.blocked.includes(uid)) return 'Não é possível enviar mensagens para esta pessoa.';
    if (!me.friends.includes(other) && !sharesServer(uid, other)) return 'Vocês precisam ser amigos ou estar no mesmo servidor.';
  }
  return null;
}

function recipientsOf(ctx) {
  if (ctx.kind === 'server') return Object.keys(ctx.srv.members).filter(uid => canViewChannel(ctx.srv, ctx.ch, uid));
  return ctx.members;
}

function deliver(ctx, event, payload) {
  if (ctx.kind === 'server' && !ctx.ch.isPrivate) io.to(`server:${ctx.srv.id}`).emit(event, payload);
  else for (const uid of recipientsOf(ctx)) emitToUser(uid, event, payload);
}

function systemMessage(ctx, content) {
  if (!ctx) return;
  const msg = { id: msgId(), channelId: ctx.id, authorId: SYSTEM_ID, isSystem: true, content, attachments: [], reactions: {}, thread: [], createdAt: now() };
  if (!db.messages[ctx.id]) db.messages[ctx.id] = [];
  db.messages[ctx.id].push(msg);
  deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv?.id || null, message: msg });
}

const findMessage = (channelId, messageId) => (db.messages[channelId] || []).find(m => m.id === String(messageId)) || null;

function attachmentsFrom(uid, list) {
  const out = [];
  for (const a of (Array.isArray(list) ? list.slice(0, 10) : [])) {
    const id = str(a?.id, 40);
    const meta = db.uploads[id];
    if (!meta || meta.ownerId !== uid) continue;
    out.push({ id, name: meta.name, type: meta.mime, size: meta.size, isSpoiler: !!a.isSpoiler, isVoice: !!a.isVoice });
  }
  return out;
}

function trimChannel(channelId) {
  const list = db.messages[channelId];
  if (list && list.length > 5000) db.messages[channelId] = list.slice(-5000);
}

// ====================== ECONOMIA ======================
function addPoints(u, base, reason) {
  const add = Math.round(base * tierInfo(u).multiplier);
  u.points = (u.points || 0) + add;
  emitToUser(u.id, 'wallet:update', { points: u.points, added: add, reason });
  return add;
}

function itemPrice(u, item) {
  let price = item.price;
  const feat = catalog.featuredItems();
  if (feat.items.includes(item.id)) price = Math.round(price * (1 - feat.discount));
  return Math.round(price * (1 - tierInfo(u).discount));
}

function bundlePrice(u, bundle) {
  const total = bundle.items.map(id => catalog.SHOP_ITEMS.find(i => i.id === id)).filter(Boolean).reduce((a, i) => a + i.price, 0);
  return Math.round(total * (1 - bundle.discount) * (1 - tierInfo(u).discount));
}

const todayKey = () => new Date().toISOString().slice(0, 10);

setInterval(() => {
  let changed = false;
  // +20 cristais por minuto online (com multiplicador do GR); quem está ausente não ganha
  for (const uid of presence.keys()) {
    const u = db.users[uid];
    if (!u || idleUsers.has(uid)) continue;
    addPoints(u, 20, 'online');
    changed = true;
  }
  for (const srv of db.servers) {
    for (const [uid, until] of Object.entries(srv.timeouts || {})) {
      if (until <= now()) { delete srv.timeouts[uid]; changed = true; pushServer(srv); }
    }
  }
  for (const u of Object.values(db.users)) {
    if (!u.gr.lifetime && u.gr.tier !== 'none' && u.gr.expiresAt <= now()) {
      u.gr = { tier: 'none', expiresAt: 0, lifetime: false };
      changed = true;
      pushMe(u.id); pushProfile(u.id);
      emitToUser(u.id, 'app:notify', { text: 'Seu GR expirou. Renove na aba GR quando quiser.' });
    }
  }
  for (const [k, s] of Object.entries(db.sessions)) if (s.expiresAt < now()) { delete db.sessions[k]; changed = true; }
  for (const [k, t] of expiredTickets) if (t.exp < now()) expiredTickets.delete(k);
  if (changed) scheduleSave();
}, 60000);

// ====================== VOZ ======================
function voiceStateList(channelId) {
  const room = voiceRooms.get(channelId);
  return room ? Array.from(room.entries()).map(([socketId, s]) => ({ socketId, uid: s.uid, muted: s.muted, deafened: s.deafened, streaming: s.streaming })) : [];
}

function broadcastVoice(channelId) {
  const ctx = resolveChannel(channelId);
  if (ctx && ctx.kind === 'server') deliver(ctx, 'voice:state', { channelId, serverId: ctx.srv.id, users: voiceStateList(channelId) });
}

function leaveVoice(socket) {
  for (const [channelId, room] of voiceRooms) {
    if (!room.has(socket.id)) continue;
    room.delete(socket.id);
    socket.leave(`voice:${channelId}`);
    socket.to(`voice:${channelId}`).emit('voice:peer-left', { socketId: socket.id });
    socket.emit('voice:left', { channelId });
    if (room.size === 0) voiceRooms.delete(channelId);
    broadcastVoice(channelId);
  }
}

function voiceRoomOf(socketId) {
  for (const [channelId, room] of voiceRooms) if (room.has(socketId)) return { channelId, room };
  return null;
}

function voiceStatesForUser(uid) {
  const out = {};
  for (const channelId of voiceRooms.keys()) {
    const ctx = resolveChannel(channelId);
    if (ctx && ctx.kind === 'server' && canViewChannel(ctx.srv, ctx.ch, uid)) out[channelId] = voiceStateList(channelId);
  }
  return out;
}

function removeFromServerVoice(srv, uid) {
  const ids = new Set(srv.channels.filter(c => c.type === 'voice').map(c => c.id));
  for (const [chId, room] of voiceRooms) {
    if (!ids.has(chId)) continue;
    for (const [sid, st] of Array.from(room)) {
      if (st.uid === uid) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
    }
  }
}

// ====================== BOTS (agora exigem token) ======================
const BOT_TOKEN = process.env.BOT_TOKEN || db.meta.botToken;
const botNamespace = io.of('/bots');
botNamespace.use((sock, next) => (sock.handshake.auth?.token === BOT_TOKEN ? next() : next(new Error('Token de bot inválido'))));
botNamespace.on('connection', (botSocket) => {
  const botName = cleanName(botSocket.handshake.auth?.botName || 'Bot', 24) || 'Bot';
  botSocket.on('message:send', (payload) => {
    try {
      if (!cooldown(`bot:${botSocket.id}`, 500)) return;
      const ctx = resolveChannel(payload?.channelId);
      if (!ctx || ctx.kind !== 'server' || ctx.ch.isPrivate || ctx.ch.type === 'voice') return;
      const content = str(payload?.content, 2000).trim();
      if (!content) return;
      const msg = { id: msgId(), channelId: ctx.id, authorId: SYSTEM_ID, botName, isBot: true, content, attachments: [], reactions: {}, thread: [], createdAt: now() };
      if (!db.messages[ctx.id]) db.messages[ctx.id] = [];
      db.messages[ctx.id].push(msg);
      scheduleSave();
      deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv.id, message: msg });
    } catch (e) { console.error('[bot]', e); }
  });
});

// ====================== SOCKETS ======================
io.on('connection', (socket) => {
  const ip = socket.handshake.address || 'local';
  const ua = str(socket.handshake.headers['user-agent'], 200);
  const rate = new Map();
  const rateOk = (event, limitPer10s) => {
    const t = now();
    const r = rate.get(event) || { start: t, count: 0 };
    if (t - r.start > 10000) { r.start = t; r.count = 0; }
    r.count++;
    rate.set(event, r);
    return r.count <= limitPer10s;
  };

  // Todo evento passa por aqui: valida payload, exige login e captura erros
  // (na versão antiga um payload vazio derrubava o servidor inteiro).
  function on(event, handler, { auth = true, limit = 20 } = {}) {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (auth && !socket.data.uid) return reply({ ok: false, error: 'Entre na sua conta primeiro.' });
        if (!rateOk(event, limit)) return reply({ ok: false, error: 'Calma! Você está fazendo isso rápido demais.' });
        const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
        const me = socket.data.uid ? db.users[socket.data.uid] : null;
        if (auth && !me) return reply({ ok: false, error: 'Conta não encontrada.' });
        const res = await handler(data, me);
        reply(res === undefined ? { ok: true } : res);
      } catch (err) {
        console.error(`[socket:${event}]`, err);
        reply({ ok: false, error: 'Erro interno no servidor.' });
      }
    });
  }
  const fail = (error) => ({ ok: false, error });
  const ok = (extra = {}) => ({ ok: true, ...extra });

  // ---------------- AUTENTICAÇÃO ----------------
  function createSession(uid) {
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions[store.sha256(token)] = { uid, createdAt: now(), lastSeen: now(), expiresAt: now() + SESSION_TTL, device: ua, ip };
    return token;
  }

  function attach(uid, sessionKey) {
    if (socket.data.uid !== uid) {
      socket.data.uid = uid;
      socket.join(`user:${uid}`);
      if (!presence.has(uid)) presence.set(uid, new Set());
    }
    socket.data.sessionKey = sessionKey;
    const wasOnline = presence.get(uid).size > 0;
    presence.get(uid).add(socket.id);
    const main = findServer('srv-geral');
    if (main && !main.bans.includes(uid) && addMember(main, uid)) { addAudit(main, uid, 'Entrou no servidor'); pushServer(main); }
    syncServerRooms(uid);
    if (!wasOnline) pushProfile(uid);
    scheduleSave();
    return {
      me: privateUser(db.users[uid]),
      profiles: allProfiles(),
      servers: serversFor(uid),
      groups: db.groups.filter(g => g.members.includes(uid)),
      voiceStates: voiceStatesForUser(uid),
      shop: {
        items: catalog.SHOP_ITEMS, bundles: catalog.BUNDLES, categories: catalog.CATEGORIES,
        rarities: catalog.RARITIES, featured: catalog.featuredItems(), grTiers: catalog.GR_TIERS
      },
      permissions: ALL_PERMISSIONS,
      games: GAMES,
      fileLimitMB: catalog.FILE_LIMIT_MB
    };
  }

  const attemptKey = (id) => `${ip}|${id}`;
  function checkLock(id) {
    const a = loginAttempts.get(attemptKey(id));
    return a && a.until > now() ? `Muitas tentativas. Tente de novo em ${Math.ceil((a.until - now()) / 60000)} min.` : null;
  }
  function registerFail(id) {
    const k = attemptKey(id);
    const a = loginAttempts.get(k) || { fails: 0, until: 0 };
    a.fails++;
    if (a.fails >= 5) { a.until = now() + 5 * 60000; a.fails = 0; }
    loginAttempts.set(k, a);
  }

  function passwordPolicy(pw) {
    if (typeof pw !== 'string' || pw.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
    if (pw.length > 128) return 'A senha pode ter no máximo 128 caracteres.';
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use letras e números na senha.';
    return null;
  }

  // senha fixa (escolhida) ou temporária (gerada, expira em 7 dias); nunca repete senhas antigas
  function setPassword(u, mode, newPassword) {
    let plain = newPassword;
    if (mode === 'temp') plain = store.generateTempPassword();
    else {
      const err = passwordPolicy(newPassword);
      if (err) return { error: err };
    }
    const history = [u.password?.hash, ...(u.password?.history || [])].filter(Boolean);
    if (history.some(h => store.verifyPassword(plain, h))) return { error: 'Escolha uma senha que você ainda não usou nesta conta.' };
    u.password = {
      hash: store.hashPassword(plain),
      mode: mode === 'temp' ? 'temp' : 'fixed',
      expiresAt: mode === 'temp' ? now() + TEMP_PASSWORD_TTL : 0,
      history: history.slice(0, 5),
      changedAt: now()
    };
    return { tempPassword: mode === 'temp' ? plain : null };
  }

  function issueRecoveryCodes(u) {
    const codes = store.generateRecoveryCodes(8);
    u.recoveryCodes = codes.map(c => ({ hash: store.sha256(c.replace('-', '')), used: false }));
    return codes;
  }

  on('auth:register', (data) => {
    if (!cooldown(`register:${ip}`, 8000)) return fail('Aguarde alguns segundos antes de criar outra conta.');
    const displayName = cleanName(data.displayName);
    if (displayName.length < 2) return fail('Escolha um nome com pelo menos 2 caracteres.');
    const mode = data.passwordMode === 'temp' ? 'temp' : 'fixed';
    const id = String(db.meta.nextUserId);
    const u = { id, ...store.defaultUserFields(), displayName, createdAt: now(), isCreator: id === '1' };
    const pw = setPassword(u, mode, data.password);
    if (pw.error) { cooldowns.delete(`register:${ip}`); return fail(pw.error); }
    db.meta.nextUserId++;
    if (u.isCreator) {
      u.gr = { tier: 'plus', expiresAt: 0, lifetime: true };
      u.inventory.push('badge-crown');
      u.equipped.badge = 'badge-crown';
      const main = findServer('srv-geral');
      if (main && !main.ownerId) { main.ownerId = id; main.members[id] = ['role-everyone', 'role-admin']; addAudit(main, id, 'Criou a comunidade'); }
    }
    const codes = issueRecoveryCodes(u);
    db.users[id] = u;
    const token = createSession(id);
    scheduleSave();
    io.emit('profile:update', publicProfile(u));
    return ok({ id, token, tempPassword: pw.tempPassword, passwordExpiresAt: u.password.expiresAt, recoveryCodes: codes, isCreator: u.isCreator });
  }, { auth: false, limit: 5 });

  function findLoginUser(identifier) {
    const id = parseId(identifier);
    if (id && db.users[id]) return db.users[id];
    const legacy = str(identifier, 60).trim().replace(/^@/, '').toLowerCase();
    return legacy ? Object.values(db.users).find(u => u.legacyUsername && u.legacyUsername.toLowerCase() === legacy) || null : null;
  }

  on('auth:login', (data) => {
    const idText = str(data.id, 60).trim();
    const lock = checkLock(idText);
    if (lock) return fail(lock);
    const u = findLoginUser(idText);
    if (!u || !store.verifyPassword(str(data.password, 200), u.password?.hash)) {
      registerFail(idText);
      return fail('ID ou senha incorretos.');
    }
    loginAttempts.delete(attemptKey(idText));
    if (u.password.mode === 'temp' && u.password.expiresAt && u.password.expiresAt < now()) {
      const ticket = crypto.randomBytes(16).toString('hex');
      expiredTickets.set(ticket, { uid: u.id, exp: now() + 10 * 60000 });
      return ok({ passwordExpired: true, ticket, id: u.id });
    }
    scheduleSave();
    return ok({ token: createSession(u.id), id: u.id });
  }, { auth: false, limit: 10 });

  on('auth:change-expired', (data) => {
    const key = str(data.ticket, 64);
    const t = expiredTickets.get(key);
    if (!t || t.exp < now()) return fail('Este pedido expirou. Entre de novo.');
    const u = db.users[t.uid];
    const pw = setPassword(u, data.mode === 'temp' ? 'temp' : 'fixed', data.newPassword);
    if (pw.error) return fail(pw.error);
    expiredTickets.delete(key);
    const token = createSession(u.id);
    scheduleSave();
    return ok({ token, id: u.id, tempPassword: pw.tempPassword, passwordExpiresAt: u.password.expiresAt });
  }, { auth: false, limit: 5 });

  on('auth:recover', (data) => {
    const idText = str(data.id, 20);
    const lock = checkLock('rec:' + idText);
    if (lock) return fail(lock);
    const u = db.users[parseId(idText)];
    const code = str(data.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const entry = u && (u.recoveryCodes || []).find(c => !c.used && c.hash === store.sha256(code));
    if (!entry) { registerFail('rec:' + idText); return fail('ID ou código de recuperação inválido.'); }
    const pw = setPassword(u, data.mode === 'temp' ? 'temp' : 'fixed', data.newPassword);
    if (pw.error) return fail(pw.error);
    entry.used = true;
    for (const [k, s] of Object.entries(db.sessions)) if (s.uid === u.id) delete db.sessions[k];
    for (const sid of (presence.get(u.id) || [])) { const s = io.sockets.sockets.get(sid); if (s) { s.emit('auth:revoked'); s.disconnect(true); } }
    const token = createSession(u.id);
    scheduleSave();
    return ok({ token, id: u.id, tempPassword: pw.tempPassword, passwordExpiresAt: u.password.expiresAt, codesLeft: u.recoveryCodes.filter(c => !c.used).length });
  }, { auth: false, limit: 5 });

  on('auth:resume', (data) => {
    const key = store.sha256(str(data.token, 100));
    const s = db.sessions[key];
    if (!s || s.expiresAt < now() || !db.users[s.uid]) { if (s) delete db.sessions[key]; return fail('Sua sessão expirou. Entre novamente.'); }
    if (socket.data.uid && socket.data.uid !== s.uid) return fail('Esta conexão já está em uso por outra conta.');
    s.lastSeen = now();
    s.expiresAt = now() + SESSION_TTL;
    s.device = ua;
    return ok(attach(s.uid, key));
  }, { auth: false, limit: 10 });

  on('auth:logout', () => {
    if (socket.data.sessionKey) delete db.sessions[socket.data.sessionKey];
    scheduleSave();
    setTimeout(() => socket.disconnect(true), 50);
  });

  // ---------------- SEGURANÇA ----------------
  on('security:change-password', (data, me) => {
    if (!store.verifyPassword(str(data.current, 200), me.password.hash)) return fail('Senha atual incorreta.');
    const pw = setPassword(me, data.mode === 'temp' ? 'temp' : 'fixed', data.newPassword);
    if (pw.error) return fail(pw.error);
    if (data.logoutOthers) {
      for (const [k, s] of Object.entries(db.sessions)) if (s.uid === me.id && k !== socket.data.sessionKey) delete db.sessions[k];
      kickRevokedSockets(me.id);
    }
    scheduleSave();
    pushMe(me.id);
    return ok({ tempPassword: pw.tempPassword, passwordExpiresAt: me.password.expiresAt });
  }, { limit: 5 });

  on('security:recovery-codes', (data, me) => {
    if (!store.verifyPassword(str(data.current, 200), me.password.hash)) return fail('Senha atual incorreta.');
    const codes = issueRecoveryCodes(me);
    scheduleSave();
    pushMe(me.id);
    return ok({ codes });
  }, { limit: 5 });

  on('security:sessions', (data, me) => ok({
    sessions: Object.entries(db.sessions).filter(([, s]) => s.uid === me.id).map(([k, s]) => ({
      id: k.slice(0, 12), device: s.device, ip: s.ip, createdAt: s.createdAt, lastSeen: s.lastSeen, current: k === socket.data.sessionKey
    })).sort((a, b) => b.lastSeen - a.lastSeen)
  }));

  function kickRevokedSockets(uid) {
    for (const sid of Array.from(presence.get(uid) || [])) {
      const sock = io.sockets.sockets.get(sid);
      if (sock && !db.sessions[sock.data.sessionKey]) { sock.emit('auth:revoked'); sock.disconnect(true); }
    }
  }

  on('security:revoke', (data, me) => {
    const target = str(data.id, 20);
    if (!target) return fail('Sessão inválida.');
    for (const [k, s] of Object.entries(db.sessions)) {
      if (s.uid !== me.id || k === socket.data.sessionKey) continue;
      if (target === 'all' || k.startsWith(target)) delete db.sessions[k];
    }
    kickRevokedSockets(me.id);
    scheduleSave();
  });

  // ---------------- PERFIL ----------------
  on('profile:update', (data, me) => {
    if (data.displayName !== undefined) {
      const n = cleanName(data.displayName);
      if (n.length < 2) return fail('O nome precisa ter pelo menos 2 caracteres.');
      me.displayName = n;
    }
    if (data.about !== undefined) me.about = str(data.about, 190);
    if (data.status !== undefined && STATUSES.includes(data.status)) me.status = data.status;
    if (data.customStatus !== undefined) me.customStatus = str(data.customStatus, 60).trim();
    if (data.richPresence !== undefined) {
      const game = str(data.richPresence?.game, 40).trim();
      me.richPresence = game ? { game, startedAt: me.richPresence?.game === game ? me.richPresence.startedAt : now() } : null;
    }
    if (data.friendRequests !== undefined && ['everyone', 'mutual', 'none'].includes(data.friendRequests)) me.settings.friendRequests = data.friendRequests;
    if (data.profileColors !== undefined) {
      if (data.profileColors === null) me.profileColors = null;
      else if (grTier(me) === 'plus' && Array.isArray(data.profileColors) && data.profileColors.length === 2 && data.profileColors.every(isHex)) me.profileColors = data.profileColors;
    }
    for (const field of ['avatar', 'banner']) {
      if (data[field] === undefined || data[field] === null) continue;
      if (data[field] === '') { me[field] = ''; continue; }
      const parsed = store.dataUrlToBuffer(data[field]);
      if (!parsed) return fail('Imagem inválida. Use PNG, JPG, GIF ou WEBP.');
      if (parsed.mime === 'image/gif' && !tierInfo(me).animatedAvatar) return fail('Avatar e banner animados são um benefício do GR.');
      if (parsed.buffer.length > 2.5 * 1024 * 1024) return fail('Imagem muito grande (máx. 2,5 MB).');
      me[field] = `/uploads/${store.saveUploadBuffer(db, me.id, parsed.buffer, parsed.mime, field)}`;
    }
    scheduleSave();
    pushMe(me.id);
    pushProfile(me.id);
  }, { limit: 10 });

  on('presence:idle', (data, me) => {
    const before = idleUsers.has(me.id);
    if (data.idle) idleUsers.add(me.id); else idleUsers.delete(me.id);
    if (before !== idleUsers.has(me.id)) pushProfile(me.id);
  });

  on('user:note', (data, me) => {
    const t = parseId(data.targetId);
    if (!t || !db.users[t]) return fail('Usuário não encontrado.');
    const note = str(data.note, 200).trim();
    if (note) me.notes[t] = note; else delete me.notes[t];
    scheduleSave();
    pushMe(me.id);
  });

  on('daily:claim', (data, me) => {
    const today = todayKey();
    if (me.daily.last === today) return fail('Você já pegou a recompensa de hoje. Volte amanhã!');
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    me.daily.streak = me.daily.last === yesterday ? Math.min((me.daily.streak || 0) + 1, 7) : 1;
    me.daily.last = today;
    const t = tierInfo(me);
    const base = (300 + (me.daily.streak - 1) * 120) * t.dailyMultiplier / t.multiplier;
    const added = addPoints(me, base, 'daily');
    scheduleSave();
    pushMe(me.id);
    return ok({ added, streak: me.daily.streak });
  }, { limit: 5 });

  // ---------------- AMIGOS (por ID) ----------------
  on('friends:lookup', (data, me) => {
    const id = parseId(data.id);
    if (!id || !db.users[id]) return fail('Nenhuma conta com esse ID.');
    if (id === me.id) return fail('Esse é o seu próprio ID.');
    return ok({ profile: publicProfile(db.users[id]) });
  }, { limit: 30 });

  function acceptFriend(me, fromId) {
    const other = db.users[fromId];
    if (!other || !me.incoming.includes(fromId)) return fail('Pedido não encontrado.');
    me.incoming = me.incoming.filter(x => x !== fromId);
    other.outgoing = other.outgoing.filter(x => x !== me.id);
    if (!me.friends.includes(fromId)) me.friends.push(fromId);
    if (!other.friends.includes(me.id)) other.friends.push(me.id);
    scheduleSave();
    pushMe(me.id); pushMe(fromId);
    emitToUser(fromId, 'app:notify', { text: `${me.displayName} aceitou seu pedido de amizade.` });
    return ok({ text: `Agora você e ${other.displayName} são amigos.` });
  }

  on('friends:request', (data, me) => {
    const id = parseId(data.id);
    const target = id && db.users[id];
    if (!target) return fail('Nenhuma conta com esse ID.');
    if (id === me.id) return fail('Você não pode adicionar a si mesmo.');
    if (me.friends.includes(id)) return fail('Vocês já são amigos.');
    if (me.blocked.includes(id)) return fail('Desbloqueie esta pessoa antes de enviar um pedido.');
    if (target.blocked.includes(me.id)) return fail('Não foi possível enviar o pedido.');
    if (me.incoming.includes(id)) return acceptFriend(me, id); // ela já tinha pedido: vira amizade
    if (target.settings.friendRequests === 'none') return fail('Esta pessoa não está aceitando pedidos de amizade.');
    if (target.settings.friendRequests === 'mutual' && !sharesServer(me.id, id)) return fail('Esta pessoa só aceita pedidos de quem está em um servidor em comum.');
    if (me.outgoing.includes(id)) return fail('Pedido já enviado. Aguarde a resposta.');
    if (me.outgoing.length >= 100) return fail('Você tem pedidos pendentes demais.');
    me.outgoing.push(id);
    target.incoming.push(me.id);
    scheduleSave();
    pushMe(me.id); pushMe(id);
    emitToUser(id, 'friends:incoming', { fromId: me.id });
    return ok({ text: `Pedido enviado para ${target.displayName} #${id}.` });
  }, { limit: 10 });

  on('friends:accept', (data, me) => acceptFriend(me, parseId(data.id)));

  on('friends:decline', (data, me) => {
    const id = parseId(data.id);
    me.incoming = me.incoming.filter(x => x !== id);
    if (db.users[id]) db.users[id].outgoing = db.users[id].outgoing.filter(x => x !== me.id);
    scheduleSave(); pushMe(me.id); if (db.users[id]) pushMe(id);
  });

  on('friends:cancel', (data, me) => {
    const id = parseId(data.id);
    me.outgoing = me.outgoing.filter(x => x !== id);
    if (db.users[id]) db.users[id].incoming = db.users[id].incoming.filter(x => x !== me.id);
    scheduleSave(); pushMe(me.id); if (db.users[id]) pushMe(id);
  });

  on('friends:remove', (data, me) => {
    const id = parseId(data.id);
    me.friends = me.friends.filter(x => x !== id);
    if (db.users[id]) db.users[id].friends = db.users[id].friends.filter(x => x !== me.id);
    scheduleSave(); pushMe(me.id); if (db.users[id]) pushMe(id);
  });

  on('user:block', (data, me) => {
    const id = parseId(data.id);
    if (!id || !db.users[id] || id === me.id) return fail('Usuário inválido.');
    const other = db.users[id];
    if (me.blocked.includes(id)) {
      me.blocked = me.blocked.filter(x => x !== id);
    } else {
      me.blocked.push(id);
      me.friends = me.friends.filter(x => x !== id);
      other.friends = other.friends.filter(x => x !== me.id);
      me.incoming = me.incoming.filter(x => x !== id);
      me.outgoing = me.outgoing.filter(x => x !== id);
      other.incoming = other.incoming.filter(x => x !== me.id);
      other.outgoing = other.outgoing.filter(x => x !== me.id);
      pushMe(id);
    }
    scheduleSave();
    pushMe(me.id);
  });

  // ---------------- DMs E GRUPOS ----------------
  on('dm:open', (data, me) => {
    const id = parseId(data.id);
    if (!id || !db.users[id] || id === me.id) return fail('Usuário inválido.');
    const channelId = 'dm:' + [me.id, id].sort((a, b) => a - b).join(':');
    const err = writeError(me.id, resolveChannel(channelId));
    if (err && !(db.messages[channelId] || []).length) return fail(err);
    if (!me.dms.includes(id)) { me.dms.unshift(id); scheduleSave(); pushMe(me.id); }
    return ok({ channelId });
  });

  on('dm:close', (data, me) => {
    const id = parseId(data.id);
    me.dms = me.dms.filter(x => x !== id);
    scheduleSave(); pushMe(me.id);
  });

  const pushGroups = (uids) => { for (const uid of uids) emitToUser(uid, 'groups:update', db.groups.filter(g => g.members.includes(uid))); };

  on('group:create', (data, me) => {
    const name = cleanName(data.name, 40);
    if (!name) return fail('Dê um nome ao grupo.');
    const members = Array.from(new Set((Array.isArray(data.members) ? data.members : []).map(parseId)))
      .filter(id => id && me.friends.includes(id)).slice(0, 9);
    if (!members.length) return fail('Escolha pelo menos um amigo.');
    const group = { id: store.newId('gdm'), name, ownerId: me.id, members: [me.id, ...members], createdAt: now() };
    db.groups.push(group);
    scheduleSave();
    pushGroups(group.members);
    systemMessage(resolveChannel(group.id), `**${me.displayName}** criou o grupo.`);
    return ok({ groupId: group.id });
  }, { limit: 5 });

  on('group:leave', (data, me) => {
    const g = db.groups.find(x => x.id === str(data.groupId, 60));
    if (!g || !g.members.includes(me.id)) return fail('Grupo não encontrado.');
    const before = [...g.members];
    g.members = g.members.filter(x => x !== me.id);
    if (!g.members.length) { db.groups = db.groups.filter(x => x !== g); delete db.messages[g.id]; }
    else {
      if (g.ownerId === me.id) g.ownerId = g.members[0];
      systemMessage(resolveChannel(g.id), `**${me.displayName}** saiu do grupo.`);
    }
    scheduleSave();
    pushGroups(before);
  });

  on('group:add', (data, me) => {
    const g = db.groups.find(x => x.id === str(data.groupId, 60));
    const id = parseId(data.id);
    if (!g || !g.members.includes(me.id)) return fail('Grupo não encontrado.');
    if (!id || !me.friends.includes(id)) return fail('Você só pode adicionar amigos.');
    if (g.members.includes(id)) return fail('Essa pessoa já está no grupo.');
    if (g.members.length >= 10) return fail('Grupos têm no máximo 10 pessoas.');
    g.members.push(id);
    scheduleSave();
    pushGroups(g.members);
    systemMessage(resolveChannel(g.id), `**${me.displayName}** adicionou **${db.users[id].displayName}**.`);
  });

  on('group:rename', (data, me) => {
    const g = db.groups.find(x => x.id === str(data.groupId, 60));
    const name = cleanName(data.name, 40);
    if (!g || !g.members.includes(me.id) || !name) return fail('Não foi possível renomear.');
    g.name = name;
    scheduleSave();
    pushGroups(g.members);
  });

  // ---------------- CANAIS: HISTÓRICO, DIGITANDO, BUSCA ----------------
  on('channel:open', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    for (const room of socket.rooms) if (room.startsWith('channel:')) socket.leave(room);
    socket.join(`channel:${ctx.id}`);
    const list = db.messages[ctx.id] || [];
    return ok({ channelId: ctx.id, messages: list.slice(-PAGE), hasMore: list.length > PAGE });
  }, { limit: 40 });

  on('channel:history', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    const list = db.messages[ctx.id] || [];
    const idx = list.findIndex(m => m.id === str(data.before, 40));
    const end = idx < 0 ? 0 : idx;
    return ok({ messages: list.slice(Math.max(0, end - PAGE), end), hasMore: end - PAGE > 0 });
  }, { limit: 30 });

  on('typing', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return;
    socket.to(`channel:${ctx.id}`).emit('typing', { channelId: ctx.id, uid: me.id, on: !!data.on });
  }, { limit: 30 });

  on('message:search', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    const q = str(data.query, 80).trim().toLowerCase();
    if (q.length < 2) return ok({ results: [] });
    return ok({ results: (db.messages[ctx.id] || []).filter(m => (m.content || '').toLowerCase().includes(q)).slice(-40).reverse() });
  }, { limit: 10 });

  // ---------------- MENSAGENS ----------------
  on('message:send', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    const err = writeError(me.id, ctx);
    if (err) return fail(err);
    const limits = tierInfo(me);
    let content = str(data.content, limits.messageLength + 10).trim();
    if (content.length > limits.messageLength) return fail(`Mensagem longa demais (máx. ${limits.messageLength} caracteres).`);
    const attachments = attachmentsFrom(me.id, data.attachments);

    let poll = null;
    if (data.poll && typeof data.poll === 'object') {
      const question = str(data.poll.question, 200).trim();
      const options = (Array.isArray(data.poll.options) ? data.poll.options : []).map(o => str(o, 80).trim()).filter(Boolean).slice(0, 6);
      if (!question || options.length < 2) return fail('A enquete precisa de uma pergunta e pelo menos 2 opções.');
      poll = { question, multi: !!data.poll.multi, options: options.map((text, i) => ({ id: 'o' + i, text, votes: [] })) };
    }
    if (!content && !attachments.length && !poll) return fail('Mensagem vazia.');

    if (ctx.kind === 'server') {
      if (ctx.ch.slowmode > 0 && !hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES') && !cooldown(`slow:${me.id}:${ctx.id}`, ctx.ch.slowmode * 1000)) {
        return fail(`Modo lento: espere ${ctx.ch.slowmode}s entre mensagens.`);
      }
      if (/@(everyone|here)\b/.test(content) && !hasPerm(ctx.srv, me.id, 'MENTION_EVERYONE')) content = content.replace(/@(everyone|here)\b/g, '@​$1');
    }

    const replyMsg = data.replyToId ? findMessage(ctx.id, data.replyToId) : null;
    const msg = {
      id: msgId(), channelId: ctx.id, authorId: me.id, content,
      replyTo: replyMsg ? { id: replyMsg.id, authorId: replyMsg.authorId, botName: replyMsg.botName, content: str(replyMsg.content, 120) } : null,
      attachments, poll, forwardedFrom: null, reactions: {}, pinned: false, editedAt: null, thread: [], createdAt: now()
    };
    if (!db.messages[ctx.id]) db.messages[ctx.id] = [];
    db.messages[ctx.id].push(msg);
    trimChannel(ctx.id);

    if (cooldown(`earn:${me.id}`, 15000)) { me.xp += 5; addPoints(me, 3, 'message'); }

    if (ctx.kind === 'dm') {
      for (const m of ctx.members) {
        const other = ctx.members.find(x => x !== m);
        const u = db.users[m];
        if (u.dms[0] !== other) { u.dms = [other, ...u.dms.filter(x => x !== other)].slice(0, 100); pushMe(m); }
      }
    }
    scheduleSave();
    deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv?.id || null, message: msg });
    if (ctx.kind === 'server' && !ctx.ch.isPrivate) botNamespace.emit('messageCreate', { channelId: ctx.id, serverId: ctx.srv.id, authorId: me.id, author: me.displayName, content });
    return ok({ id: msg.id });
  }, { limit: 25 });

  on('message:forward', (data, me) => {
    const src = resolveChannel(data.fromChannelId);
    if (!canRead(me.id, src)) return fail('Mensagem original indisponível.');
    const orig = findMessage(src.id, data.messageId);
    if (!orig) return fail('Mensagem original não encontrada.');
    const dst = resolveChannel(data.toChannelId);
    const err = writeError(me.id, dst);
    if (err) return fail(err);
    const authorName = orig.isBot ? orig.botName : (db.users[orig.authorId]?.displayName || 'Alguém');
    const msg = {
      id: msgId(), channelId: dst.id, authorId: me.id, content: orig.content || '', replyTo: null,
      attachments: (orig.attachments || []).map(a => ({ ...a })), poll: null,
      forwardedFrom: { authorName }, reactions: {}, pinned: false, editedAt: null, thread: [], createdAt: now()
    };
    if (!db.messages[dst.id]) db.messages[dst.id] = [];
    db.messages[dst.id].push(msg);
    scheduleSave();
    deliver(dst, 'message:new', { channelId: dst.id, serverId: dst.srv?.id || null, message: msg });
    return ok({ text: 'Mensagem encaminhada.' });
  }, { limit: 10 });

  function msgContext(data, me) {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return {};
    return { ctx, msg: findMessage(ctx.id, data.messageId) };
  }
  const updated = (ctx, msg) => deliver(ctx, 'message:updated', { channelId: ctx.id, message: msg });

  on('message:edit', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg || msg.authorId !== me.id || msg.isSystem || msg.isBot) return fail('Você só pode editar suas mensagens.');
    const content = str(data.content, tierInfo(me).messageLength).trim();
    if (!content && !msg.attachments?.length) return fail('A mensagem não pode ficar vazia.');
    msg.content = content;
    msg.editedAt = now();
    scheduleSave();
    updated(ctx, msg);
  });

  on('message:delete', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    const isAuthor = msg.authorId === me.id && !msg.isSystem && !msg.isBot;
    const isMod = ctx.kind === 'server' && hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES');
    if (!isAuthor && !isMod) return fail('Você precisa da permissão "Gerenciar mensagens".');
    db.messages[ctx.id] = db.messages[ctx.id].filter(m => m.id !== msg.id);
    if (ctx.kind === 'server' && !isAuthor) addAudit(ctx.srv, me.id, `Apagou uma mensagem de ${msg.isBot ? msg.botName : db.users[msg.authorId]?.displayName || 'alguém'}`);
    scheduleSave();
    deliver(ctx, 'message:deleted', { channelId: ctx.id, messageId: msg.id });
  });

  on('message:react', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    if (ctx.kind === 'dm' && writeError(me.id, ctx)) return fail('Não é possível reagir aqui.');
    const emoji = str(data.emoji, 16);
    if (!emoji || /[<>"'&\s\\]/.test(emoji) || [...emoji].length > 4) return fail('Emoji inválido.');
    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[emoji] && Object.keys(msg.reactions).length >= 20) return fail('Esta mensagem já tem reações demais.');
    const list = msg.reactions[emoji] || [];
    msg.reactions[emoji] = list.includes(me.id) ? list.filter(x => x !== me.id) : [...list, me.id];
    if (!msg.reactions[emoji].length) delete msg.reactions[emoji];
    scheduleSave();
    updated(ctx, msg);
  }, { limit: 30 });

  on('message:pin', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    if (ctx.kind === 'server' && !hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES')) return fail('Você precisa da permissão "Gerenciar mensagens" para fixar.');
    msg.pinned = !msg.pinned;
    scheduleSave();
    updated(ctx, msg);
    if (msg.pinned) systemMessage(ctx, `**${me.displayName}** fixou uma mensagem.`);
  });

  on('thread:send', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    const err = writeError(me.id, ctx);
    if (err) return fail(err);
    const content = str(data.content, 2000).trim();
    if (!content) return fail('Resposta vazia.');
    if (!msg.thread) msg.thread = [];
    if (msg.thread.length >= 500) return fail('Este tópico atingiu o limite de respostas.');
    msg.thread.push({ id: msgId(), authorId: me.id, content, createdAt: now() });
    scheduleSave();
    updated(ctx, msg);
  }, { limit: 20 });

  on('poll:vote', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg?.poll) return fail('Enquete não encontrada.');
    const opt = msg.poll.options.find(o => o.id === str(data.optionId, 4));
    if (!opt) return fail('Opção inválida.');
    if (msg.poll.multi) {
      opt.votes = opt.votes.includes(me.id) ? opt.votes.filter(x => x !== me.id) : [...opt.votes, me.id];
    } else {
      const had = opt.votes.includes(me.id);
      msg.poll.options.forEach(o => { o.votes = o.votes.filter(x => x !== me.id); });
      if (!had) opt.votes.push(me.id);
    }
    scheduleSave();
    updated(ctx, msg);
  });

  on('report:submit', (data, me) => {
    if (!cooldown(`report:${me.id}`, 15000)) return fail('Aguarde um pouco antes de enviar outra denúncia.');
    const targetId = parseId(data.targetId);
    if (!targetId || !db.users[targetId]) return fail('Usuário inválido.');
    let serverId = null, messageContent = '';
    if (data.channelId) {
      const ctx = resolveChannel(data.channelId);
      if (canRead(me.id, ctx)) {
        if (ctx.kind === 'server') serverId = ctx.srv.id;
        const m = data.messageId ? findMessage(ctx.id, data.messageId) : null;
        if (m) messageContent = str(m.content, 300);
      }
    }
    if (!serverId && data.serverId && findServer(data.serverId)?.members[me.id]) serverId = data.serverId;
    const rep = {
      id: store.newId('rep'), serverId: serverId || 'srv-geral', reporterId: me.id, targetId,
      category: str(data.category, 40), reason: str(data.reason, 500), messageContent, createdAt: now()
    };
    db.reports.unshift(rep);
    db.reports = db.reports.slice(0, 300);
    scheduleSave();
    const srv = findServer(rep.serverId);
    if (srv) pushServer(srv);
    return ok({ text: 'Denúncia enviada para a moderação.' });
  }, { limit: 5 });

  on('report:resolve', (data, me) => {
    const rep = db.reports.find(r => r.id === str(data.reportId, 60));
    const srv = rep && findServer(rep.serverId);
    if (!srv || !(hasPerm(srv, me.id, 'BAN_MEMBERS') || hasPerm(srv, me.id, 'KICK_MEMBERS'))) return fail('Sem permissão.');
    db.reports = db.reports.filter(r => r !== rep);
    scheduleSave();
    pushServer(srv);
  });

  // ---------------- LOJA E GR ----------------
  on('shop:buy', (data, me) => {
    if (data.bundleId) {
      const b = catalog.BUNDLES.find(x => x.id === data.bundleId);
      if (!b) return fail('Pacote não encontrado.');
      const missing = b.items.filter(i => !me.inventory.includes(i));
      if (!missing.length) return fail('Você já tem todos os itens deste pacote.');
      const price = bundlePrice(me, b);
      if (me.points < price) return fail(`Faltam ${(price - me.points).toLocaleString('pt-BR')} cristais.`);
      me.points -= price;
      me.inventory.push(...missing);
      scheduleSave(); pushMe(me.id);
      return ok({ text: `${b.name} é seu!` });
    }
    const item = catalog.SHOP_ITEMS.find(i => i.id === data.itemId);
    if (!item) return fail('Item não encontrado.');
    if (me.inventory.includes(item.id)) return fail('Você já tem este item.');
    if (item.grOnly && grTier(me) === 'none') return fail('Este item é exclusivo para quem tem GR.');
    const price = itemPrice(me, item);
    if (me.points < price) return fail(`Faltam ${(price - me.points).toLocaleString('pt-BR')} cristais.`);
    me.points -= price;
    me.inventory.push(item.id);
    if (item.category !== 'sound') me.equipped[item.category] = item.id;
    scheduleSave(); pushMe(me.id); pushProfile(me.id);
    return ok({ text: `${item.name} comprado${item.category !== 'sound' ? ' e equipado' : ''}.` });
  }, { limit: 10 });

  on('shop:equip', (data, me) => {
    const item = catalog.SHOP_ITEMS.find(i => i.id === data.itemId);
    if (!item || !catalog.EQUIP_SLOTS.includes(item.category)) return fail('Item inválido.');
    if (!me.inventory.includes(item.id)) return fail('Você não tem este item.');
    if (item.grOnly && grTier(me) === 'none') return fail('Este item precisa de GR ativo para ser usado.');
    me.equipped[item.category] = me.equipped[item.category] === item.id ? null : item.id;
    scheduleSave(); pushMe(me.id); pushProfile(me.id);
  });

  on('shop:gift', (data, me) => {
    const to = parseId(data.toId);
    const friend = to && db.users[to];
    if (!friend || !me.friends.includes(to)) return fail('Você só pode presentear amigos.');
    const item = catalog.SHOP_ITEMS.find(i => i.id === data.itemId);
    if (!item) return fail('Item não encontrado.');
    if (friend.inventory.includes(item.id)) return fail(`${friend.displayName} já tem este item.`);
    if (item.grOnly && grTier(friend) === 'none') return fail('Este item exige GR de quem recebe.');
    const price = itemPrice(me, item);
    if (me.points < price) return fail(`Faltam ${(price - me.points).toLocaleString('pt-BR')} cristais.`);
    me.points -= price;
    friend.inventory.push(item.id);
    scheduleSave(); pushMe(me.id); pushMe(to);
    emitToUser(to, 'app:notify', { text: `${me.displayName} te deu de presente: ${item.name}!` });
    return ok({ text: `Presente enviado para ${friend.displayName}.` });
  }, { limit: 5 });

  on('gr:buy', (data, me) => {
    const tier = catalog.GR_TIERS[data.tier];
    if (!tier || tier.id === 'none') return fail('Plano inválido.');
    const targetId = data.giftTo ? parseId(data.giftTo) : me.id;
    const target = targetId && db.users[targetId];
    if (!target) return fail('Usuário não encontrado.');
    if (targetId !== me.id && !me.friends.includes(targetId)) return fail('Você só pode presentear amigos.');
    if (target.gr.lifetime) return fail(targetId === me.id ? 'Você já tem GR vitalício.' : `${target.displayName} já tem GR vitalício.`);
    const current = grTier(target);
    const rank = { none: 0, lite: 1, plus: 2 };
    if (rank[current] > rank[tier.id]) return fail('Já existe um plano GR maior ativo. Ele precisa acabar antes.');
    if (me.points < tier.price) return fail(`Faltam ${(tier.price - me.points).toLocaleString('pt-BR')} cristais.`);
    me.points -= tier.price;
    const start = current === 'none' ? now() : target.gr.expiresAt;
    target.gr = { tier: tier.id, expiresAt: start + catalog.GR_DURATION_MS, lifetime: false };
    scheduleSave();
    pushMe(me.id); pushMe(targetId); pushProfile(targetId);
    if (targetId !== me.id) emitToUser(targetId, 'app:notify', { text: `${me.displayName} te deu ${tier.name} por 30 dias!` });
    return ok({ text: targetId === me.id ? `${tier.name} ativo até ${new Date(target.gr.expiresAt).toLocaleDateString('pt-BR')}.` : `Você deu ${tier.name} para ${target.displayName}.` });
  }, { limit: 5 });

  // ---------------- SERVIDORES ----------------
  on('server:create', (data, me) => {
    const name = cleanName(data.name, 60);
    if (name.length < 2) return fail('Dê um nome com pelo menos 2 caracteres.');
    if (db.servers.filter(s => s.ownerId === me.id).length >= 25) return fail('Você atingiu o limite de 25 servidores próprios.');
    const srv = {
      id: store.newId('srv'), name, icon: '', ownerId: me.id, roles: store.createDefaultRoles(),
      members: { [me.id]: ['role-everyone', 'role-admin'] }, timeouts: {}, bans: [], auditLog: [], invites: [], createdAt: now(),
      channels: [
        { id: store.newId('ch'), name: 'geral', type: 'text', isPrivate: false, allowedRoles: [], slowmode: 0, topic: '' },
        { id: store.newId('ch'), name: 'Sala de voz', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 }
      ]
    };
    addAudit(srv, me.id, 'Criou o servidor');
    db.servers.push(srv);
    scheduleSave();
    pushServer(srv);
    return ok({ serverId: srv.id });
  }, { limit: 5 });

  function srvWith(data, me, perm) {
    const srv = findServer(str(data.serverId, 60));
    if (!srv || !srv.members[me.id]) return { error: 'Servidor não encontrado.' };
    if (perm && !hasPerm(srv, me.id, perm)) return { error: 'Você não tem permissão para isso.' };
    return { srv };
  }

  on('server:update', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_SERVER');
    if (error) return fail(error);
    if (data.name !== undefined) {
      const name = cleanName(data.name, 60);
      if (name.length < 2) return fail('Nome muito curto.');
      srv.name = name;
    }
    if (data.icon !== undefined && data.icon !== null) {
      if (data.icon === '') srv.icon = '';
      else {
        const parsed = store.dataUrlToBuffer(data.icon);
        if (!parsed || parsed.buffer.length > 1024 * 1024) return fail('Ícone inválido (imagem de até 1 MB).');
        srv.icon = `/uploads/${store.saveUploadBuffer(db, me.id, parsed.buffer, parsed.mime, 'icon')}`;
      }
    }
    addAudit(srv, me.id, 'Atualizou as informações do servidor');
    scheduleSave();
    pushServer(srv);
  });

  on('server:delete', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    if (srv.id === 'srv-geral') return fail('O servidor principal não pode ser excluído.');
    if (srv.ownerId !== me.id) return fail('Só quem criou o servidor pode excluí-lo.');
    for (const ch of srv.channels) {
      delete db.messages[ch.id];
      for (const sid of Array.from(voiceRooms.get(ch.id)?.keys() || [])) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
    }
    const members = Object.keys(srv.members);
    db.servers = db.servers.filter(s => s !== srv);
    db.reports = db.reports.filter(r => r.serverId !== srv.id);
    scheduleSave();
    for (const uid of members) { emitToUser(uid, 'server:removed', { serverId: srv.id }); syncServerRooms(uid); }
  });

  on('server:leave', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    if (srv.id === 'srv-geral') return fail('Todo mundo faz parte do servidor principal.');
    if (srv.ownerId === me.id) return fail('Transfira ou exclua o servidor antes de sair.');
    delete srv.members[me.id];
    removeFromServerVoice(srv, me.id);
    addAudit(srv, me.id, 'Saiu do servidor');
    scheduleSave();
    pushServer(srv, [me.id]);
  });

  on('server:transfer', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    const to = parseId(data.toId);
    if (srv.ownerId !== me.id) return fail('Só quem é dono pode transferir.');
    if (!to || !srv.members[to] || to === me.id) return fail('A pessoa precisa ser membro do servidor.');
    srv.ownerId = to;
    addAudit(srv, me.id, `Transferiu o servidor para ${db.users[to].displayName}`);
    scheduleSave();
    pushServer(srv);
  });

  on('invite:create', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    if (!hasPerm(srv, me.id, 'CREATE_INVITE') && !hasPerm(srv, me.id, 'MANAGE_SERVER')) {
      if (srv.invites[0]) return ok({ code: srv.invites[0].code });
      return fail('Você não tem permissão para criar convites.');
    }
    const mine = srv.invites.find(i => i.createdBy === me.id);
    if (mine) return ok({ code: mine.code });
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const code = Array.from(crypto.randomBytes(8), b => alphabet[b % alphabet.length]).join('');
    srv.invites.push({ code, createdBy: me.id, uses: 0, createdAt: now() });
    scheduleSave();
    pushServer(srv);
    return ok({ code });
  });

  on('invite:revoke', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_SERVER');
    if (error) return fail(error);
    srv.invites = srv.invites.filter(i => i.code !== str(data.code, 20));
    scheduleSave();
    pushServer(srv);
  });

  on('server:join', (data, me) => {
    const code = str(data.code, 120).trim().replace(/^.*\//, '');
    if (!code) return fail('Cole um código de convite.');
    const srv = db.servers.find(s => s.invites.some(i => i.code === code)) || findServer(code);
    if (!srv) return fail('Convite inválido ou expirado.');
    if (srv.bans.includes(me.id)) return fail('Você foi banido deste servidor.');
    if (srv.members[me.id]) return ok({ serverId: srv.id });
    addMember(srv, me.id);
    const inv = srv.invites.find(i => i.code === code);
    if (inv) inv.uses++;
    addAudit(srv, me.id, 'Entrou no servidor');
    scheduleSave();
    pushServer(srv);
    const first = srv.channels.find(c => c.type === 'text' && !c.isPrivate);
    if (first) systemMessage(resolveChannel(first.id), `**${me.displayName}** entrou no servidor. Boas-vindas!`);
    return ok({ serverId: srv.id });
  }, { limit: 10 });

  // ---------------- CARGOS ----------------
  on('role:create', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    if (srv.roles.length >= 50) return fail('Limite de 50 cargos.');
    const role = { id: store.newId('role'), name: cleanName(data.name || 'Novo cargo', 32) || 'Novo cargo', color: isHex(data.color) ? data.color : '#8b7cf6', separate: false, permissions: ['SEND_MESSAGES', 'CONNECT_VOICE'] };
    srv.roles.splice(1, 0, role); // entra logo acima do @everyone (posição mais baixa)
    addAudit(srv, me.id, `Criou o cargo ${role.name}`);
    scheduleSave(); pushServer(srv);
    return ok({ roleId: role.id });
  });

  on('role:update', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    const role = srv.roles.find(r => r.id === data.roleId);
    if (!role) return fail('Cargo não encontrado.');
    if (!canManageRole(srv, me.id, role.id)) return fail('Você só pode editar cargos abaixo do seu.');
    if (role.id !== 'role-everyone' && data.name !== undefined) role.name = cleanName(data.name, 32) || role.name;
    if (isHex(data.color)) role.color = data.color;
    if (data.separate !== undefined) role.separate = !!data.separate;
    if (Array.isArray(data.permissions)) {
      let perms = data.permissions.filter(p => ALL_PERMISSIONS.includes(p));
      if (srv.ownerId !== me.id && perms.includes('ADMINISTRATOR') && !role.permissions.includes('ADMINISTRATOR')) perms = perms.filter(p => p !== 'ADMINISTRATOR');
      role.permissions = perms;
    }
    addAudit(srv, me.id, `Atualizou o cargo ${role.name}`);
    scheduleSave(); pushServer(srv);
  });

  on('role:move', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    const idx = roleIndex(srv, data.roleId);
    const to = idx + (data.dir === 'up' ? 1 : -1);
    if (idx <= 0 || to <= 0 || to >= srv.roles.length) return fail('Não é possível mover este cargo.');
    if (!canManageRole(srv, me.id, srv.roles[idx].id) || !canManageRole(srv, me.id, srv.roles[to].id)) return fail('Você só pode reordenar cargos abaixo do seu.');
    [srv.roles[idx], srv.roles[to]] = [srv.roles[to], srv.roles[idx]];
    scheduleSave(); pushServer(srv);
  });

  on('role:delete', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    if (data.roleId === 'role-everyone') return fail('O cargo @everyone não pode ser excluído.');
    if (!canManageRole(srv, me.id, data.roleId)) return fail('Você só pode excluir cargos abaixo do seu.');
    const role = srv.roles.find(r => r.id === data.roleId);
    srv.roles = srv.roles.filter(r => r.id !== data.roleId);
    for (const uid of Object.keys(srv.members)) srv.members[uid] = srv.members[uid].filter(r => r !== data.roleId);
    for (const ch of srv.channels) ch.allowedRoles = (ch.allowedRoles || []).filter(r => r !== data.roleId);
    addAudit(srv, me.id, `Excluiu o cargo ${role?.name || ''}`);
    scheduleSave(); pushServer(srv);
  });

  on('member:toggle-role', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    const target = parseId(data.targetId);
    if (!target || !srv.members[target]) return fail('Membro não encontrado.');
    if (data.roleId === 'role-everyone' || !srv.roles.find(r => r.id === data.roleId)) return fail('Cargo inválido.');
    if (!canManageRole(srv, me.id, data.roleId)) return fail('Você só pode dar cargos abaixo do seu.');
    if (target !== me.id && !outranks(srv, me.id, target)) return fail('Você não pode alterar cargos de alguém igual ou acima de você.');
    const list = srv.members[target];
    srv.members[target] = list.includes(data.roleId) ? list.filter(r => r !== data.roleId) : [...list, data.roleId];
    addAudit(srv, me.id, `Alterou os cargos de ${db.users[target].displayName}`);
    scheduleSave(); pushServer(srv);
  });

  function moderate(data, me, perm, fn) {
    const { srv, error } = srvWith(data, me, perm);
    if (error) return fail(error);
    const target = parseId(data.targetId);
    if (!target || !db.users[target] || !srv.members[target]) return fail('Membro não encontrado.');
    if (!outranks(srv, me.id, target)) return fail('Você não pode fazer isso com alguém igual ou acima de você.');
    return fn(srv, target);
  }

  on('member:kick', (data, me) => moderate(data, me, 'KICK_MEMBERS', (srv, target) => {
    if (srv.id === 'srv-geral') return fail('No servidor principal use banimento ou castigo.');
    delete srv.members[target];
    removeFromServerVoice(srv, target);
    addAudit(srv, me.id, `Expulsou ${db.users[target].displayName}`);
    scheduleSave();
    pushServer(srv, [target]);
    emitToUser(target, 'app:notify', { text: `Você foi expulso de ${srv.name}.` });
  }));

  on('member:ban', (data, me) => moderate(data, me, 'BAN_MEMBERS', (srv, target) => {
    if (!srv.bans.includes(target)) srv.bans.push(target);
    delete srv.members[target];
    removeFromServerVoice(srv, target);
    addAudit(srv, me.id, `Baniu ${db.users[target].displayName}`);
    scheduleSave();
    pushServer(srv, [target]);
    emitToUser(target, 'app:notify', { text: `Você foi banido de ${srv.name}.` });
  }));

  on('member:unban', (data, me) => {
    const { srv, error } = srvWith(data, me, 'BAN_MEMBERS');
    if (error) return fail(error);
    const target = parseId(data.targetId);
    srv.bans = srv.bans.filter(x => x !== target);
    addAudit(srv, me.id, `Removeu o banimento de ${db.users[target]?.displayName || '#' + target}`);
    if (srv.id === 'srv-geral' && db.users[target]) addMember(srv, target);
    scheduleSave(); pushServer(srv, [target]);
  });

  on('member:timeout', (data, me) => moderate(data, me, 'TIMEOUT_MEMBERS', (srv, target) => {
    const minutes = Math.max(0, Math.min(10080, Number(data.minutes) || 0));
    if (minutes === 0) delete srv.timeouts[target];
    else srv.timeouts[target] = now() + minutes * 60000;
    addAudit(srv, me.id, minutes ? `Deixou ${db.users[target].displayName} de castigo por ${minutes} min` : `Tirou ${db.users[target].displayName} do castigo`);
    scheduleSave(); pushServer(srv);
    if (minutes) { removeFromServerVoice(srv, target); emitToUser(target, 'app:notify', { text: `Você está de castigo em ${srv.name} por ${minutes} min.` }); }
  }));

  // ---------------- CANAIS ----------------
  on('channel:create', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_CHANNELS');
    if (error) return fail(error);
    if (srv.channels.length >= 100) return fail('Limite de 100 canais.');
    const type = ['text', 'announcement', 'voice'].includes(data.type) ? data.type : 'text';
    let name = cleanName(data.name, 40);
    if (type !== 'voice') name = name.toLowerCase().replace(/\s+/g, '-');
    if (!name) return fail('Dê um nome ao canal.');
    const isPrivate = !!data.isPrivate;
    const ch = {
      id: store.newId('ch'), name, type, isPrivate,
      allowedRoles: isPrivate && Array.isArray(data.allowedRoles) ? data.allowedRoles.filter(r => srv.roles.some(x => x.id === r)) : [],
      slowmode: Math.max(0, Math.min(3600, Number(data.slowmode) || 0)),
      topic: str(data.topic, 200)
    };
    srv.channels.push(ch);
    addAudit(srv, me.id, `Criou o canal ${name}`);
    scheduleSave(); pushServer(srv);
    return ok({ channelId: ch.id });
  });

  on('channel:update', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_CHANNELS');
    if (error) return fail(error);
    const ch = srv.channels.find(c => c.id === data.channelId);
    if (!ch) return fail('Canal não encontrado.');
    if (data.name !== undefined) {
      let name = cleanName(data.name, 40);
      if (ch.type !== 'voice') name = name.toLowerCase().replace(/\s+/g, '-');
      if (name) ch.name = name;
    }
    if (data.topic !== undefined) ch.topic = str(data.topic, 200);
    if (data.isPrivate !== undefined) ch.isPrivate = !!data.isPrivate;
    if (Array.isArray(data.allowedRoles)) ch.allowedRoles = data.allowedRoles.filter(r => srv.roles.some(x => x.id === r));
    if (!ch.isPrivate) ch.allowedRoles = [];
    if (data.slowmode !== undefined) ch.slowmode = Math.max(0, Math.min(3600, Number(data.slowmode) || 0));
    if (data.move === 'up' || data.move === 'down') {
      const i = srv.channels.indexOf(ch), j = i + (data.move === 'up' ? -1 : 1);
      if (j >= 0 && j < srv.channels.length) [srv.channels[i], srv.channels[j]] = [srv.channels[j], srv.channels[i]];
    }
    addAudit(srv, me.id, `Editou o canal ${ch.name}`);
    scheduleSave(); pushServer(srv);
  });

  on('channel:delete', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_CHANNELS');
    if (error) return fail(error);
    const ch = srv.channels.find(c => c.id === data.channelId);
    if (!ch) return fail('Canal não encontrado.');
    for (const sid of Array.from(voiceRooms.get(ch.id)?.keys() || [])) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
    srv.channels = srv.channels.filter(c => c !== ch);
    delete db.messages[ch.id];
    addAudit(srv, me.id, `Excluiu o canal ${ch.name}`);
    scheduleSave(); pushServer(srv);
  });

  // ---------------- VOZ E WEBRTC ----------------
  on('voice:join', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!ctx || ctx.kind !== 'server' || ctx.ch.type !== 'voice') return fail('Sala de voz não encontrada.');
    if (!canViewChannel(ctx.srv, ctx.ch, me.id) || !hasPerm(ctx.srv, me.id, 'CONNECT_VOICE')) return fail('Sem permissão para entrar nesta sala.');
    if (isTimedOut(ctx.srv, me.id)) return fail('Você está de castigo neste servidor.');
    const target = voiceRooms.get(ctx.id);
    if (target && target.size >= 25 && !target.has(socket.id)) return fail('Esta sala está cheia (máx. 25).');
    leaveVoice(socket);
    if (!voiceRooms.has(ctx.id)) voiceRooms.set(ctx.id, new Map());
    const room = voiceRooms.get(ctx.id);
    const peers = Array.from(room.entries()).map(([socketId, s]) => ({ socketId, uid: s.uid, streaming: s.streaming, streamId: s.streamId }));
    room.set(socket.id, { uid: me.id, muted: !!data.muted, deafened: !!data.deafened, streaming: false, streamId: null });
    socket.join(`voice:${ctx.id}`);
    socket.to(`voice:${ctx.id}`).emit('voice:peer-joined', { socketId: socket.id, uid: me.id });
    broadcastVoice(ctx.id);
    return ok({ channelId: ctx.id, serverId: ctx.srv.id, peers, canStream: hasPerm(ctx.srv, me.id, 'STREAM_SCREEN') });
  }, { limit: 10 });

  on('voice:leave', () => leaveVoice(socket));

  on('voice:update', (data, me) => {
    const vr = voiceRoomOf(socket.id);
    if (!vr) return fail('Você não está em uma sala de voz.');
    const st = vr.room.get(socket.id);
    if (data.muted !== undefined) st.muted = !!data.muted;
    if (data.deafened !== undefined) st.deafened = !!data.deafened;
    if (data.streaming !== undefined) {
      const ctx = resolveChannel(vr.channelId);
      if (data.streaming && !hasPerm(ctx.srv, me.id, 'STREAM_SCREEN')) return fail('Sem permissão para transmitir a tela aqui.');
      st.streaming = !!data.streaming;
      st.streamId = st.streaming ? str(data.streamId, 100) : null;
      socket.to(`voice:${vr.channelId}`).emit('voice:peer-stream', { socketId: socket.id, streaming: st.streaming, streamId: st.streamId });
    }
    broadcastVoice(vr.channelId);
  }, { limit: 30 });

  on('voice:soundboard', (data, me) => {
    const vr = voiceRoomOf(socket.id);
    if (!vr) return fail('Entre em uma sala de voz primeiro.');
    const soundId = str(data.soundId, 40);
    if (soundId !== 'sound-free' && !me.inventory.includes(soundId)) return fail('Você não tem este som.');
    if (!cooldown(`sb:${me.id}`, 3000)) return fail('Espere alguns segundos entre um som e outro.');
    io.to(`voice:${vr.channelId}`).emit('voice:play-sound', { soundId, uid: me.id });
  }, { limit: 10 });

  on('webrtc:signal', (data) => {
    const vr = voiceRoomOf(socket.id);
    const to = str(data.to, 40);
    if (!vr || !vr.room.has(to) || to === socket.id) return;
    const payload = { from: socket.id };
    if (data.description && typeof data.description === 'object') payload.description = { type: str(data.description.type, 10), sdp: str(data.description.sdp, 200000) };
    if (data.candidate && typeof data.candidate === 'object') payload.candidate = data.candidate;
    io.to(to).emit('webrtc:signal', payload);
  }, { limit: 400 });

  socket.on('disconnect', () => {
    leaveVoice(socket);
    const uid = socket.data.uid;
    if (!uid || !presence.has(uid)) return;
    presence.get(uid).delete(socket.id);
    if (presence.get(uid).size === 0) {
      presence.delete(uid);
      idleUsers.delete(uid);
      pushProfile(uid);
    }
  });
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { writeNow(); } catch {} process.exit(0); });
process.on('uncaughtException', (err) => console.error('[erro não tratado]', err));

const PORT = Number(process.env.PORT) || 3000;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`A porta ${PORT} já está em uso. Feche o outro servidor ou use outra porta (PORT=3001).`);
  else console.error('Erro no servidor:', err);
  process.exit(1);
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`DiscordGR rodando em http://localhost:${PORT}`);
  console.log(`Token para bots: ${BOT_TOKEN}`);
});
