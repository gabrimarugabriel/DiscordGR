const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');
const { Server } = require('socket.io');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/node_modules/socket.io-client/dist', express.static(path.join(__dirname, 'node_modules/socket.io-client/dist')));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 15e6
});

const DB_FILE = path.join(__dirname, 'db.json');

const ALL_PERMISSIONS = [
  'ADMINISTRATOR', 'MANAGE_SERVER', 'MANAGE_CHANNELS', 'MANAGE_ROLES',
  'MANAGE_MESSAGES', 'SEND_MESSAGES', 'CONNECT_VOICE',
  'STREAM_SCREEN', 'KICK_MEMBERS', 'BAN_MEMBERS'
];

const SHOP_ITEMS = [
  { id: 'frame-cyan', name: 'Anel Neon Ciano', category: 'frame', price: 10000, preview: '🔵', desc: 'Brilho ciano elétrico ao redor do avatar' },
  { id: 'frame-fire', name: 'Anel Fogo Rosa Pulsante', category: 'frame', price: 35000, preview: '🔥', desc: 'Anel magenta pulsante de alta energia' },
  { id: 'frame-holo', name: 'Moldura Holográfica Legendária', category: 'frame', price: 75000, preview: '🌈', desc: 'Aura holográfica RGB em movimento' },
  { id: 'banner-cyber', name: 'Banner Cyberpunk Neon', category: 'banner', price: 25000, preview: '🌆', desc: 'Gradiente noturno magenta e ciano' },
  { id: 'banner-matrix', name: 'Banner Glitch Matrix', category: 'banner', price: 45000, preview: '🟩', desc: 'Estilo digital hacker animado' },
  { id: 'banner-dragon', name: 'Banner Animado "Eternity Dragon"', category: 'banner', price: 85000, preview: '🐉', desc: 'Aura animada lendária abaixo de 100k' },
  { id: 'color-cyber', name: 'Gradiente Ciano/Rosa', category: 'nameColor', price: 15000, preview: '🩷', desc: 'Degradê neon no seu nome no chat' },
  { id: 'color-rgb', name: 'Cor RGB Gamer', category: 'nameColor', price: 50000, preview: '✨', desc: 'Nome RGB animado em todos os canais' },
  { id: 'sound-laser', name: 'Som: Espada Laser', category: 'sound', price: 8000, preview: '⚔️', desc: 'Desbloqueia efeito Laser na Soundboard' },
  { id: 'sound-alarm', name: 'Som: Alarme Cyberpunk', category: 'sound', price: 14000, preview: '🚨', desc: 'Desbloqueia alerta futurista na call' },
  { id: 'sound-laugh', name: 'Som: Risada Cínica Synth', category: 'sound', price: 20000, preview: '😈', desc: 'Efeito synth exclusivo para zoar na call' },
  { id: 'badge-pioneer', name: 'Badge: Pioneiro DiscordGR', category: 'badge', price: 5000, preview: '🚀', desc: 'Selo de membro pioneiro' },
  { id: 'badge-veteran', name: 'Badge: Veterano das Calls', category: 'badge', price: 22000, preview: '🎧', desc: 'Para quem vive em call com o squad' },
  { id: 'badge-hunter', name: 'Badge: Caçador Lendário', category: 'badge', price: 40000, preview: '👑', desc: 'Coroa rara exibida ao lado do nome' }
];

function createDefaultRoles() {
  return [
    { id: 'role-everyone', name: '@everyone', color: '#a0a0b0', separate: false, permissions: ['SEND_MESSAGES', 'CONNECT_VOICE', 'STREAM_SCREEN'] },
    { id: 'role-mod', name: 'Moderador', color: '#00f0ff', separate: true, permissions: ['MANAGE_CHANNELS', 'MANAGE_MESSAGES', 'SEND_MESSAGES', 'CONNECT_VOICE', 'STREAM_SCREEN', 'KICK_MEMBERS'] },
    { id: 'role-admin', name: 'Administrador', color: '#ff007f', separate: true, permissions: [...ALL_PERMISSIONS] }
  ];
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored) return true;
  const [salt, key] = stored.split(':');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(hash, 'hex'));
}

function loadDB() {
  if (fs.existsSync(DB_FILE)) {
    const data = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    if (!data.sessions) data.sessions = {};
    if (!data.reports) data.reports = [];
    if (!data.groups) data.groups = [];
    (data.servers || []).forEach(s => {
      if (!s.roles) s.roles = createDefaultRoles();
      if (!s.members) s.members = {};
      if (!s.bans) s.bans = [];
      if (!s.auditLog) s.auditLog = [];
    });
    return data;
  }
  return {
    users: {},
    sessions: {},
    servers: [
      {
        id: 'srv-geral',
        name: 'DiscordGR Hub',
        owner: 'Sistema',
        roles: createDefaultRoles(),
        members: {},
        bans: [],
        auditLog: [],
        channels: [
          { id: 'ch-geral', name: 'geral', type: 'text', isPrivate: false, allowedRoles: [], slowmode: 0 },
          { id: 'ch-anuncios', name: 'anuncios', type: 'announcement', isPrivate: false, allowedRoles: [], slowmode: 0 },
          { id: 'ch-vip', name: 'sala-staff', type: 'text', isPrivate: true, allowedRoles: ['role-admin', 'role-mod'], slowmode: 0 },
          { id: 'ch-voz-1', name: 'Squad 4K', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 },
          { id: 'ch-voz-2', name: 'Ranked FPS', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 }
        ]
      }
    ],
    groups: [],
    messages: {},
    reports: []
  };
}

let db = loadDB();
function saveDB() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

const onlineUsers = new Map();
const userSockets = new Map();
const voiceRooms = new Map();
const msgCooldown = new Map();

function publicProfile(u) {
  if (!u) return null;
  return {
    username: u.username,
    displayName: u.displayName || u.username,
    avatar: u.avatar || '',
    banner: u.banner || '',
    bio: u.bio || '',
    status: u.status || 'online',
    customStatus: u.customStatus || '',
    richPresence: u.richPresence || null,
    equipped: u.equipped || { frame: null, banner: null, nameColor: null, badge: null }
  };
}

function getAllProfilesMap() {
  const map = {};
  for (const [uname, u] of Object.entries(db.users)) map[uname] = publicProfile(u);
  return map;
}

function getVisibleOnlineUsers() {
  return Array.from(userSockets.keys()).filter(u => db.users[u]?.status !== 'invisible');
}

function getUserPermissions(srv, username) {
  if (!srv || !username) return new Set();
  if (srv.owner === username) return new Set(ALL_PERMISSIONS);
  const perms = new Set();
  const everyone = srv.roles.find(r => r.id === 'role-everyone');
  if (everyone) everyone.permissions.forEach(p => perms.add(p));
  for (const rid of (srv.members[username] || [])) {
    const r = srv.roles.find(role => role.id === rid);
    if (r) r.permissions.forEach(p => perms.add(p));
  }
  return perms;
}

function hasPerm(srv, username, perm) {
  const perms = getUserPermissions(srv, username);
  return perms.has('ADMINISTRATOR') || perms.has(perm);
}

function canViewChannel(srv, ch, username) {
  if (!ch.isPrivate) return true;
  if (srv.owner === username || hasPerm(srv, username, 'ADMINISTRATOR')) return true;
  const userRoles = srv.members[username] || [];
  return (ch.allowedRoles || []).some(rid => userRoles.includes(rid));
}

function getServersForUser(username) {
  return db.servers
    .filter(srv => !(srv.bans || []).includes(username) && (srv.id === 'srv-geral' || srv.owner === username || srv.members[username]))
    .map(srv => ({
      ...srv,
      channels: srv.channels.filter(ch => canViewChannel(srv, ch, username))
    }));
}

function broadcastServersToAll() {
  for (const [sid, uname] of onlineUsers.entries()) {
    io.to(sid).emit('servers:update', getServersForUser(uname));
  }
}

function emitUserState(username) {
  const user = db.users[username];
  const sockets = userSockets.get(username);
  if (!user || !sockets) return;
  const safeUser = { ...user };
  delete safeUser.passwordHash;
  for (const sid of sockets) {
    io.to(sid).emit('user:state', { user: safeUser, onlineUsers: getVisibleOnlineUsers() });
  }
}

function addAudit(srv, actor, action) {
  if (!srv.auditLog) srv.auditLog = [];
  srv.auditLog.unshift({
    id: Date.now().toString(),
    actor,
    action,
    timestamp: new Date().toLocaleString('pt-BR')
  });
  srv.auditLog = srv.auditLog.slice(0, 60);
}

// Recompensa passiva: +250 GRs/minuto
setInterval(() => {
  let changed = false;
  for (const [username, sockets] of userSockets.entries()) {
    if (sockets.size > 0 && db.users[username]) {
      db.users[username].points = (db.users[username].points || 0) + 250;
      changed = true;
      for (const sid of sockets) {
        io.to(sid).emit('points:update', { points: db.users[username].points, added: 250 });
      }
    }
  }
  if (changed) saveDB();
}, 60000);

// Gateway Bots
const botNamespace = io.of('/bots');
botNamespace.on('connection', (botSocket) => {
  const botName = botSocket.handshake.auth?.botName || 'DiscordGRBot';
  botSocket.on('message:send', ({ channelId, content }) => {
    const msg = {
      id: Date.now().toString(),
      channelId,
      authorUsername: botName,
      authorName: botName,
      content,
      isBot: true,
      reactions: {},
      thread: [],
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    };
    if (!db.messages[channelId]) db.messages[channelId] = [];
    db.messages[channelId].push(msg);
    saveDB();
    io.to(`channel:${channelId}`).emit('message:new', { channelId, message: msg });
  });
});

io.on('connection', (socket) => {
  function completeLogin(username) {
    const user = db.users[username];
    const mainSrv = db.servers.find(s => s.id === 'srv-geral');
    if (mainSrv) {
      if (!mainSrv.bans) mainSrv.bans = [];
      // Primeiro usuário real vira Dono & Admin do servidor principal
      if (mainSrv.owner === 'Sistema') {
        mainSrv.owner = username;
        mainSrv.members[username] = ['role-everyone', 'role-admin'];
      } else if (!mainSrv.members[username] && !mainSrv.bans.includes(username)) {
        mainSrv.members[username] = ['role-everyone'];
      }
    }

    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = username;
    saveDB();

    onlineUsers.set(socket.id, username);
    if (!userSockets.has(username)) userSockets.set(username, new Set());
    userSockets.get(username).add(socket.id);

    const safeUser = { ...user };
    delete safeUser.passwordHash;

    socket.emit('auth:success', {
      token,
      user: safeUser,
      servers: getServersForUser(username),
      groups: (db.groups || []).filter(g => g.members.includes(username)),
      profiles: getAllProfilesMap(),
      shopItems: SHOP_ITEMS,
      reports: db.reports || [],
      onlineUsers: getVisibleOnlineUsers()
    });

    io.emit('profiles:update', getAllProfilesMap());
    io.emit('presence:update', { onlineUsers: getVisibleOnlineUsers() });
    broadcastServersToAll();
  }

  socket.on('auth:register', ({ email, username, displayName, password }) => {
    const cleanUser = (username || '').trim().replace(/^@/, '');
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanUser || !cleanEmail || !password || password.length < 6) {
      return socket.emit('auth:error', { message: 'Preencha todos os campos (senha mínimo 6 caracteres).' });
    }
    if (db.users[cleanUser]) return socket.emit('auth:error', { message: 'Esse @usuário já está em uso.' });
    if (Object.values(db.users).some(u => u.email === cleanEmail)) {
      return socket.emit('auth:error', { message: 'Este e-mail já está cadastrado.' });
    }

    db.users[cleanUser] = {
      username: cleanUser,
      email: cleanEmail,
      displayName: (displayName || cleanUser).trim(),
      passwordHash: hashPassword(password),
      avatar: '', banner: '', bio: 'Gamer conectado no DiscordGR!',
      status: 'online', customStatus: '', richPresence: null,
      points: 2000, inventory: [],
      equipped: { frame: null, banner: null, nameColor: null, badge: null },
      friends: [], requests: [], blocked: [], notes: {}
    };
    saveDB();
    completeLogin(cleanUser);
  });

  socket.on('auth:login', ({ identifier, password }) => {
    const key = (identifier || '').trim().replace(/^@/, '');
    let found = db.users[key] || Object.values(db.users).find(u => u.email === key.toLowerCase());
    if (!found) return socket.emit('auth:error', { message: 'Usuário ou e-mail não encontrado.' });
    if (found.passwordHash && !verifyPassword(password || '', found.passwordHash)) {
      return socket.emit('auth:error', { message: 'Senha incorreta.' });
    }
    completeLogin(found.username);
  });

  socket.on('auth:session', ({ token }) => {
    const uname = db.sessions[token];
    if (!uname || !db.users[uname]) return socket.emit('auth:session-invalid');
    completeLogin(uname);
  });

  socket.on('auth:logout', ({ token }) => {
    if (token && db.sessions[token]) { delete db.sessions[token]; saveDB(); }
  });

  // Perfil & Status
  socket.on('profile:update', ({ displayName, bio, avatar, banner, status, customStatus, richPresence, newPassword }) => {
    const me = onlineUsers.get(socket.id);
    const u = db.users[me];
    if (!u) return;
    if (displayName?.trim()) u.displayName = displayName.trim().slice(0, 32);
    if (bio !== undefined) u.bio = bio.slice(0, 190);
    if (avatar !== undefined) u.avatar = avatar;
    if (banner !== undefined) u.banner = banner;
    if (status) u.status = status;
    if (customStatus !== undefined) u.customStatus = customStatus.slice(0, 60);
    if (richPresence !== undefined) u.richPresence = richPresence;
    if (newPassword && newPassword.length >= 6) u.passwordHash = hashPassword(newPassword);
    saveDB();
    emitUserState(me);
    io.emit('profiles:update', getAllProfilesMap());
    io.emit('presence:update', { onlineUsers: getVisibleOnlineUsers() });
  });

  socket.on('user:save-note', ({ targetUsername, note }) => {
    const me = onlineUsers.get(socket.id);
    if (!db.users[me]) return;
    if (!db.users[me].notes) db.users[me].notes = {};
    db.users[me].notes[targetUsername] = (note || '').slice(0, 200);
    saveDB();
    emitUserState(me);
  });

  socket.on('user:toggle-block', ({ targetUsername }) => {
    const me = onlineUsers.get(socket.id);
    const u = db.users[me];
    if (!u || me === targetUsername) return;
    if (!u.blocked) u.blocked = [];
    if (u.blocked.includes(targetUsername)) {
      u.blocked = u.blocked.filter(b => b !== targetUsername);
    } else {
      u.blocked.push(targetUsername);
      u.friends = u.friends.filter(f => f !== targetUsername);
    }
    saveDB();
    emitUserState(me);
  });

  socket.on('report:submit', ({ targetUsername, category, reason, messageId, messageContent }) => {
    const me = onlineUsers.get(socket.id);
    if (!me) return;
    db.reports.unshift({
      id: 'rep-' + Date.now(),
      reporter: me, target: targetUsername, category, reason,
      messageId: messageId || null, messageContent: messageContent || '',
      timestamp: new Date().toLocaleString('pt-BR')
    });
    db.reports = db.reports.slice(0, 100);
    saveDB();
    io.emit('reports:update', db.reports);
    socket.emit('app:notify', { text: 'Denúncia enviada à moderação!' });
  });

  // Loja
  socket.on('shop:buy', ({ itemId }) => {
    const me = onlineUsers.get(socket.id);
    const u = db.users[me];
    const item = SHOP_ITEMS.find(i => i.id === itemId);
    if (!u || !item) return;
    if (u.inventory.includes(itemId)) return socket.emit('app:notify', { text: 'Você já possui este item!' });
    if ((u.points || 0) < item.price) return socket.emit('app:notify', { text: 'GRs insuficientes!' });
    u.points -= item.price;
    u.inventory.push(itemId);
    if (item.category !== 'sound') u.equipped[item.category] = itemId;
    saveDB();
    emitUserState(me);
    io.emit('profiles:update', getAllProfilesMap());
    socket.emit('app:notify', { text: `Comprado: ${item.name}!` });
  });

  socket.on('shop:equip', ({ itemId, category }) => {
    const me = onlineUsers.get(socket.id);
    const u = db.users[me];
    if (!u || !u.inventory.includes(itemId) || category === 'sound') return;
    u.equipped[category] = u.equipped[category] === itemId ? null : itemId;
    saveDB();
    emitUserState(me);
    io.emit('profiles:update', getAllProfilesMap());
  });

  // Amizades e Grupos
  socket.on('friends:add', ({ targetUsername }) => {
    const me = onlineUsers.get(socket.id);
    const target = db.users[targetUsername?.replace(/^@/, '')];
    if (!me || !target || me === target.username) return socket.emit('app:notify', { text: 'Usuário não encontrado.' });
    if ((target.blocked || []).includes(me)) return socket.emit('app:notify', { text: 'Não foi possível enviar o pedido.' });
    if (target.friends.includes(me)) return socket.emit('app:notify', { text: 'Vocês já são amigos!' });
    if (!target.requests.includes(me)) {
      target.requests.push(me);
      saveDB();
      emitUserState(target.username);
    }
    socket.emit('app:notify', { text: `Pedido enviado para @${target.username}!` });
  });

  socket.on('friends:accept', ({ fromUsername }) => {
    const me = onlineUsers.get(socket.id);
    if (!db.users[me] || !db.users[fromUsername]) return;
    db.users[me].requests = db.users[me].requests.filter(u => u !== fromUsername);
    if (!db.users[me].friends.includes(fromUsername)) db.users[me].friends.push(fromUsername);
    if (!db.users[fromUsername].friends.includes(me)) db.users[fromUsername].friends.push(me);
    saveDB();
    emitUserState(me);
    emitUserState(fromUsername);
  });

  socket.on('group:create', ({ name, members }) => {
    const me = onlineUsers.get(socket.id);
    if (!me || !name?.trim()) return;
    const validMembers = Array.from(new Set([me, ...(members || [])])).filter(u => db.users[u]).slice(0, 10);
    const group = { id: 'gdm-' + Date.now(), name: name.trim(), members: validMembers };
    db.groups.push(group);
    saveDB();
    for (const m of validMembers) {
      for (const sid of (userSockets.get(m) || [])) {
        io.to(sid).emit('groups:update', db.groups.filter(g => g.members.includes(m)));
      }
    }
    socket.emit('app:notify', { text: `Grupo "${group.name}" criado!` });
  });

  socket.on('dm:open', ({ channelId }) => {
    socket.join(`channel:${channelId}`);
    socket.emit('channel:history', { channelId, messages: db.messages[channelId] || [] });
  });

  // === SERVIDORES, CARGOS, EXPULSÃO, BANIMENTO E CANAIS ===
  socket.on('server:create', ({ name }) => {
    const me = onlineUsers.get(socket.id);
    if (!me || !name?.trim()) return socket.emit('app:notify', { text: 'Digite um nome válido para o servidor.' });
    const newServer = {
      id: 'srv-' + Date.now(),
      name: name.trim(),
      owner: me,
      roles: createDefaultRoles(),
      members: { [me]: ['role-everyone', 'role-admin'] },
      bans: [],
      auditLog: [{ id: Date.now().toString(), actor: me, action: 'Criou o servidor', timestamp: new Date().toLocaleString('pt-BR') }],
      channels: [
        { id: 'ch-' + Date.now() + '-t', name: 'geral', type: 'text', isPrivate: false, allowedRoles: [], slowmode: 0 },
        { id: 'ch-' + Date.now() + '-v', name: 'Call 4K', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 }
      ]
    };
    db.servers.push(newServer);
    saveDB();
    broadcastServersToAll();
    socket.emit('server:created', { serverId: newServer.id });
    socket.emit('app:notify', { text: `Servidor "${newServer.name}" criado!` });
  });

  socket.on('server:update', ({ serverId, name }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_SERVER')) return socket.emit('app:notify', { text: 'Sem permissão para editar o servidor.' });
    if (name?.trim()) srv.name = name.trim();
    addAudit(srv, me, `Renomeou o servidor para ${srv.name}`);
    saveDB();
    broadcastServersToAll();
    socket.emit('app:notify', { text: 'Servidor atualizado!' });
  });

  socket.on('server:delete', ({ serverId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || srv.id === 'srv-geral') return socket.emit('app:notify', { text: 'O servidor principal não pode ser excluído.' });
    if (srv.owner !== me) return socket.emit('app:notify', { text: 'Apenas o dono do servidor pode excluí-lo.' });
    db.servers = db.servers.filter(s => s.id !== serverId);
    saveDB();
    broadcastServersToAll();
    socket.emit('app:notify', { text: 'Servidor excluído.' });
  });

  socket.on('server:join', ({ serverId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === (serverId || '').trim());
    if (!me || !srv) return socket.emit('app:notify', { text: 'Servidor não encontrado. Confira o código!' });
    if ((srv.bans || []).includes(me)) return socket.emit('app:notify', { text: 'Você está banido deste servidor.' });
    if (!srv.members[me]) {
      srv.members[me] = ['role-everyone'];
      addAudit(srv, me, 'Entrou no servidor');
      saveDB();
      broadcastServersToAll();
    }
    socket.emit('server:created', { serverId: srv.id });
  });

  socket.on('role:create', ({ serverId, name, color, separate, permissions }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_ROLES')) return socket.emit('app:notify', { text: 'Sem permissão para criar cargos.' });
    const newRole = {
      id: 'role-' + Date.now(),
      name: (name || 'Novo Cargo').trim(),
      color: color || '#00f0ff',
      separate: !!separate,
      permissions: permissions || ['SEND_MESSAGES', 'CONNECT_VOICE']
    };
    srv.roles.push(newRole);
    addAudit(srv, me, `Criou cargo ${newRole.name}`);
    saveDB();
    broadcastServersToAll();
    socket.emit('role:selected', { roleId: newRole.id });
  });

  socket.on('role:update', ({ serverId, roleId, name, color, separate, permissions }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_ROLES')) return socket.emit('app:notify', { text: 'Sem permissão para salvar cargos.' });
    const role = srv.roles.find(r => r.id === roleId);
    if (!role) return socket.emit('app:notify', { text: 'Cargo não encontrado.' });
    if (role.id !== 'role-everyone' && name?.trim()) role.name = name.trim();
    if (color) role.color = color;
    if (separate !== undefined) role.separate = !!separate;
    if (Array.isArray(permissions)) {
      role.permissions = role.id === 'role-admin' ? Array.from(new Set([...permissions, 'ADMINISTRATOR'])) : permissions;
    }
    addAudit(srv, me, `Atualizou cargo ${role.name}`);
    saveDB();
    broadcastServersToAll();
    socket.emit('app:notify', { text: `Cargo "${role.name}" salvo!` });
  });

  socket.on('role:delete', ({ serverId, roleId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_ROLES')) return socket.emit('app:notify', { text: 'Sem permissão para excluir cargos.' });
    if (roleId === 'role-everyone' || roleId === 'role-admin') {
      return socket.emit('app:notify', { text: 'Os cargos padrões (@everyone e Administrador) não podem ser excluídos.' });
    }
    srv.roles = srv.roles.filter(r => r.id !== roleId);
    for (const u of Object.keys(srv.members)) srv.members[u] = srv.members[u].filter(r => r !== roleId);
    addAudit(srv, me, 'Excluiu um cargo');
    saveDB();
    broadcastServersToAll();
  });

  socket.on('member:toggle-role', ({ serverId, targetUsername, roleId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_ROLES')) return socket.emit('app:notify', { text: 'Sem permissão para gerenciar cargos de membros.' });
    if (roleId === 'role-everyone') return;
    if (!srv.members[targetUsername]) srv.members[targetUsername] = ['role-everyone'];
    const list = srv.members[targetUsername];
    srv.members[targetUsername] = list.includes(roleId) ? list.filter(r => r !== roleId) : [...list, roleId];
    addAudit(srv, me, `Alterou cargos de @${targetUsername}`);
    saveDB();
    broadcastServersToAll();
  });

  socket.on('member:kick', ({ serverId, targetUsername }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'KICK_MEMBERS')) return socket.emit('app:notify', { text: 'Sem permissão para expulsar membros.' });
    if (targetUsername === srv.owner || targetUsername === me) return socket.emit('app:notify', { text: 'Não é possível expulsar este usuário.' });
    delete srv.members[targetUsername];
    addAudit(srv, me, `Expulsou @${targetUsername}`);
    saveDB();
    broadcastServersToAll();
    for (const sid of (userSockets.get(targetUsername) || [])) {
      io.to(sid).emit('app:notify', { text: `Você foi expulso de ${srv.name}.` });
    }
    socket.emit('app:notify', { text: `@${targetUsername} expulso do servidor.` });
  });

  socket.on('member:ban', ({ serverId, targetUsername }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'BAN_MEMBERS')) return socket.emit('app:notify', { text: 'Sem permissão para banir membros.' });
    if (targetUsername === srv.owner || targetUsername === me) return socket.emit('app:notify', { text: 'Não é possível banir este usuário.' });
    if (!srv.bans) srv.bans = [];
    if (!srv.bans.includes(targetUsername)) srv.bans.push(targetUsername);
    delete srv.members[targetUsername];
    addAudit(srv, me, `Baniu @${targetUsername}`);
    saveDB();
    broadcastServersToAll();
    for (const sid of (userSockets.get(targetUsername) || [])) {
      io.to(sid).emit('app:notify', { text: `Você foi banido de ${srv.name}.` });
    }
    socket.emit('app:notify', { text: `@${targetUsername} banido permanentemente.` });
  });

  socket.on('member:unban', ({ serverId, targetUsername }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'BAN_MEMBERS')) return;
    srv.bans = (srv.bans || []).filter(u => u !== targetUsername);
    addAudit(srv, me, `Desbaniu @${targetUsername}`);
    saveDB();
    broadcastServersToAll();
  });

  socket.on('channel:create', ({ serverId, name, type, isPrivate, allowedRoles, slowmode }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv) return socket.emit('app:notify', { text: 'Entre em um servidor primeiro para criar canais.' });
    if (!hasPerm(srv, me, 'MANAGE_CHANNELS')) return socket.emit('app:notify', { text: 'Sem permissão para criar canais.' });
    if (!name?.trim()) return socket.emit('app:notify', { text: 'Digite o nome do canal.' });
    srv.channels.push({
      id: 'ch-' + Date.now(),
      name: name.trim(),
      type: type || 'text',
      isPrivate: !!isPrivate,
      allowedRoles: isPrivate ? (allowedRoles || []) : [],
      slowmode: Number(slowmode) || 0
    });
    addAudit(srv, me, `Criou canal ${name}`);
    saveDB();
    broadcastServersToAll();
  });

  socket.on('channel:update', ({ serverId, channelId, name, isPrivate, allowedRoles, slowmode }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_CHANNELS')) return socket.emit('app:notify', { text: 'Sem permissão para editar canais.' });
    const ch = srv.channels.find(c => c.id === channelId);
    if (!ch) return;
    if (name?.trim()) ch.name = name.trim();
    ch.isPrivate = !!isPrivate;
    ch.allowedRoles = isPrivate ? (allowedRoles || []) : [];
    ch.slowmode = Number(slowmode) || 0;
    addAudit(srv, me, `Editou canal ${ch.name}`);
    saveDB();
    broadcastServersToAll();
  });

  socket.on('channel:delete', ({ serverId, channelId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!srv || !hasPerm(srv, me, 'MANAGE_CHANNELS')) return socket.emit('app:notify', { text: 'Sem permissão para excluir canais.' });
    srv.channels = srv.channels.filter(c => c.id !== channelId);
    addAudit(srv, me, 'Excluiu um canal');
    saveDB();
    broadcastServersToAll();
  });

  socket.on('channel:join', ({ serverId, channelId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (srv) {
      const ch = srv.channels.find(c => c.id === channelId);
      if (!ch || !canViewChannel(srv, ch, me)) return;
    }
    for (const room of socket.rooms) if (room.startsWith('channel:')) socket.leave(room);
    socket.join(`channel:${channelId}`);
    socket.emit('channel:history', { channelId, messages: db.messages[channelId] || [] });
  });

  // === MENSAGENS ===
  socket.on('typing:start', ({ channelId }) => {
    const me = onlineUsers.get(socket.id);
    if (me) socket.to(`channel:${channelId}`).emit('typing:update', { channelId, username: me, typing: true });
  });

  socket.on('typing:stop', ({ channelId }) => {
    const me = onlineUsers.get(socket.id);
    if (me) socket.to(`channel:${channelId}`).emit('typing:update', { channelId, username: me, typing: false });
  });

  socket.on('message:send', ({ serverId, channelId, content, replyTo, attachments, poll, audioDataUrl, forwardedFrom }) => {
    const me = onlineUsers.get(socket.id);
    if (!me) return;
    if (!content?.trim() && !(attachments?.length) && !poll && !audioDataUrl) return;

    const srv = serverId && serverId !== 'home' ? db.servers.find(s => s.id === serverId) : null;
    if (srv) {
      const ch = srv.channels.find(c => c.id === channelId);
      if (!ch || !canViewChannel(srv, ch, me) || !hasPerm(srv, me, 'SEND_MESSAGES')) {
        return socket.emit('app:notify', { text: 'Sem permissão para enviar mensagens aqui.' });
      }
      if (ch.type === 'announcement' && !hasPerm(srv, me, 'MANAGE_CHANNELS')) {
        return socket.emit('app:notify', { text: 'Apenas administradores podem postar em canais de anúncios.' });
      }
      if (ch.slowmode > 0 && !hasPerm(srv, me, 'MANAGE_MESSAGES')) {
        const last = msgCooldown.get(`${me}:${channelId}`) || 0;
        if (Date.now() - last < ch.slowmode * 1000) {
          return socket.emit('app:notify', { text: `Modo lento ativo: aguarde ${ch.slowmode}s.` });
        }
        msgCooldown.set(`${me}:${channelId}`, Date.now());
      }
    }

    const grKey = `gr:${me}`;
    if (Date.now() - (msgCooldown.get(grKey) || 0) > 5000) {
      msgCooldown.set(grKey, Date.now());
      db.users[me].points = (db.users[me].points || 0) + 10;
      socket.emit('points:update', { points: db.users[me].points, added: 10 });
    }

    const msg = {
      id: Date.now().toString() + Math.floor(Math.random() * 100),
      channelId,
      authorUsername: me,
      authorName: db.users[me]?.displayName || me,
      content: (content || '').trim(),
      replyTo: replyTo || null,
      forwardedFrom: forwardedFrom || null,
      attachments: attachments || [],
      poll: poll || null,
      audioDataUrl: audioDataUrl || null,
      reactions: {},
      pinned: false,
      edited: false,
      thread: [],
      isBot: false,
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    };

    if (!db.messages[channelId]) db.messages[channelId] = [];
    db.messages[channelId].push(msg);
    saveDB();

    io.to(`channel:${channelId}`).emit('message:new', { channelId, message: msg });
    botNamespace.emit('messageCreate', { channelId, author: me, content: msg.content });
  });

  socket.on('message:edit', ({ channelId, messageId, content }) => {
    const me = onlineUsers.get(socket.id);
    const msg = (db.messages[channelId] || []).find(m => m.id === messageId);
    if (!msg || msg.authorUsername !== me || !content.trim()) return;
    msg.content = content.trim();
    msg.edited = true;
    saveDB();
    io.to(`channel:${channelId}`).emit('message:updated', { channelId, message: msg });
  });

  socket.on('message:delete', ({ serverId, channelId, messageId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    const list = db.messages[channelId] || [];
    const msg = list.find(m => m.id === messageId);
    if (!msg) return;
    const isAuthor = msg.authorUsername === me;
    const isMod = srv && hasPerm(srv, me, 'MANAGE_MESSAGES');
    if (!isAuthor && !isMod) {
      return socket.emit('app:notify', { text: 'Você precisa da permissão "Gerenciar Mensagens" para apagar mensagens de outros usuários.' });
    }
    db.messages[channelId] = list.filter(m => m.id !== messageId);
    if (srv) addAudit(srv, me, `Apagou mensagem de @${msg.authorUsername}`);
    saveDB();
    io.to(`channel:${channelId}`).emit('message:deleted', { channelId, messageId });
  });

  socket.on('message:react', ({ channelId, messageId, emoji }) => {
    const me = onlineUsers.get(socket.id);
    const msg = (db.messages[channelId] || []).find(m => m.id === messageId);
    if (!me || !msg) return;
    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[emoji]) msg.reactions[emoji] = [];
    const idx = msg.reactions[emoji].indexOf(me);
    if (idx >= 0) msg.reactions[emoji].splice(idx, 1);
    else msg.reactions[emoji].push(me);
    if (msg.reactions[emoji].length === 0) delete msg.reactions[emoji];
    saveDB();
    io.to(`channel:${channelId}`).emit('message:updated', { channelId, message: msg });
  });

  socket.on('message:pin', ({ serverId, channelId, messageId }) => {
    const me = onlineUsers.get(socket.id);
    const msg = (db.messages[channelId] || []).find(m => m.id === messageId);
    if (!me || !msg) return;
    msg.pinned = !msg.pinned;
    saveDB();
    io.to(`channel:${channelId}`).emit('message:updated', { channelId, message: msg });
    if (msg.pinned) {
      const sysMsg = {
        id: Date.now().toString(),
        channelId,
        authorUsername: 'Sistema',
        authorName: 'Sistema',
        content: `📌 **${db.users[me]?.displayName || me}** fixou uma mensagem neste canal.`,
        isSystem: true,
        reactions: {},
        thread: [],
        timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      };
      db.messages[channelId].push(sysMsg);
      saveDB();
      io.to(`channel:${channelId}`).emit('message:new', { channelId, message: sysMsg });
    }
  });

  socket.on('thread:send', ({ channelId, messageId, content }) => {
    const me = onlineUsers.get(socket.id);
    const msg = (db.messages[channelId] || []).find(m => m.id === messageId);
    if (!me || !msg || !content.trim()) return;
    if (!msg.thread) msg.thread = [];
    msg.thread.push({
      id: Date.now().toString(),
      authorUsername: me,
      content: content.trim(),
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    });
    saveDB();
    io.to(`channel:${channelId}`).emit('message:updated', { channelId, message: msg });
  });

  socket.on('poll:vote', ({ channelId, messageId, optionId }) => {
    const me = onlineUsers.get(socket.id);
    const msg = (db.messages[channelId] || []).find(m => m.id === messageId);
    if (!me || !msg || !msg.poll) return;
    msg.poll.options.forEach(opt => {
      opt.votes = opt.votes.filter(u => u !== me);
      if (opt.id === optionId) opt.votes.push(me);
    });
    saveDB();
    io.to(`channel:${channelId}`).emit('message:updated', { channelId, message: msg });
  });

  // Voz & WebRTC
  function leaveCurrentVoice() {
    for (const [channelId, peers] of voiceRooms.entries()) {
      if (peers.has(socket.id)) {
        peers.delete(socket.id);
        socket.to(`voice:${channelId}`).emit('voice:user-left', { socketId: socket.id });
        socket.leave(`voice:${channelId}`);
        io.emit('voice:room-state', { channelId, users: Array.from(peers.values()) });
      }
    }
  }

  socket.on('voice:join', ({ serverId, channelId }) => {
    const me = onlineUsers.get(socket.id);
    const srv = db.servers.find(s => s.id === serverId);
    if (!me) return;
    if (srv) {
      const ch = srv.channels.find(c => c.id === channelId);
      if (!ch || !canViewChannel(srv, ch, me) || !hasPerm(srv, me, 'CONNECT_VOICE')) {
        return socket.emit('app:notify', { text: 'Sem permissão para entrar nesta call.' });
      }
    }
    leaveCurrentVoice();
    if (!voiceRooms.has(channelId)) voiceRooms.set(channelId, new Map());
    const peers = voiceRooms.get(channelId);
    const existingPeers = Array.from(peers.values());
    peers.set(socket.id, { socketId: socket.id, username: me });
    socket.join(`voice:${channelId}`);
    socket.emit('voice:peers', { channelId, peers: existingPeers });
    socket.to(`voice:${channelId}`).emit('voice:user-joined', { socketId: socket.id, username: me });
    io.emit('voice:room-state', { channelId, users: Array.from(peers.values()) });
  });

  socket.on('voice:leave', () => leaveCurrentVoice());
  socket.on('voice:soundboard', ({ channelId, soundId }) => io.to(`voice:${channelId}`).emit('voice:play-sound', { soundId }));
  socket.on('voice:stop-screen', ({ channelId }) => socket.to(`voice:${channelId}`).emit('voice:peer-stopped-screen', { socketId: socket.id }));
  socket.on('webrtc:offer', ({ to, offer }) => io.to(to).emit('webrtc:offer', { from: socket.id, username: onlineUsers.get(socket.id), offer }));
  socket.on('webrtc:answer', ({ to, answer }) => io.to(to).emit('webrtc:answer', { from: socket.id, answer }));
  socket.on('webrtc:ice-candidate', ({ to, candidate }) => io.to(to).emit('webrtc:ice-candidate', { from: socket.id, candidate }));

  socket.on('disconnect', () => {
    leaveCurrentVoice();
    const me = onlineUsers.get(socket.id);
    onlineUsers.delete(socket.id);
    if (me && userSockets.has(me)) {
      userSockets.get(me).delete(socket.id);
      if (userSockets.get(me).size === 0) userSockets.delete(me);
    }
    io.emit('presence:update', { onlineUsers: getVisibleOnlineUsers() });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => console.log(`DiscordGR rodando na porta ${PORT}`));
