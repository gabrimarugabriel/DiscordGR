const DEFAULT_SERVER_URL = location.protocol.startsWith('http') ? location.origin : 'https://discordgr.onrender.com';

let socket;
let myUser = null;
let servers = [];
let groups = [];
let profiles = {};
let shopItems = [];
let reports = [];
let onlineUsers = [];
let activeServerId = 'home';
let activeChannelId = null;
let currentMessages = [];
let selectedRoleId = null;
let editingChannelId = null;
let pendingAvatar = undefined;
let pendingBanner = undefined;
let replyTarget = null;
let pendingAttachments = [];
let activeThreadMsgId = null;
let unreadMarkMsgId = null;
let confirmCallback = null;
let recentEmojis = JSON.parse(localStorage.getItem('dgr_recent_emojis') || '["🔥","😂","💜"]');

// Voz & WebRTC
let currentVoiceChannelId = null;
let localAudioStream = null;
let localScreenStream = null;
let isMuted = false;
let isDeafened = false;
let noiseSupp = true;
let pttEnabled = false;
let pttKey = 'KeyV', muteKey = 'KeyM', deafenKey = 'KeyN';
let selectedMicId = localStorage.getItem('dgr_mic') || '';
let selectedSpeakerId = localStorage.getItem('dgr_speaker') || '';
let mediaRecorder = null;
let audioChunks = [];
const peers = new Map();
const voiceStates = new Map();
const typingUsers = new Set();

const PERM_LABELS = {
  ADMINISTRATOR: 'Administrador (Acesso Total)',
  MANAGE_SERVER: 'Gerenciar Servidor (Renomear)',
  MANAGE_CHANNELS: 'Criar / Editar / Excluir Canais',
  MANAGE_ROLES: 'Criar / Editar / Atribuir Cargos',
  MANAGE_MESSAGES: 'Excluir Mensagens de Qualquer Pessoa',
  SEND_MESSAGES: 'Enviar Mensagens no Chat',
  CONNECT_VOICE: 'Conectar em Calls de Voz',
  STREAM_SCREEN: 'Transmitir Tela 4K',
  KICK_MEMBERS: 'Expulsar Membros',
  BAN_MEMBERS: 'Banir Membros'
};
const ALL_EMOJIS = ['🔥','😂','💜','⚡','🎮','👑','💎','😎','🚀','💀','✅','❤️','👀','🎧','🎉','🤬','🤝','💯'];
const rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

function showToast(text, isError = false) {
  const box = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast-item ${isError ? 'error' : ''}`;
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function openConfirmModal(title, message, onYes) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  confirmCallback = onYes;
  document.getElementById('confirm-modal').classList.remove('hidden');
}
document.getElementById('btn-confirm-no').onclick = () => document.getElementById('confirm-modal').classList.add('hidden');
document.getElementById('btn-confirm-yes').onclick = () => {
  document.getElementById('confirm-modal').classList.add('hidden');
  if (confirmCallback) confirmCallback();
};

function canI(perm) {
  if (!myUser || activeServerId === 'home') return false;
  const srv = servers.find(s => s.id === activeServerId);
  if (!srv) return false;
  if (srv.owner === myUser.username) return true;
  const myRoles = srv.members?.[myUser.username] || [];
  const roleObjs = srv.roles.filter(r => r.id === 'role-everyone' || myRoles.includes(r.id));
  return roleObjs.some(r => r.permissions.includes('ADMINISTRATOR') || r.permissions.includes(perm));
}

// === AUTENTICAÇÃO ===
const savedUrl = localStorage.getItem('dgr_url') || DEFAULT_SERVER_URL;
document.getElementById('login-server-url').value = savedUrl;
document.getElementById('reg-server-url').value = savedUrl;

document.querySelectorAll('[data-auth]').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('[data-auth]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('auth-login-form').classList.toggle('hidden', btn.dataset.auth !== 'login');
    document.getElementById('auth-register-form').classList.toggle('hidden', btn.dataset.auth !== 'register');
  };
});

document.getElementById('reg-password').oninput = (e) => {
  const v = e.target.value;
  let score = 'Fraca';
  if (v.length >= 6 && /[A-Z]/.test(v) && /[0-9]/.test(v)) score = 'Forte ⚡';
  else if (v.length >= 6) score = 'Média';
  document.getElementById('pw-strength').textContent = `Força da senha: ${score}`;
};

function connectSocket(url, onReady) {
  if (socket) socket.disconnect();
  localStorage.setItem('dgr_url', url);
  socket = io(url);
  socket.on('connect', onReady);
  socket.on('connect_error', err => showToast('Erro ao conectar: ' + err.message, true));
  setupSocketEvents();
}

document.getElementById('btn-do-login').onclick = () => {
  const identifier = document.getElementById('login-identifier').value.trim();
  const password = document.getElementById('login-password').value;
  const url = document.getElementById('login-server-url').value.trim();
  connectSocket(url, () => socket.emit('auth:login', { identifier, password }));
};

document.getElementById('btn-do-register').onclick = () => {
  const email = document.getElementById('reg-email').value.trim();
  const username = document.getElementById('reg-username').value.trim();
  const displayName = document.getElementById('reg-display').value.trim();
  const password = document.getElementById('reg-password').value;
  const url = document.getElementById('reg-server-url').value.trim();
  connectSocket(url, () => socket.emit('auth:register', { email, username, displayName, password }));
};

document.getElementById('btn-logout').onclick = () => {
  socket?.emit('auth:logout', { token: localStorage.getItem('dgr_token') });
  localStorage.removeItem('dgr_token');
  location.reload();
};

const savedToken = localStorage.getItem('dgr_token');
if (savedToken) connectSocket(savedUrl, () => socket.emit('auth:session', { token: savedToken }));

function setupSocketEvents() {
  socket.on('auth:error', ({ message }) => showToast(message, true));
  socket.on('auth:session-invalid', () => localStorage.removeItem('dgr_token'));

  socket.on('auth:success', (data) => {
    localStorage.setItem('dgr_token', data.token);
    myUser = data.user;
    servers = data.servers;
    groups = data.groups || [];
    profiles = data.profiles;
    shopItems = data.shopItems;
    reports = data.reports || [];
    onlineUsers = data.onlineUsers;

    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');

    renderMyFooter();
    renderServers();
    if (servers.length > 0) selectServer(servers[0].id);
  });

  socket.on('user:state', ({ user, onlineUsers: online }) => {
    myUser = user;
    onlineUsers = online;
    renderMyFooter();
    renderShop();
    renderMessages();
    if (activeServerId === 'home') renderFriendsTab();
  });

  socket.on('points:update', ({ points, added }) => {
    if (!myUser) return;
    myUser.points = points;
    renderMyFooter();
    const toast = document.getElementById('points-toast');
    toast.textContent = `+${added} GRs!`;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 3000);
  });

  socket.on('profiles:update', (p) => { profiles = p; renderMyFooter(); renderMembers(); renderMessages(); });
  socket.on('presence:update', ({ onlineUsers: o }) => { onlineUsers = o; renderMembers(); if (activeServerId === 'home') renderFriendsTab(); });
  socket.on('groups:update', (g) => { groups = g; if (activeServerId === 'home') renderFriendsTab(); });
  socket.on('reports:update', (r) => {
    reports = r;
    if (!document.getElementById('server-settings-modal').classList.contains('hidden')) renderServerSettings();
  });

  socket.on('server:created', ({ serverId }) => selectServer(serverId));
  socket.on('role:selected', ({ roleId }) => {
    selectedRoleId = roleId;
    if (!document.getElementById('server-settings-modal').classList.contains('hidden')) renderServerSettings();
  });

  socket.on('servers:update', (updated) => {
    servers = updated;
    renderServers();
    if (activeServerId !== 'home') {
      if (servers.find(s => s.id === activeServerId)) {
        renderChannels();
        renderMembers();
        if (!document.getElementById('server-settings-modal').classList.contains('hidden')) {
          renderServerSettings();
        }
      } else document.getElementById('btn-home').click();
    }
  });

  socket.on('channel:history', ({ channelId, messages }) => {
    if (channelId !== activeChannelId) return;
    currentMessages = messages;
    renderMessages(true);
  });

  socket.on('message:new', ({ channelId, message }) => {
    if (channelId !== activeChannelId) return;
    currentMessages.push(message);
    renderMessages(true);
    if (message.authorUsername !== myUser?.username && message.content?.includes(`@${myUser?.username}`)) {
      if (myUser?.status !== 'dnd') window.audioEngine.playTone('notify');
    }
  });

  socket.on('message:updated', ({ channelId, message }) => {
    if (channelId !== activeChannelId) return;
    const idx = currentMessages.findIndex(m => m.id === message.id);
    if (idx >= 0) currentMessages[idx] = message;
    renderMessages(false);
    if (activeThreadMsgId === message.id) renderThreadDrawer();
  });

  socket.on('message:deleted', ({ channelId, messageId }) => {
    if (channelId !== activeChannelId) return;
    currentMessages = currentMessages.filter(m => m.id !== messageId);
    renderMessages(false);
  });

  socket.on('typing:update', ({ channelId, username, typing }) => {
    if (channelId !== activeChannelId || username === myUser?.username) return;
    if (typing) typingUsers.add(profiles[username]?.displayName || username);
    else typingUsers.delete(profiles[username]?.displayName || username);
    const el = document.getElementById('typing-indicator');
    el.classList.toggle('hidden', typingUsers.size === 0);
    if (typingUsers.size > 0) el.textContent = `${Array.from(typingUsers).join(', ')} está digitando...`;
  });

  socket.on('app:notify', ({ text }) => showToast(text));

  // Voz & WebRTC
  socket.on('voice:room-state', ({ channelId, users }) => { voiceStates.set(channelId, users); renderChannels(); drawSpatialRadar(); });
  socket.on('voice:peers', async ({ peers: list }) => { for (const p of list) await createPeerConnection(p.socketId, p.username, true); });
  socket.on('voice:user-left', ({ socketId }) => closePeer(socketId));
  socket.on('voice:play-sound', ({ soundId }) => window.audioEngine.playTone(soundId));
  socket.on('voice:peer-stopped-screen', ({ socketId }) => { document.getElementById(`video-card-${socketId}`)?.remove(); checkStageVisibility(); });
  socket.on('webrtc:offer', async ({ from, username, offer }) => {
    let p = peers.get(from) || await createPeerConnection(from, username || 'Usuário', false);
    await p.pc.setRemoteDescription(new RTCSessionDescription(offer));
    const ans = await p.pc.createAnswer();
    await p.pc.setLocalDescription(ans);
    socket.emit('webrtc:answer', { to: from, answer: ans });
  });
  socket.on('webrtc:answer', async ({ from, answer }) => {
    const p = peers.get(from);
    if (p) await p.pc.setRemoteDescription(new RTCSessionDescription(answer));
  });
  socket.on('webrtc:ice-candidate', async ({ from, candidate }) => {
    const p = peers.get(from);
    if (p && candidate) await p.pc.addIceCandidate(new RTCIceCandidate(candidate));
  });
}

// === HELPERS VISUAIS ===
function applyAvatarElement(el, prof, usernameFallback = '') {
  if (!el) return;
  const p = prof || { displayName: usernameFallback || '?', equipped: {} };
  el.className = el.className.replace(/frame-\w+/g, '').trim();
  if (p.equipped?.frame) el.classList.add(p.equipped.frame);
  const dot = el.querySelector('.status-dot');
  if (p.avatar) {
    el.style.backgroundImage = `url(${p.avatar})`;
    el.textContent = '';
    if (dot) el.appendChild(dot);
  } else {
    el.style.backgroundImage = 'none';
    el.textContent = (p.displayName || p.username || '?')[0].toUpperCase();
    if (dot) el.appendChild(dot);
  }
}

function getBadgeIcon(badgeId) { return shopItems.find(i => i.id === badgeId)?.preview || ''; }

function getMemberTopRole(srv, username) {
  if (!srv) return null;
  const ids = srv.members?.[username] || [];
  const custom = srv.roles.filter(r => ids.includes(r.id) && r.id !== 'role-everyone');
  return custom[custom.length - 1] || null;
}

function renderMyFooter() {
  if (!myUser) return;
  const prof = profiles[myUser.username] || myUser;
  const nameEl = document.getElementById('my-display-name');
  nameEl.textContent = `${prof.displayName || myUser.username} ${getBadgeIcon(prof.equipped?.badge)}`;
  nameEl.className = `footer-name ${prof.equipped?.nameColor || ''}`;
  document.getElementById('my-points-badge').textContent = `💎 ${(myUser.points || 0).toLocaleString('pt-BR')} GRs`;
  document.getElementById('my-status-dot').className = `status-dot ${prof.status || 'online'}`;
  applyAvatarElement(document.getElementById('my-avatar-wrap'), prof, myUser.username);
}

// === SERVIDORES, CANAIS & MEMBROS ===
function renderServers() {
  const box = document.getElementById('servers-list');
  box.innerHTML = '';
  servers.forEach(s => {
    const b = document.createElement('button');
    b.className = `server-icon ${activeServerId === s.id ? 'active' : ''}`;
    b.textContent = s.name.slice(0, 2).toUpperCase();
    b.title = s.name;
    b.onclick = () => selectServer(s.id);
    box.appendChild(b);
  });
}

document.getElementById('btn-home').onclick = () => {
  activeServerId = 'home';
  activeChannelId = null;
  document.getElementById('current-server-name').textContent = 'Amigos & DMs';
  document.getElementById('current-channel-title').textContent = '👥 Central Social';
  ['btn-server-settings','btn-copy-invite','btn-pinned-list','members-bar','private-badge','thread-drawer'].forEach(id => document.getElementById(id).classList.add('hidden'));
  document.getElementById('friends-panel').classList.remove('hidden');
  document.getElementById('chat-panel').classList.add('hidden');
  document.getElementById('channels-container').innerHTML = '<div class="small-muted" style="padding:10px;">Selecione um amigo ou grupo para conversar.</div>';
  renderServers();
  renderFriendsTab();
};

function selectServer(serverId) {
  activeServerId = serverId;
  document.getElementById('friends-panel').classList.add('hidden');
  document.getElementById('chat-panel').classList.remove('hidden');
  ['btn-server-settings','btn-copy-invite','btn-pinned-list','members-bar'].forEach(id => document.getElementById(id).classList.remove('hidden'));
  renderServers();
  renderChannels();
  renderMembers();
  const srv = servers.find(s => s.id === serverId);
  const first = srv?.channels.find(c => c.type !== 'voice');
  if (first) selectTextChannel(first);
}

// Criar & Entrar em Servidor (Modais próprios, 100% compatível com Electron!)
document.getElementById('btn-add-server').onclick = () => {
  document.getElementById('new-srv-name').value = '';
  document.getElementById('create-server-modal').classList.remove('hidden');
  document.getElementById('new-srv-name').focus();
};
document.getElementById('btn-confirm-create-server').onclick = () => {
  const n = document.getElementById('new-srv-name').value.trim();
  if (!n) return showToast('Digite um nome para o servidor.', true);
  socket.emit('server:create', { name: n });
  document.getElementById('create-server-modal').classList.add('hidden');
};

document.getElementById('btn-join-server').onclick = () => {
  document.getElementById('join-srv-id').value = '';
  document.getElementById('join-server-modal').classList.remove('hidden');
  document.getElementById('join-srv-id').focus();
};
document.getElementById('btn-confirm-join-server').onclick = () => {
  const id = document.getElementById('join-srv-id').value.trim();
  if (!id) return showToast('Cole o código do servidor.', true);
  socket.emit('server:join', { serverId: id });
  document.getElementById('join-server-modal').classList.add('hidden');
};

document.getElementById('btn-copy-invite').onclick = () => {
  navigator.clipboard.writeText(activeServerId);
  showToast(`Código copiado: ${activeServerId}`);
};

function renderChannels() {
  const srv = servers.find(s => s.id === activeServerId);
  if (!srv) return;
  document.getElementById('current-server-name').textContent = srv.name;
  const box = document.getElementById('channels-container');
  box.innerHTML = '';

  const canManageCh = canI('MANAGE_CHANNELS');
  const textGroup = srv.channels.filter(c => c.type !== 'voice');
  const voiceGroup = srv.channels.filter(c => c.type === 'voice');

  [['Canais de Texto', textGroup, 'text'], ['Canais de Voz', voiceGroup, 'voice']].forEach(([title, list, t]) => {
    const hdr = document.createElement('div');
    hdr.className = 'cat-header';
    hdr.innerHTML = `<span>${title}</span>`;
    if (canManageCh) {
      const plus = document.createElement('button');
      plus.textContent = '+';
      plus.title = `Criar canal de ${t === 'text' ? 'texto' : 'voz'}`;
      plus.onclick = () => openCreateChannelModal(t);
      hdr.appendChild(plus);
    }
    box.appendChild(hdr);

    list.forEach(ch => {
      const item = document.createElement('div');
      item.className = `channel-item ${activeChannelId === ch.id ? 'active' : ''}`;
      const ico = ch.isPrivate ? '🔒' : (ch.type === 'announcement' ? '📢' : (ch.type === 'voice' ? '🔊' : '#'));
      item.innerHTML = `<span>${ico} ${escapeHtml(ch.name)}</span>`;

      if (canManageCh) {
        const actions = document.createElement('div');
        actions.className = 'ch-actions';
        const editBtn = document.createElement('button');
        editBtn.className = 'ch-mini-btn';
        editBtn.textContent = '⚙️';
        editBtn.onclick = (e) => { e.stopPropagation(); openEditChannelModal(ch); };
        const delBtn = document.createElement('button');
        delBtn.className = 'ch-mini-btn';
        delBtn.textContent = '🗑️';
        delBtn.onclick = (e) => {
          e.stopPropagation();
          openConfirmModal('Excluir Canal', `Tem certeza que deseja excluir o canal "${ch.name}"?`, () => {
            socket.emit('channel:delete', { serverId: srv.id, channelId: ch.id });
          });
        };
        actions.append(editBtn, delBtn);
        item.appendChild(actions);
      }

      item.onclick = () => ch.type === 'voice' ? joinVoiceChannel(ch) : selectTextChannel(ch);
      box.appendChild(item);

      if (ch.type === 'voice') {
        const users = voiceStates.get(ch.id) || [];
        if (users.length) {
          const vm = document.createElement('div');
          vm.className = 'voice-members';
          users.forEach(u => {
            const chip = document.createElement('div');
            chip.className = 'voice-member-chip';
            chip.dataset.voiceUser = u.username;
            chip.innerHTML = `<span class="vm-dot">●</span> <span>${profiles[u.username]?.displayName || u.username}</span>`;
            chip.oncontextmenu = (e) => { e.preventDefault(); openUserContextMenu(e.pageX, e.pageY, u.username, true); };
            chip.onclick = () => openViewProfile(u.username);
            vm.appendChild(chip);
          });
          box.appendChild(vm);
        }
      }
    });
  });
}

function selectTextChannel(ch) {
  activeChannelId = ch.id;
  document.getElementById('friends-panel').classList.add('hidden');
  document.getElementById('chat-panel').classList.remove('hidden');
  document.getElementById('current-channel-title').textContent = `${ch.type === 'announcement' ? '📢' : '#'} ${ch.name}`;
  document.getElementById('private-badge').classList.toggle('hidden', !ch.isPrivate);
  document.getElementById('thread-drawer').classList.add('hidden');
  socket.emit('channel:join', { serverId: activeServerId, channelId: ch.id });
  renderChannels();
}

function renderMembers() {
  const srv = servers.find(s => s.id === activeServerId);
  if (!srv) return;
  const list = document.getElementById('members-list');
  list.innerHTML = '';

  const groupsMap = new Map();
  Object.keys(srv.members || {}).forEach(uname => {
    const isOnline = onlineUsers.includes(uname);
    const topRole = getMemberTopRole(srv, uname);
    const grpName = !isOnline ? 'Offline' : (topRole?.separate ? topRole.name : 'Online');
    if (!groupsMap.has(grpName)) groupsMap.set(grpName, []);
    groupsMap.get(grpName).push({ uname, isOnline, topRole });
  });

  groupsMap.forEach((arr, grpTitle) => {
    const h = document.createElement('div');
    h.className = 'members-group-title';
    h.textContent = `${grpTitle} — ${arr.length}`;
    list.appendChild(h);

    arr.forEach(({ uname, isOnline, topRole }) => {
      const prof = profiles[uname] || { username: uname, displayName: uname, equipped: {} };
      const row = document.createElement('div');
      row.className = 'member-item';
      row.style.opacity = isOnline ? '1' : '0.45';
      row.onclick = () => openViewProfile(uname);
      row.oncontextmenu = (e) => { e.preventDefault(); openUserContextMenu(e.pageX, e.pageY, uname, false); };

      const av = document.createElement('div');
      av.className = 'avatar-circle small';
      av.dataset.avatarUser = uname;
      const dot = document.createElement('span');
      dot.className = `status-dot ${isOnline ? (prof.status || 'online') : 'invisible'}`;
      av.appendChild(dot);
      applyAvatarElement(av, prof, uname);

      const info = document.createElement('div');
      info.style.minWidth = '0';
      const nameColorClass = prof.equipped?.nameColor || '';
      const roleColor = topRole ? `color:${topRole.color}` : '';
      const rpHtml = prof.richPresence ? `<div class="rich-sub">🎮 Jogando ${prof.richPresence.game}</div>` : (prof.customStatus ? `<div class="rich-sub">${prof.customStatus}</div>` : '');
      info.innerHTML = `<div class="${nameColorClass}" style="font-size:13px;font-weight:600;${roleColor}">${prof.displayName} ${getBadgeIcon(prof.equipped?.badge)}</div>${rpHtml}`;

      row.appendChild(av);
      row.appendChild(info);
      list.appendChild(row);
    });
  });
}

// === CHAT & INTERAÇÕES ===
function renderMessages(scrollToBottom = false) {
  const list = document.getElementById('messages-list');
  const wasNearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  list.innerHTML = '';

  const srv = servers.find(s => s.id === activeServerId);
  const blocked = myUser?.blocked || [];
  const canDeleteAny = canI('MANAGE_MESSAGES');

  currentMessages.forEach(msg => {
    if (msg.id === unreadMarkMsgId) {
      const div = document.createElement('div');
      div.className = 'unread-divider';
      div.textContent = 'NOVO (NÃO LIDA)';
      list.appendChild(div);
    }

    const row = document.createElement('div');
    row.className = 'msg-row';
    row.id = `msg-${msg.id}`;

    if (blocked.includes(msg.authorUsername)) {
      row.innerHTML = `<span class="small-muted">🚫 1 mensagem bloqueada (${msg.authorUsername}) — <a href="#" class="md-link">Mostrar</a></span>`;
      row.querySelector('a').onclick = (e) => { e.preventDefault(); row.innerHTML = escapeHtml(msg.content); };
      list.appendChild(row);
      return;
    }

    const prof = profiles[msg.authorUsername] || { username: msg.authorUsername, displayName: msg.authorName || msg.authorUsername, equipped: {} };
    const topRole = srv ? getMemberTopRole(srv, msg.authorUsername) : null;

    const av = document.createElement('div');
    av.className = 'avatar-circle msg';
    applyAvatarElement(av, prof, msg.authorUsername);
    av.onclick = () => !msg.isBot && !msg.isSystem && openViewProfile(msg.authorUsername);

    const contentWrap = document.createElement('div');
    contentWrap.style.flex = '1';

    let refHtml = '';
    if (msg.replyTo) refHtml = `<div class="msg-reply-ref" onclick="scrollToMessage('${msg.replyTo.id}')">↩ Respondendo a <strong>${msg.replyTo.authorName}</strong>: ${escapeHtml((msg.replyTo.content || '').slice(0, 60))}</div>`;
    if (msg.forwardedFrom) refHtml = `<div class="msg-reply-ref">↪ Encaminhada de <strong>${escapeHtml(msg.forwardedFrom)}</strong></div>`;

    const authorColor = topRole ? `color:${topRole.color}` : '';
    let attachHtml = (msg.attachments || []).map(att => {
      const spClass = att.isSpoiler ? 'spoiler-blur' : '';
      if (att.type.startsWith('image/')) return `<img src="${att.dataUrl}" class="msg-attach-img ${spClass}" onclick="this.classList.add('revealed')" />`;
      if (att.type.startsWith('video/')) return `<video src="${att.dataUrl}" controls class="msg-attach-img ${spClass}"></video>`;
      return `<div><a href="${att.dataUrl}" download="${att.name}" class="md-link">📎 ${escapeHtml(att.name)}</a></div>`;
    }).join('');
    if (msg.audioDataUrl) attachHtml += `<div style="margin-top:6px;"><audio src="${msg.audioDataUrl}" controls style="height:32px;"></audio></div>`;

    let pollHtml = '';
    if (msg.poll) {
      const total = msg.poll.options.reduce((a, o) => a + o.votes.length, 0);
      pollHtml = `<div class="poll-card"><strong>📊 ${escapeHtml(msg.poll.question)}</strong>` +
        msg.poll.options.map(o => `<div class="poll-opt" onclick="votePoll('${msg.id}','${o.id}')"><span>${escapeHtml(o.text)}</span><span>${o.votes.length} (${total ? Math.round(o.votes.length * 100 / total) : 0}%)</span></div>`).join('') +
        `</div>`;
    }

    const reactsHtml = Object.entries(msg.reactions || {}).map(([em, users]) =>
      `<span class="react-chip ${users.includes(myUser?.username) ? 'mine' : ''}" onclick="reactMsg('${msg.id}','${em}')">${em} ${users.length}</span>`
    ).join('');
    const threadHtml = (msg.thread?.length > 0) ? `<div class="thread-pill" onclick="openThread('${msg.id}')">🧵 ${msg.thread.length} resposta(s) no tópico</div>` : '';

    contentWrap.innerHTML = `
      ${refHtml}
      <div class="msg-meta">
        <span class="msg-author ${prof.equipped?.nameColor || ''}" style="${authorColor}">${prof.displayName} ${getBadgeIcon(prof.equipped?.badge)}</span>
        ${msg.isBot ? '<span class="bot-tag">BOT</span>' : ''}
        ${msg.pinned ? '<span class="small-muted">📌</span>' : ''}
        <span class="msg-time">${msg.timestamp}</span>
        ${msg.edited ? '<span class="edited-tag">(editado)</span>' : ''}
      </div>
      <div class="msg-text">${renderMarkdown(msg.content, profiles)}${extractEmbeds(msg.content)}</div>
      ${attachHtml}${pollHtml}
      <div class="reactions-row">${reactsHtml}</div>
      ${threadHtml}
    `;

    // Barra flutuante Hover
    const hoverBar = document.createElement('div');
    hoverBar.className = 'msg-hover-bar';
    recentEmojis.slice(0, 3).forEach(em => {
      const b = document.createElement('button');
      b.textContent = em;
      b.onclick = () => reactMsg(msg.id, em);
      hoverBar.appendChild(b);
    });
    const addReactBtn = document.createElement('button');
    addReactBtn.textContent = '😀+';
    addReactBtn.onclick = (e) => openEmojiPicker(e.pageX, e.pageY, (em) => reactMsg(msg.id, em));
    const replyBtn = document.createElement('button');
    replyBtn.textContent = '↩';
    replyBtn.title = 'Responder';
    replyBtn.onclick = () => startReply(msg);
    hoverBar.append(addReactBtn, replyBtn);

    if (msg.authorUsername === myUser?.username) {
      const editBtn = document.createElement('button');
      editBtn.textContent = '✏️';
      editBtn.title = 'Editar';
      editBtn.onclick = () => startInlineEdit(msg, contentWrap);
      hoverBar.appendChild(editBtn);
    }
    if (msg.authorUsername === myUser?.username || canDeleteAny) {
      const delBtn = document.createElement('button');
      delBtn.textContent = '🗑️';
      delBtn.title = 'Excluir Mensagem (Segure Shift para pular confirmação)';
      delBtn.onclick = (e) => deleteMsgAction(msg, e);
      hoverBar.appendChild(delBtn);
    }
    const moreBtn = document.createElement('button');
    moreBtn.textContent = '⋯';
    moreBtn.onclick = (e) => openMsgContextMenu(e.pageX, e.pageY, msg, contentWrap);
    hoverBar.appendChild(moreBtn);

    row.oncontextmenu = (e) => { e.preventDefault(); openMsgContextMenu(e.pageX, e.pageY, msg, contentWrap); };
    row.append(av, contentWrap, hoverBar);
    list.appendChild(row);
  });

  if (scrollToBottom && wasNearBottom) list.scrollTop = list.scrollHeight;
}

function deleteMsgAction(msg, ev) {
  if (ev?.shiftKey) {
    socket.emit('message:delete', { serverId: activeServerId, channelId: activeChannelId, messageId: msg.id });
  } else {
    openConfirmModal('Excluir Mensagem', 'Tem certeza que deseja excluir esta mensagem?', () => {
      socket.emit('message:delete', { serverId: activeServerId, channelId: activeChannelId, messageId: msg.id });
    });
  }
}

document.getElementById('messages-list').onscroll = (e) => {
  const el = e.target;
  document.getElementById('jump-latest-btn').classList.toggle('hidden', el.scrollHeight - el.scrollTop - el.clientHeight < 140);
};
document.getElementById('jump-latest-btn').onclick = () => {
  const list = document.getElementById('messages-list');
  list.scrollTop = list.scrollHeight;
};

window.scrollToMessage = (id) => {
  const el = document.getElementById(`msg-${id}`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('highlight-flash');
    setTimeout(() => el.classList.remove('highlight-flash'), 2000);
  }
};
window.reactMsg = (messageId, emoji) => {
  recentEmojis = [emoji, ...recentEmojis.filter(e => e !== emoji)].slice(0, 6);
  localStorage.setItem('dgr_recent_emojis', JSON.stringify(recentEmojis));
  socket.emit('message:react', { channelId: activeChannelId, messageId, emoji });
};
window.votePoll = (messageId, optionId) => socket.emit('poll:vote', { channelId: activeChannelId, messageId, optionId });

function startReply(msg) {
  replyTarget = { id: msg.id, authorUsername: msg.authorUsername, authorName: profiles[msg.authorUsername]?.displayName || msg.authorName, content: msg.content };
  document.getElementById('reply-bar').classList.remove('hidden');
  document.getElementById('reply-author').textContent = replyTarget.authorName;
  document.getElementById('reply-snippet').textContent = (msg.content || '').slice(0, 45);
  document.getElementById('chat-input').focus();
}
document.getElementById('btn-cancel-reply').onclick = () => { replyTarget = null; document.getElementById('reply-bar').classList.add('hidden'); };

function startInlineEdit(msg, wrap) {
  const box = wrap.querySelector('.msg-text');
  box.innerHTML = `<input type="text" class="inline-edit-inp" style="width:100%;" value="${escapeHtml(msg.content)}" />`;
  const inp = box.querySelector('input');
  inp.focus();
  inp.onkeydown = (e) => {
    if (e.key === 'Enter' && inp.value.trim()) socket.emit('message:edit', { channelId: activeChannelId, messageId: msg.id, content: inp.value });
    if (e.key === 'Escape') renderMessages(false);
  };
}

function openMsgContextMenu(x, y, msg, wrap) {
  const menu = document.getElementById('context-menu');
  menu.innerHTML = '';
  const items = [
    ['😀 Reagir', () => openEmojiPicker(x, y, (em) => reactMsg(msg.id, em))],
    ['↩ Responder', () => startReply(msg)],
    ['🧵 Criar / Abrir Tópico', () => openThread(msg.id)],
    ['↪ Encaminhar', () => openForwardModal(msg)],
    [msg.pinned ? '📌 Desafixar' : '📌 Fixar Mensagem', () => socket.emit('message:pin', { serverId: activeServerId, channelId: activeChannelId, messageId: msg.id })],
    ['🔴 Marcar como Não Lida', () => { unreadMarkMsgId = msg.id; renderMessages(false); }],
    ['📋 Copiar Texto', () => { navigator.clipboard.writeText(msg.content || ''); showToast('Texto copiado!'); }],
    ['🔗 Copiar Link', () => { navigator.clipboard.writeText(`discordgr://${activeServerId}/${activeChannelId}/${msg.id}`); showToast('Link copiado!'); }],
    ['🆔 Copiar ID', () => { navigator.clipboard.writeText(msg.id); showToast('ID copiado!'); }],
    ['🔊 Falar Mensagem (TTS)', () => window.speechSynthesis?.speak(new SpeechSynthesisUtterance(msg.content))]
  ];
  if (msg.authorUsername === myUser?.username) items.push(['✏️ Editar', () => startInlineEdit(msg, wrap)]);
  items.push(['🚨 Denunciar Mensagem', () => openReportModal(msg.authorUsername, msg.id, msg.content)]);
  if (msg.authorUsername === myUser?.username || canI('MANAGE_MESSAGES')) {
    items.push(['🗑️ Excluir Mensagem', (ev) => deleteMsgAction(msg, ev), true]);
  }

  items.forEach(([label, fn, isDanger]) => {
    const b = document.createElement('button');
    b.className = `ctx-item ${isDanger ? 'danger' : ''}`;
    b.textContent = label;
    b.onclick = (e) => { menu.classList.add('hidden'); fn(e); };
    menu.appendChild(b);
  });
  menu.style.left = Math.min(x, window.innerWidth - 230) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - 380) + 'px';
  menu.classList.remove('hidden');
}

function openUserContextMenu(x, y, username, inVoice) {
  const menu = document.getElementById('context-menu');
  menu.innerHTML = '';
  if (inVoice) {
    const vol = Number(localStorage.getItem(`dgr_vol_${username}`) ?? 1);
    const box = document.createElement('div');
    box.className = 'ctx-slider-box';
    box.innerHTML = `<div>Volume de ${profiles[username]?.displayName || username}: <strong>${Math.round(vol * 100)}%</strong></div>
      <input type="range" min="0" max="200" value="${Math.round(vol * 100)}" style="width:100%;" />`;
    box.querySelector('input').oninput = (e) => {
      box.querySelector('strong').textContent = e.target.value + '%';
      window.audioEngine.setPeerVolume(username, e.target.value / 100);
    };
    menu.appendChild(box);
  }
  const blocked = (myUser?.blocked || []).includes(username);
  const actions = [
    ['👤 Ver Perfil', () => openViewProfile(username)],
    [blocked ? '✅ Desbloquear' : '🚫 Bloquear Usuário', () => socket.emit('user:toggle-block', { targetUsername: username }), true],
    ['🚨 Denunciar Usuário', () => openReportModal(username), true]
  ];
  if (activeServerId !== 'home' && username !== myUser?.username) {
    if (canI('KICK_MEMBERS')) {
      actions.push(['👢 Expulsar do Servidor', () => openConfirmModal('Expulsar Membro', `Expulsar @${username} deste servidor?`, () => socket.emit('member:kick', { serverId: activeServerId, targetUsername: username })), true]);
    }
    if (canI('BAN_MEMBERS')) {
      actions.push(['🔨 Banir do Servidor', () => openConfirmModal('Banir Membro', `Banir @${username} permanentemente deste servidor?`, () => socket.emit('member:ban', { serverId: activeServerId, targetUsername: username })), true]);
    }
  }
  actions.forEach(([lbl, fn, danger]) => {
    const b = document.createElement('button');
    b.className = `ctx-item ${danger ? 'danger' : ''}`;
    b.textContent = lbl;
    b.onclick = () => { menu.classList.add('hidden'); fn(); };
    menu.appendChild(b);
  });
  menu.style.left = Math.min(x, window.innerWidth - 230) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - 250) + 'px';
  menu.classList.remove('hidden');
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('#context-menu') && !e.target.closest('.msg-hover-bar')) document.getElementById('context-menu').classList.add('hidden');
  if (!e.target.closest('#emoji-picker') && !e.target.closest('.msg-hover-bar') && !e.target.closest('#btn-emoji-input')) document.getElementById('emoji-picker').classList.add('hidden');
});

function openEmojiPicker(x, y, onPick) {
  const p = document.getElementById('emoji-picker');
  p.innerHTML = '';
  ALL_EMOJIS.forEach(em => {
    const b = document.createElement('button');
    b.className = 'emoji-btn';
    b.textContent = em;
    b.onclick = () => { p.classList.add('hidden'); onPick(em); };
    p.appendChild(b);
  });
  p.style.left = Math.min(x, window.innerWidth - 270) + 'px';
  p.style.top = Math.min(y, window.innerHeight - 180) + 'px';
  p.classList.remove('hidden');
}

// === ENVIO, COMANDOS /, AUTOCOMPLETE, ANEXOS & VOZ ===
const chatInp = document.getElementById('chat-input');
let typingTimer;
chatInp.oninput = () => {
  if (activeChannelId) {
    socket.emit('typing:start', { channelId: activeChannelId });
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => socket.emit('typing:stop', { channelId: activeChannelId }), 1800);
  }
  handleAutocomplete(chatInp.value);
};

chatInp.onkeydown = (e) => {
  if (e.key === 'ArrowUp' && !chatInp.value) {
    const myLast = [...currentMessages].reverse().find(m => m.authorUsername === myUser?.username);
    if (myLast) {
      const wrap = document.getElementById(`msg-${myLast.id}`)?.querySelector('div[style*="flex: 1"]');
      if (wrap) startInlineEdit(myLast, wrap);
    }
  }
};

function handleAutocomplete(val) {
  const pop = document.getElementById('autocomplete-popup');
  const lastWord = val.split(/\s/).pop();
  let items = [];
  if (val.startsWith('/') && !val.includes(' ')) {
    items = ['/shrug', '/tableflip', '/spoiler ', '/me ', '/nick '].filter(c => c.startsWith(val)).map(c => ({ label: c, insert: c }));
  } else if (lastWord.startsWith('@')) {
    const q = lastWord.slice(1).toLowerCase();
    items = Object.values(profiles).filter(p => p.username.toLowerCase().includes(q)).slice(0, 6).map(p => ({ label: `@${p.username} (${p.displayName})`, replaceWord: `@${p.username} ` }));
  } else if (lastWord.startsWith('#')) {
    const srv = servers.find(s => s.id === activeServerId);
    if (srv) items = srv.channels.map(c => ({ label: `#${c.name}`, replaceWord: `#${c.name} ` }));
  }
  if (!items.length) return pop.classList.add('hidden');
  pop.innerHTML = '';
  items.forEach(it => {
    const d = document.createElement('div');
    d.className = 'ac-item';
    d.textContent = it.label;
    d.onclick = () => {
      if (it.insert) chatInp.value = it.insert;
      else {
        const parts = chatInp.value.split(/\s/);
        parts[parts.length - 1] = it.replaceWord;
        chatInp.value = parts.join(' ');
      }
      pop.classList.add('hidden');
      chatInp.focus();
    };
    pop.appendChild(d);
  });
  pop.classList.remove('hidden');
}

document.getElementById('chat-form').onsubmit = (e) => {
  e.preventDefault();
  let text = chatInp.value.trim();
  if (!text && !pendingAttachments.length) return;
  if (!activeChannelId) return;

  if (text === '/shrug') text = '¯\\_(ツ)_/¯';
  else if (text === '/tableflip') text = '(╯°□°)╯︵ ┻━┻';
  else if (text.startsWith('/spoiler ')) text = `||${text.slice(9)}||`;
  else if (text.startsWith('/me ')) text = `*${myUser.displayName} ${text.slice(4)}*`;
  else if (text.startsWith('/nick ')) { socket.emit('profile:update', { displayName: text.slice(6) }); chatInp.value = ''; return; }

  if (replyTarget && document.getElementById('reply-mention-toggle').checked && !text.includes(`@${replyTarget.authorUsername}`)) {
    text = `@${replyTarget.authorUsername} ` + text;
  }

  socket.emit('message:send', { serverId: activeServerId, channelId: activeChannelId, content: text, replyTo: replyTarget, attachments: pendingAttachments });
  chatInp.value = '';
  replyTarget = null;
  pendingAttachments = [];
  document.getElementById('reply-bar').classList.add('hidden');
  document.getElementById('attach-preview-bar').classList.add('hidden');
  document.getElementById('autocomplete-popup').classList.add('hidden');
};

document.getElementById('btn-emoji-input').onclick = (e) => openEmojiPicker(e.pageX, e.pageY - 180, (em) => { chatInp.value += em; chatInp.focus(); });

function addAttachmentFiles(files) {
  Array.from(files).forEach(file => {
    const r = new FileReader();
    r.onload = (ev) => {
      pendingAttachments.push({ name: file.name, type: file.type || 'application/octet-stream', dataUrl: ev.target.result, isSpoiler: false });
      renderAttachPreview();
    };
    r.readAsDataURL(file);
  });
}
function renderAttachPreview() {
  const bar = document.getElementById('attach-preview-bar');
  bar.classList.toggle('hidden', !pendingAttachments.length);
  bar.innerHTML = '';
  pendingAttachments.forEach((a, i) => {
    const c = document.createElement('div');
    c.className = 'attach-card';
    c.innerHTML = `<span>📎 ${escapeHtml(a.name)}</span>
      <label class="checkbox-row"><input type="checkbox" ${a.isSpoiler ? 'checked' : ''}/> Spoiler</label>
      <button type="button" class="btn-danger-sm">Remover</button>`;
    c.querySelector('input').onchange = (e) => { a.isSpoiler = e.target.checked; };
    c.querySelector('button').onclick = () => { pendingAttachments.splice(i, 1); renderAttachPreview(); };
    bar.appendChild(c);
  });
}
document.getElementById('file-attach-input').onchange = (e) => addAttachmentFiles(e.target.files);
document.addEventListener('paste', (e) => e.clipboardData?.files?.length && addAttachmentFiles(e.clipboardData.files));
document.body.ondragover = (e) => e.preventDefault();
document.body.ondrop = (e) => { e.preventDefault(); e.dataTransfer?.files?.length && addAttachmentFiles(e.dataTransfer.files); };

document.getElementById('btn-record-voice').onclick = async (e) => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    e.target.classList.remove('recording');
    return;
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  audioChunks = [];
  mediaRecorder = new MediaRecorder(stream);
  mediaRecorder.ondataavailable = (ev) => audioChunks.push(ev.data);
  mediaRecorder.onstop = () => {
    stream.getTracks().forEach(t => t.stop());
    const blob = new Blob(audioChunks, { type: 'audio/webm' });
    const r = new FileReader();
    r.onload = (ev) => socket.emit('message:send', { serverId: activeServerId, channelId: activeChannelId, content: '', audioDataUrl: ev.target.result });
    r.readAsDataURL(blob);
  };
  mediaRecorder.start();
  e.target.classList.add('recording');
};

document.getElementById('btn-create-poll').onclick = () => document.getElementById('poll-modal').classList.remove('hidden');
document.getElementById('btn-send-poll').onclick = () => {
  const q = document.getElementById('poll-question').value.trim();
  const opts = [1, 2, 3].map(i => document.getElementById(`poll-opt-${i}`).value.trim()).filter(Boolean).map((t, i) => ({ id: 'o' + i, text: t, votes: [] }));
  if (!q || opts.length < 2) return showToast('Informe pergunta e pelo menos 2 opções.', true);
  socket.emit('message:send', { serverId: activeServerId, channelId: activeChannelId, content: '', poll: { question: q, options: opts } });
  document.getElementById('poll-modal').classList.add('hidden');
};

document.getElementById('btn-pinned-list').onclick = () => {
  const list = document.getElementById('pinned-list');
  const pinned = currentMessages.filter(m => m.pinned);
  list.innerHTML = pinned.length ? pinned.map(m => `<div class="member-manage-row"><strong>${m.authorName}</strong><p>${escapeHtml(m.content)}</p></div>`).join('') : '<div class="small-muted">Nenhuma mensagem fixada neste canal.</div>';
  document.getElementById('pinned-modal').classList.remove('hidden');
};

function openThread(msgId) { activeThreadMsgId = msgId; renderThreadDrawer(); document.getElementById('thread-drawer').classList.remove('hidden'); }
function renderThreadDrawer() {
  const msg = currentMessages.find(m => m.id === activeThreadMsgId);
  if (!msg) return;
  document.getElementById('thread-parent-msg').innerHTML = `<strong>${profiles[msg.authorUsername]?.displayName || msg.authorName}</strong><div>${escapeHtml(msg.content)}</div>`;
  document.getElementById('thread-messages').innerHTML = (msg.thread || []).map(t =>
    `<div><strong>${profiles[t.authorUsername]?.displayName || t.authorUsername}</strong> <span class="msg-time">${t.timestamp}</span><div>${escapeHtml(t.content)}</div></div>`
  ).join('');
}
document.getElementById('btn-close-thread').onclick = () => document.getElementById('thread-drawer').classList.add('hidden');
document.getElementById('thread-form').onsubmit = (e) => {
  e.preventDefault();
  const inp = document.getElementById('thread-input');
  if (inp.value.trim() && activeThreadMsgId) socket.emit('thread:send', { channelId: activeChannelId, messageId: activeThreadMsgId, content: inp.value });
  inp.value = '';
};

function openForwardModal(msg) {
  const box = document.getElementById('forward-targets');
  box.innerHTML = '';
  servers.forEach(s => s.channels.filter(c => c.type !== 'voice').forEach(c => {
    const b = document.createElement('button');
    b.className = 'btn-sec';
    b.textContent = `${s.name} → #${c.name}`;
    b.onclick = () => {
      socket.emit('message:send', { serverId: s.id, channelId: c.id, content: msg.content, attachments: msg.attachments, forwardedFrom: msg.authorName });
      document.getElementById('forward-modal').classList.add('hidden');
      showToast(`Encaminhada para #${c.name}!`);
    };
    box.appendChild(b);
  }));
  document.getElementById('forward-modal').classList.remove('hidden');
}

let reportCtx = {};
function openReportModal(targetUsername, messageId = null, messageContent = '') {
  reportCtx = { targetUsername, messageId, messageContent };
  document.getElementById('report-modal').classList.remove('hidden');
}
document.getElementById('btn-submit-report').onclick = () => {
  socket.emit('report:submit', { ...reportCtx, category: document.getElementById('report-category').value, reason: document.getElementById('report-reason').value });
  document.getElementById('report-modal').classList.add('hidden');
};

// === VOZ, RADAR 3D, EQ & TELA 4K ===
window.audioEngine.onSpeakingChange = (speakingSet) => {
  document.querySelectorAll('[data-avatar-user]').forEach(el => el.classList.toggle('speaking-ring', speakingSet.has(el.dataset.avatarUser)));
  document.querySelectorAll('[data-voice-user]').forEach(el => el.style.color = speakingSet.has(el.dataset.voiceUser) ? '#00ff9d' : '');
};

document.querySelectorAll('.spatial-pill').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.spatial-pill').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    window.audioEngine.setSpatialMode(b.dataset.mode);
  };
});

async function joinVoiceChannel(ch) {
  if (currentVoiceChannelId === ch.id) return;
  window.audioEngine.ensureContext();
  if (!localAudioStream) {
    localAudioStream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: selectedMicId ? { exact: selectedMicId } : undefined, echoCancellation: true, noiseSuppression: noiseSupp, autoGainControl: true }
    });
  }
  currentVoiceChannelId = ch.id;
  document.getElementById('voice-controls').classList.remove('hidden');
  document.getElementById('voice-channel-label').textContent = ch.name;
  window.audioEngine.playTone('join');
  socket.emit('voice:join', { serverId: activeServerId, channelId: ch.id });
}

document.getElementById('btn-leave-voice').onclick = () => {
  stopScreenShare();
  peers.forEach((_, sid) => closePeer(sid));
  socket.emit('voice:leave');
  currentVoiceChannelId = null;
  window.audioEngine.playTone('leave');
  document.getElementById('voice-controls').classList.add('hidden');
};

function toggleMute() {
  if (!localAudioStream) return;
  isMuted = !isMuted;
  localAudioStream.getAudioTracks().forEach(t => t.enabled = !isMuted);
  document.getElementById('btn-toggle-mic').textContent = isMuted ? '🔇' : '🎤';
}
function toggleDeafen() {
  isDeafened = !isDeafened;
  window.audioEngine.setDeafened(isDeafened);
  document.getElementById('btn-toggle-deafen').textContent = isDeafened ? '🔕' : '🎧';
}
document.getElementById('btn-toggle-mic').onclick = toggleMute;
document.getElementById('btn-toggle-deafen').onclick = toggleDeafen;
document.getElementById('btn-noise-supp').onclick = async (e) => {
  noiseSupp = !noiseSupp;
  e.target.classList.toggle('active-cyan', noiseSupp);
  if (localAudioStream) await localAudioStream.getAudioTracks()[0].applyConstraints({ noiseSuppression: noiseSupp }).catch(() => {});
};

document.getElementById('btn-soundboard').onclick = () => {
  const grid = document.getElementById('soundboard-grid');
  const sounds = [{ id: 'sound-free', name: 'Airhorn Grátis', preview: '📣', owned: true }, ...shopItems.filter(i => i.category === 'sound').map(s => ({ ...s, owned: (myUser?.inventory || []).includes(s.id) }))];
  grid.innerHTML = '';
  sounds.forEach(s => {
    const c = document.createElement('div');
    c.className = 'shop-card';
    c.innerHTML = `<div class="shop-preview">${s.preview}</div><strong>${s.name}</strong>`;
    const btn = document.createElement('button');
    btn.className = s.owned ? 'btn-neon' : 'btn-sec';
    btn.textContent = s.owned ? 'Tocar na Call' : `Comprar (${s.price} GRs)`;
    btn.onclick = () => s.owned ? socket.emit('voice:soundboard', { channelId: currentVoiceChannelId, soundId: s.id }) : socket.emit('shop:buy', { itemId: s.id });
    c.appendChild(btn);
    grid.appendChild(c);
  });
  document.getElementById('soundboard-modal').classList.remove('hidden');
};

async function createPeerConnection(remoteSocketId, username, isInitiator) {
  const pc = new RTCPeerConnection(rtcConfig);
  peers.set(remoteSocketId, { pc, username });
  if (localAudioStream) localAudioStream.getTracks().forEach(t => pc.addTrack(t, localAudioStream));
  if (localScreenStream) {
    for (const t of localScreenStream.getTracks()) {
      const s = pc.addTrack(t, localScreenStream);
      if (t.kind === 'video') await applyHighQualityVideoParams(pc, s);
    }
  }
  pc.onicecandidate = (e) => e.candidate && socket.emit('webrtc:ice-candidate', { to: remoteSocketId, candidate: e.candidate });
  pc.ontrack = (e) => {
    const stream = e.streams[0];
    if (e.track.kind === 'audio') {
      if ((myUser?.blocked || []).includes(username)) return;
      window.audioEngine.attachRemoteStream(remoteSocketId, username, stream);
    } else renderVideoTile(remoteSocketId, profiles[username]?.displayName || username, stream);
  };
  if (isInitiator) {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('webrtc:offer', { to: remoteSocketId, offer });
  }
  return peers.get(remoteSocketId);
}

function closePeer(socketId) {
  peers.get(socketId)?.pc.close();
  peers.delete(socketId);
  window.audioEngine.detachPeer(socketId);
  document.getElementById(`video-card-${socketId}`)?.remove();
  checkStageVisibility();
}

setInterval(async () => {
  if (!currentVoiceChannelId || peers.size === 0) return;
  for (const { pc } of peers.values()) {
    const stats = await pc.getStats();
    stats.forEach(rep => {
      if (rep.type === 'candidate-pair' && rep.state === 'succeeded' && rep.currentRoundTripTime) {
        document.getElementById('rtc-ping').textContent = Math.round(rep.currentRoundTripTime * 1000) + 'ms';
      }
    });
    break;
  }
}, 2500);

async function applyHighQualityVideoParams(pc, sender) {
  const bitrate = parseInt(document.getElementById('stream-bitrate').value, 10) || 25000000;
  const fps = parseInt(document.getElementById('stream-quality').value.split('@')[1], 10) || 120;
  try {
    const params = sender.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    params.encodings[0].maxBitrate = bitrate;
    params.encodings[0].maxFramerate = fps;
    params.degradationPreference = 'maintain-framerate';
    await sender.setParameters(params);
  } catch {}
}

document.getElementById('btn-share-screen').onclick = async () => {
  if (localScreenStream) return stopScreenShare();
  if (!window.electronAPI) {
    const [res, fps] = document.getElementById('stream-quality').value.split('@');
    const [w, h] = res.split('x').map(Number);
    localScreenStream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: Number(fps) } }, audio: true });
    return broadcastScreenStream(`${h}p ${fps}fps`);
  }
  const sources = await window.electronAPI.getScreenSources();
  const grid = document.getElementById('sources-grid');
  grid.innerHTML = '';
  sources.forEach(src => {
    const c = document.createElement('div');
    c.className = 'source-card';
    c.innerHTML = `<img src="${src.thumbnail}"/><span>${src.name}</span>`;
    c.onclick = async () => {
      document.getElementById('screen-modal').classList.add('hidden');
      const [res, fps] = document.getElementById('stream-quality').value.split('@');
      const [w, h] = res.split('x').map(Number);
      try {
        localScreenStream = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'desktop' } }, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: src.id, maxWidth: w, maxHeight: h, maxFrameRate: Number(fps) } } });
      } catch {
        localScreenStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: src.id, maxWidth: w, maxHeight: h, maxFrameRate: Number(fps) } } });
      }
      broadcastScreenStream(`${h}p ${fps}fps`);
    };
    grid.appendChild(c);
  });
  document.getElementById('screen-modal').classList.remove('hidden');
};

async function broadcastScreenStream(q) {
  document.getElementById('btn-share-screen').textContent = '⏹️';
  renderVideoTile('local', `${myUser.displayName} (${q})`, localScreenStream, true);
  for (const [sid, p] of peers.entries()) {
    for (const t of localScreenStream.getTracks()) {
      const s = p.pc.addTrack(t, localScreenStream);
      if (t.kind === 'video') await applyHighQualityVideoParams(p.pc, s);
    }
    const off = await p.pc.createOffer();
    await p.pc.setLocalDescription(off);
    socket.emit('webrtc:offer', { to: sid, offer: off });
  }
}

async function stopScreenShare() {
  if (!localScreenStream) return;
  const ids = localScreenStream.getTracks().map(t => t.id);
  localScreenStream.getTracks().forEach(t => t.stop());
  localScreenStream = null;
  document.getElementById('btn-share-screen').textContent = '🖥️';
  document.getElementById('video-card-local')?.remove();
  checkStageVisibility();
  if (currentVoiceChannelId) socket.emit('voice:stop-screen', { channelId: currentVoiceChannelId });
  for (const [sid, p] of peers.entries()) {
    p.pc.getSenders().forEach(s => s.track && ids.includes(s.track.id) && p.pc.removeTrack(s));
    const off = await p.pc.createOffer();
    await p.pc.setLocalDescription(off);
    socket.emit('webrtc:offer', { to: sid, offer: off });
  }
}

function renderVideoTile(id, label, stream, muted = false) {
  let card = document.getElementById(`video-card-${id}`);
  if (!card) {
    card = document.createElement('div');
    card.className = 'video-card';
    card.id = `video-card-${id}`;
    const v = document.createElement('video');
    v.autoplay = true; v.playsInline = true; v.muted = muted;
    const tag = document.createElement('div');
    tag.className = 'video-label';
    tag.innerHTML = `<span>${label}</span><button class="btn-sec" onclick="this.closest('.video-card').querySelector('video').requestFullscreen()">⛶</button><button class="btn-sec" onclick="this.closest('.video-card').querySelector('video').requestPictureInPicture?.()">🗗 PiP</button>`;
    card.append(v, tag);
    document.getElementById('video-grid').appendChild(card);
  }
  card.querySelector('video').srcObject = stream;
  checkStageVisibility();
}
function checkStageVisibility() {
  const has = document.getElementById('video-grid').children.length > 0;
  document.getElementById('media-stage').classList.toggle('hidden', !has);
  document.getElementById('stream-badge').classList.toggle('hidden', !has);
}

// Radar 3D, EQ & Keybinds
const radarCanvas = document.getElementById('spatial-radar');
const rCtx = radarCanvas.getContext('2d');
let draggingPeer = null;

function drawSpatialRadar() {
  rCtx.clearRect(0, 0, 240, 240);
  rCtx.strokeStyle = '#00f0ff44';
  [40, 80, 115].forEach(r => { rCtx.beginPath(); rCtx.arc(120, 120, r, 0, Math.PI * 2); rCtx.stroke(); });
  rCtx.fillStyle = '#ff007f';
  rCtx.beginPath(); rCtx.arc(120, 120, 8, 0, Math.PI * 2); rCtx.fill();
  rCtx.fillStyle = '#fff'; rCtx.font = '10px Segoe UI'; rCtx.fillText('VOCÊ', 107, 138);
  for (const node of window.audioEngine.peerNodes.values()) {
    const pos = window.audioEngine.radarPositions.get(node.username) || { x: 0, y: -0.5 };
    const cx = 120 + pos.x * 100, cy = 120 + pos.y * 100;
    rCtx.fillStyle = '#00f0ff';
    rCtx.beginPath(); rCtx.arc(cx, cy, 8, 0, Math.PI * 2); rCtx.fill();
    rCtx.fillStyle = '#fff'; rCtx.fillText(node.username, cx - 14, cy - 12);
  }
}
radarCanvas.onmousedown = (e) => {
  const rect = radarCanvas.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  for (const node of window.audioEngine.peerNodes.values()) {
    const pos = window.audioEngine.radarPositions.get(node.username) || { x: 0, y: -0.5 };
    if (Math.hypot(mx - (120 + pos.x * 100), my - (120 + pos.y * 100)) < 16) draggingPeer = node.username;
  }
};
radarCanvas.onmousemove = (e) => {
  if (!draggingPeer) return;
  const rect = radarCanvas.getBoundingClientRect();
  window.audioEngine.setRadarPosition(draggingPeer, Math.max(-1, Math.min(1, (e.clientX - rect.left - 120) / 100)), Math.max(-1, Math.min(1, (e.clientY - rect.top - 120) / 100)));
  drawSpatialRadar();
};
window.onmouseup = () => { draggingPeer = null; };

document.getElementById('master-vol-slider').oninput = (e) => {
  document.getElementById('master-vol-lbl').textContent = e.target.value + '%';
  window.audioEngine.setMasterVolume(e.target.value / 100);
};
function syncEq() {
  window.audioEngine.setEqualizer(document.getElementById('eq-toggle').checked, Array.from(document.querySelectorAll('.eq-band')).map(i => Number(i.value)));
}
document.getElementById('eq-toggle').onchange = syncEq;
document.querySelectorAll('.eq-band').forEach(i => i.oninput = syncEq);
document.getElementById('eq-preset').onchange = (e) => {
  const presets = { flat: [0,0,0,0,0], bass: [9,6,0,-2,1], voice: [-4,2,7,5,2], fps: [-3,1,4,8,6] };
  const vals = presets[e.target.value] || [0,0,0,0,0];
  document.querySelectorAll('.eq-band').forEach((inp, i) => inp.value = vals[i]);
  document.getElementById('eq-toggle').checked = true;
  syncEq();
};

['key-ptt','key-mute','key-deafen'].forEach(id => {
  document.getElementById(id).onkeydown = (e) => {
    e.preventDefault(); e.target.value = e.code;
    if (id === 'key-ptt') pttKey = e.code;
    if (id === 'key-mute') muteKey = e.code;
    if (id === 'key-deafen') deafenKey = e.code;
  };
});
document.getElementById('ptt-toggle').onchange = (e) => {
  pttEnabled = e.target.checked;
  if (pttEnabled && localAudioStream) localAudioStream.getAudioTracks().forEach(t => t.enabled = false);
};
window.addEventListener('keydown', (e) => {
  if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') return;
  if (e.code === muteKey) toggleMute();
  if (e.code === deafenKey) toggleDeafen();
  if (pttEnabled && e.code === pttKey && localAudioStream) localAudioStream.getAudioTracks().forEach(t => t.enabled = true);
});
window.addEventListener('keyup', (e) => {
  if (pttEnabled && e.code === pttKey && localAudioStream) localAudioStream.getAudioTracks().forEach(t => t.enabled = false);
});

// === PERFIL, LOJA, ADMINISTRAÇÃO DO SERVIDOR & CANAIS ===
function openSettings(tabId) {
  pendingAvatar = undefined; pendingBanner = undefined;
  const prof = profiles[myUser.username] || myUser;
  document.getElementById('profile-display-name').value = prof.displayName || '';
  document.getElementById('profile-bio').value = prof.bio || '';
  document.getElementById('profile-status').value = prof.status || 'online';
  document.getElementById('profile-custom-status').value = prof.customStatus || '';
  document.getElementById('profile-game-select').value = prof.richPresence?.game || '';
  applyAvatarElement(document.getElementById('preview-avatar'), prof);
  loadAudioDevices();
  drawSpatialRadar();
  document.getElementById('settings-modal').classList.remove('hidden');
  document.querySelectorAll('#settings-modal .tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('#settings-modal .tab-content').forEach(c => c.classList.toggle('hidden', c.id !== tabId));
}
document.getElementById('btn-open-profile').onclick = () => openSettings('tab-profile');
document.getElementById('btn-open-settings').onclick = () => openSettings('tab-audio');

function handleImageUpload(inputId, w, h, cb) {
  document.getElementById(inputId).onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        cb(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = ev.target.result;
    };
    r.readAsDataURL(f);
  };
}
handleImageUpload('profile-avatar-file', 200, 200, (d) => { pendingAvatar = d; document.getElementById('preview-avatar').style.backgroundImage = `url(${d})`; document.getElementById('preview-avatar').textContent = ''; });
handleImageUpload('profile-banner-file', 600, 220, (d) => { pendingBanner = d; showToast('Banner carregado! Clique em Salvar Alterações.'); });

document.getElementById('btn-save-profile').onclick = () => {
  const game = document.getElementById('profile-game-select').value;
  socket.emit('profile:update', {
    displayName: document.getElementById('profile-display-name').value,
    bio: document.getElementById('profile-bio').value,
    avatar: pendingAvatar,
    banner: pendingBanner,
    status: document.getElementById('profile-status').value,
    customStatus: document.getElementById('profile-custom-status').value,
    richPresence: game ? { game, startedAt: Date.now() } : null,
    newPassword: document.getElementById('profile-new-password').value
  });
  showToast('Perfil atualizado!');
};

async function loadAudioDevices() {
  try {
    if (!localAudioStream) { const tmp = await navigator.mediaDevices.getUserMedia({ audio: true }); tmp.getTracks().forEach(t => t.stop()); }
    const devs = await navigator.mediaDevices.enumerateDevices();
    const mic = document.getElementById('mic-select'), spk = document.getElementById('speaker-select');
    mic.innerHTML = ''; spk.innerHTML = '';
    devs.filter(d => d.kind === 'audioinput').forEach((d, i) => { const o = new Option(d.label || `Microfone ${i+1}`, d.deviceId); if (d.deviceId === selectedMicId) o.selected = true; mic.add(o); });
    devs.filter(d => d.kind === 'audiooutput').forEach((d, i) => { const o = new Option(d.label || `Fone ${i+1}`, d.deviceId); if (d.deviceId === selectedSpeakerId) o.selected = true; spk.add(o); });
  } catch {}
}
document.getElementById('btn-refresh-devices').onclick = loadAudioDevices;
document.getElementById('btn-apply-audio').onclick = async () => {
  selectedMicId = document.getElementById('mic-select').value;
  selectedSpeakerId = document.getElementById('speaker-select').value;
  localStorage.setItem('dgr_mic', selectedMicId);
  localStorage.setItem('dgr_speaker', selectedSpeakerId);
  await window.audioEngine.setOutputDevice(selectedSpeakerId);
  if (localAudioStream) {
    const ns = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: selectedMicId ? { exact: selectedMicId } : undefined, noiseSuppression: noiseSupp } });
    const nt = ns.getAudioTracks()[0]; nt.enabled = !isMuted;
    localAudioStream.getAudioTracks().forEach(t => t.stop());
    localAudioStream = ns;
    for (const p of peers.values()) {
      const s = p.pc.getSenders().find(x => x.track?.kind === 'audio');
      if (s) await s.replaceTrack(nt);
    }
  }
  showToast('Microfone e fone de ouvido aplicados!');
};

window.openViewProfile = function(username) {
  const prof = profiles[username];
  if (!prof) return;
  const srv = servers.find(s => s.id === activeServerId);
  const roles = srv ? srv.roles.filter(r => (srv.members?.[username] || []).includes(r.id) && r.id !== 'role-everyone') : [];
  const bannerClass = prof.equipped?.banner || '';
  const bannerStyle = prof.banner ? `background-image:url(${prof.banner});background-size:cover;` : 'background:linear-gradient(135deg,#ff007f,#00f0ff);';
  const body = document.getElementById('view-profile-body');
  const myNote = myUser?.notes?.[username] || '';

  body.innerHTML = `
    <div class="${bannerClass}" style="height:105px;${bannerClass ? '' : bannerStyle}position:relative;">
      <button class="btn-sec" onclick="document.getElementById('view-profile-modal').classList.add('hidden')" style="position:absolute;top:8px;right:8px;">✖</button>
    </div>
    <div style="padding:16px;margin-top:-42px;">
      <div id="vp-av" class="avatar-circle large" style="border:4px solid #12121a;"></div>
      <h3 class="${prof.equipped?.nameColor || ''}" style="margin-top:8px;">${prof.displayName} ${getBadgeIcon(prof.equipped?.badge)}</h3>
      <div class="small-muted">@${prof.username} • ${prof.customStatus || prof.status}</div>
      ${prof.richPresence ? `<div style="margin-top:8px;color:#00f0ff;font-size:12px;">🎮 Jogando <strong>${prof.richPresence.game}</strong></div>` : ''}
      <p style="margin-top:10px;font-size:13px;">${escapeHtml(prof.bio || 'Sem biografia.')}</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;">${roles.map(r => `<span class="role-toggle-chip" style="border-color:${r.color};color:${r.color}">${r.name}</span>`).join('')}</div>
      <div style="margin-top:12px;">
        <label class="small-muted">Nota Privada (só você vê)</label>
        <input id="vp-note" type="text" value="${escapeHtml(myNote)}" placeholder="Adicionar nota..." style="width:100%;margin-top:4px;" />
      </div>
      <div style="display:flex;gap:8px;margin-top:12px;">
        <button id="vp-dm" class="btn-neon" style="flex:1;">Enviar DM</button>
        <button id="vp-block" class="btn-danger-sm">Bloquear</button>
        <button id="vp-rep" class="btn-danger-sm">Denunciar</button>
      </div>
    </div>
  `;
  applyAvatarElement(body.querySelector('#vp-av'), prof);
  body.querySelector('#vp-note').onchange = (e) => socket.emit('user:save-note', { targetUsername: username, note: e.target.value });
  body.querySelector('#vp-dm').onclick = () => {
    document.getElementById('view-profile-modal').classList.add('hidden');
    activeChannelId = ['dm', ...[myUser.username, username].sort()].join(':');
    document.getElementById('friends-panel').classList.add('hidden');
    document.getElementById('chat-panel').classList.remove('hidden');
    document.getElementById('current-channel-title').textContent = `@ ${prof.displayName}`;
    socket.emit('dm:open', { channelId: activeChannelId });
  };
  body.querySelector('#vp-block').onclick = () => { socket.emit('user:toggle-block', { targetUsername: username }); document.getElementById('view-profile-modal').classList.add('hidden'); };
  body.querySelector('#vp-rep').onclick = () => { document.getElementById('view-profile-modal').classList.add('hidden'); openReportModal(username); };
  document.getElementById('view-profile-modal').classList.remove('hidden');
};

document.getElementById('btn-open-shop').onclick = () => { renderShop(); document.getElementById('shop-modal').classList.remove('hidden'); };
function renderShop() {
  if (!myUser) return;
  document.getElementById('shop-points-display').textContent = `${(myUser.points || 0).toLocaleString('pt-BR')} GRs`;
  const grid = document.getElementById('shop-grid');
  grid.innerHTML = '';
  shopItems.forEach(item => {
    const owned = (myUser.inventory || []).includes(item.id);
    const equipped = myUser.equipped?.[item.category] === item.id;
    const card = document.createElement('div');
    card.className = 'shop-card';
    card.innerHTML = `<div class="shop-preview">${item.preview}</div><strong>${item.name}</strong><div class="small-muted">${item.desc}</div><div style="color:#00f0ff;font-weight:bold;">${item.price.toLocaleString('pt-BR')} GRs</div>`;
    const btn = document.createElement('button');
    if (owned) {
      btn.className = item.category === 'sound' ? 'btn-sec' : (equipped ? 'btn-danger-sm' : 'btn-sec');
      btn.textContent = item.category === 'sound' ? 'Na Soundboard ✓' : (equipped ? 'Desequipar' : 'Equipar');
      if (item.category !== 'sound') btn.onclick = () => socket.emit('shop:equip', { itemId: item.id, category: item.category });
    } else {
      btn.className = 'btn-neon';
      btn.textContent = 'Comprar';
      btn.onclick = () => socket.emit('shop:buy', { itemId: item.id });
    }
    card.appendChild(btn);
    grid.appendChild(card);
  });
}

// === ADMINISTRAÇÃO DO SERVIDOR (CARGOS, EXPULSAR, BANIR, GERAL) ===
document.getElementById('btn-server-settings').onclick = () => { renderServerSettings(); document.getElementById('server-settings-modal').classList.remove('hidden'); };
function renderServerSettings() {
  const srv = servers.find(s => s.id === activeServerId);
  if (!srv) return;
  document.getElementById('edit-srv-name').value = srv.name;

  const rList = document.getElementById('srv-roles-list'); rList.innerHTML = '';
  if (!selectedRoleId || !srv.roles.find(r => r.id === selectedRoleId)) selectedRoleId = srv.roles[0]?.id;
  srv.roles.forEach(r => {
    const b = document.createElement('button'); b.className = `role-pill-btn ${selectedRoleId === r.id ? 'active' : ''}`;
    b.style.color = r.color; b.textContent = r.name;
    b.onclick = () => { selectedRoleId = r.id; renderServerSettings(); };
    rList.appendChild(b);
  });
  const role = srv.roles.find(r => r.id === selectedRoleId);
  if (role) {
    document.getElementById('edit-role-name').value = role.name;
    document.getElementById('edit-role-name').disabled = role.id === 'role-everyone';
    document.getElementById('edit-role-color').value = role.color || '#00f0ff';
    document.getElementById('edit-role-separate').checked = !!role.separate;
    const pb = document.getElementById('edit-role-perms'); pb.innerHTML = '';
    Object.entries(PERM_LABELS).forEach(([k, lbl]) => {
      pb.innerHTML += `<label class="checkbox-row"><input type="checkbox" value="${k}" ${role.permissions.includes(k) ? 'checked' : ''}/> ${lbl}</label>`;
    });
  }

  // Membros com Cargos + Expulsar + Banir
  const ml = document.getElementById('srv-members-manage-list'); ml.innerHTML = '';
  Object.keys(srv.members || {}).forEach(uname => {
    const row = document.createElement('div'); row.className = 'member-manage-row';
    const top = document.createElement('div');
    top.style.display = 'flex'; top.style.justifyContent = 'space-between'; top.style.alignItems = 'center';
    top.innerHTML = `<strong>${profiles[uname]?.displayName || uname} (@${uname}) ${srv.owner === uname ? '👑 Dono' : ''}</strong>`;
    if (uname !== srv.owner && uname !== myUser?.username) {
      const act = document.createElement('div');
      act.style.display = 'flex'; act.style.gap = '6px';
      const kick = document.createElement('button');
      kick.className = 'btn-sec'; kick.textContent = '👢 Expulsar';
      kick.onclick = () => openConfirmModal('Expulsar Membro', `Expulsar @${uname} de ${srv.name}?`, () => socket.emit('member:kick', { serverId: srv.id, targetUsername: uname }));
      const ban = document.createElement('button');
      ban.className = 'btn-danger-sm'; ban.textContent = '🔨 Banir';
      ban.onclick = () => openConfirmModal('Banir Membro', `Banir @${uname} permanentemente?`, () => socket.emit('member:ban', { serverId: srv.id, targetUsername: uname }));
      act.append(kick, ban);
      top.appendChild(act);
    }

    const tags = document.createElement('div'); tags.className = 'role-tags-row';
    srv.roles.filter(r => r.id !== 'role-everyone').forEach(r => {
      const has = (srv.members[uname] || []).includes(r.id);
      const chip = document.createElement('button'); chip.className = 'role-toggle-chip';
      if (has) { chip.style.background = r.color; chip.style.color = '#000'; chip.style.fontWeight = 'bold'; }
      chip.textContent = (has ? '✓ ' : '+ ') + r.name;
      chip.onclick = () => socket.emit('member:toggle-role', { serverId: srv.id, targetUsername: uname, roleId: r.id });
      tags.appendChild(chip);
    });
    row.append(top, tags);
    ml.appendChild(row);
  });

  // Banimentos
  const bl = document.getElementById('srv-bans-list'); bl.innerHTML = '';
  if (!(srv.bans || []).length) bl.innerHTML = '<div class="small-muted">Nenhum usuário banido.</div>';
  (srv.bans || []).forEach(uname => {
    const r = document.createElement('div'); r.className = 'member-manage-row';
    r.style.flexDirection = 'row'; r.style.justifyContent = 'space-between'; r.style.alignItems = 'center';
    r.innerHTML = `<span>🔨 @${uname}</span><button class="btn-sec">Desbanir</button>`;
    r.querySelector('button').onclick = () => socket.emit('member:unban', { serverId: srv.id, targetUsername: uname });
    bl.appendChild(r);
  });

  document.getElementById('srv-audit-list').innerHTML = (srv.auditLog || []).map(a => `<div class="member-manage-row"><strong>${a.actor}</strong>: ${a.action} <span class="small-muted">${a.timestamp}</span></div>`).join('');
  document.getElementById('srv-reports-list').innerHTML = reports.map(r => `<div class="member-manage-row"><strong>🚨 ${r.category}</strong> — Alvo: @${r.target} (por @${r.reporter})<div>${escapeHtml(r.reason)}</div><div class="small-muted">${escapeHtml(r.messageContent)} • ${r.timestamp}</div></div>`).join('');
}

document.getElementById('btn-new-role').onclick = () => socket.emit('role:create', { serverId: activeServerId, name: 'Novo Cargo', color: '#00f0ff', separate: true, permissions: ['SEND_MESSAGES', 'CONNECT_VOICE'] });
document.getElementById('btn-save-role').onclick = () => socket.emit('role:update', { serverId: activeServerId, roleId: selectedRoleId, name: document.getElementById('edit-role-name').value, color: document.getElementById('edit-role-color').value, separate: document.getElementById('edit-role-separate').checked, permissions: Array.from(document.querySelectorAll('#edit-role-perms input:checked')).map(i => i.value) });
document.getElementById('btn-delete-role').onclick = () => openConfirmModal('Excluir Cargo', 'Deseja excluir este cargo?', () => socket.emit('role:delete', { serverId: activeServerId, roleId: selectedRoleId }));
document.getElementById('btn-save-srv-name').onclick = () => socket.emit('server:update', { serverId: activeServerId, name: document.getElementById('edit-srv-name').value });
document.getElementById('btn-delete-srv').onclick = () => openConfirmModal('Excluir Servidor', 'Tem certeza absoluta que deseja excluir este servidor?', () => {
  socket.emit('server:delete', { serverId: activeServerId });
  document.getElementById('server-settings-modal').classList.add('hidden');
});

// Criar & Editar Canais
function openCreateChannelModal(t) {
  const srv = servers.find(s => s.id === activeServerId); if (!srv) return;
  document.getElementById('new-ch-type').value = t;
  document.getElementById('new-ch-name').value = '';
  document.getElementById('new-ch-slowmode').value = '0';
  document.getElementById('new-ch-private').checked = false;
  document.getElementById('new-ch-roles-box').classList.add('hidden');
  document.getElementById('new-ch-roles-list').innerHTML = srv.roles.filter(r => r.id !== 'role-everyone').map(r => `<label class="checkbox-row"><input type="checkbox" value="${r.id}" checked/> <span style="color:${r.color}">${r.name}</span></label>`).join('');
  document.getElementById('create-channel-modal').classList.remove('hidden');
  document.getElementById('new-ch-name').focus();
}
document.getElementById('new-ch-private').onchange = (e) => document.getElementById('new-ch-roles-box').classList.toggle('hidden', !e.target.checked);
document.getElementById('btn-confirm-create-channel').onclick = () => {
  const name = document.getElementById('new-ch-name').value.trim();
  if (!name) return showToast('Digite o nome do canal.', true);
  socket.emit('channel:create', {
    serverId: activeServerId,
    name,
    type: document.getElementById('new-ch-type').value,
    slowmode: document.getElementById('new-ch-slowmode').value,
    isPrivate: document.getElementById('new-ch-private').checked,
    allowedRoles: Array.from(document.querySelectorAll('#new-ch-roles-list input:checked')).map(i => i.value)
  });
  document.getElementById('create-channel-modal').classList.add('hidden');
};

function openEditChannelModal(ch) {
  const srv = servers.find(s => s.id === activeServerId); if (!srv) return;
  editingChannelId = ch.id;
  document.getElementById('edit-ch-name').value = ch.name;
  document.getElementById('edit-ch-slowmode').value = ch.slowmode || 0;
  document.getElementById('edit-ch-private').checked = !!ch.isPrivate;
  document.getElementById('edit-ch-roles-box').classList.toggle('hidden', !ch.isPrivate);
  document.getElementById('edit-ch-roles-list').innerHTML = srv.roles.filter(r => r.id !== 'role-everyone').map(r => `<label class="checkbox-row"><input type="checkbox" value="${r.id}" ${(ch.allowedRoles || []).includes(r.id) ? 'checked' : ''}/> <span style="color:${r.color}">${r.name}</span></label>`).join('');
  document.getElementById('edit-channel-modal').classList.remove('hidden');
}
document.getElementById('edit-ch-private').onchange = (e) => document.getElementById('edit-ch-roles-box').classList.toggle('hidden', !e.target.checked);
document.getElementById('btn-save-edit-channel').onclick = () => {
  socket.emit('channel:update', {
    serverId: activeServerId,
    channelId: editingChannelId,
    name: document.getElementById('edit-ch-name').value,
    slowmode: document.getElementById('edit-ch-slowmode').value,
    isPrivate: document.getElementById('edit-ch-private').checked,
    allowedRoles: Array.from(document.querySelectorAll('#edit-ch-roles-list input:checked')).map(i => i.value)
  });
  document.getElementById('edit-channel-modal').classList.add('hidden');
};
document.getElementById('btn-delete-edit-channel').onclick = () => {
  document.getElementById('edit-channel-modal').classList.add('hidden');
  openConfirmModal('Excluir Canal', 'Deseja realmente excluir este canal?', () => socket.emit('channel:delete', { serverId: activeServerId, channelId: editingChannelId }));
};

// Amigos e Grupos (Modal próprio)
let activeFriendTab = 'f-all';
document.querySelectorAll('[data-ftab]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-ftab]').forEach(x => x.classList.remove('active'));
  b.classList.add('active'); activeFriendTab = b.dataset.ftab; renderFriendsTab();
});
document.getElementById('btn-send-friend-req').onclick = () => {
  const t = document.getElementById('friend-username-input').value.trim();
  if (t) socket.emit('friends:add', { targetUsername: t });
  document.getElementById('friend-username-input').value = '';
};

document.getElementById('btn-confirm-create-group').onclick = () => {
  const name = document.getElementById('new-grp-name').value.trim();
  const members = Array.from(document.querySelectorAll('#new-grp-friends-list input:checked')).map(i => i.value);
  if (!name) return showToast('Digite o nome do grupo.', true);
  socket.emit('group:create', { name, members });
  document.getElementById('create-group-modal').classList.add('hidden');
};

function renderFriendsTab() {
  if (!myUser) return;
  const box = document.getElementById('friends-tab-content');
  box.innerHTML = '';
  if (activeFriendTab === 'f-all') {
    (myUser.friends || []).forEach(f => {
      const r = document.createElement('div'); r.className = 'friend-row';
      r.innerHTML = `<span>${onlineUsers.includes(f) ? '🟢' : '⚫'} ${profiles[f]?.displayName || f} (@${f})</span><button class="btn-neon">DM</button>`;
      r.querySelector('button').onclick = () => {
        activeChannelId = ['dm', ...[myUser.username, f].sort()].join(':');
        document.getElementById('friends-panel').classList.add('hidden');
        document.getElementById('chat-panel').classList.remove('hidden');
        document.getElementById('current-channel-title').textContent = `@ ${profiles[f]?.displayName || f}`;
        socket.emit('dm:open', { channelId: activeChannelId });
      };
      box.appendChild(r);
    });
  } else if (activeFriendTab === 'f-pending') {
    (myUser.requests || []).forEach(u => {
      const r = document.createElement('div'); r.className = 'friend-row';
      r.innerHTML = `<span>${u}</span><button class="btn-neon">Aceitar</button>`;
      r.querySelector('button').onclick = () => socket.emit('friends:accept', { fromUsername: u });
      box.appendChild(r);
    });
  } else if (activeFriendTab === 'f-blocked') {
    (myUser.blocked || []).forEach(u => {
      const r = document.createElement('div'); r.className = 'friend-row';
      r.innerHTML = `<span>🚫 ${u}</span><button class="btn-sec">Desbloquear</button>`;
      r.querySelector('button').onclick = () => socket.emit('user:toggle-block', { targetUsername: u });
      box.appendChild(r);
    });
  } else if (activeFriendTab === 'f-groups') {
    const createBtn = document.createElement('button'); createBtn.className = 'btn-neon'; createBtn.textContent = '+ Criar Grupo Privado';
    createBtn.onclick = () => {
      document.getElementById('new-grp-name').value = '';
      document.getElementById('new-grp-friends-list').innerHTML = (myUser.friends || []).length
        ? myUser.friends.map(f => `<label class="checkbox-row"><input type="checkbox" value="${f}"/> ${profiles[f]?.displayName || f} (@${f})</label>`).join('')
        : '<div class="small-muted">Adicione amigos primeiro para criar um grupo com eles.</div>';
      document.getElementById('create-group-modal').classList.remove('hidden');
    };
    box.appendChild(createBtn);
    groups.forEach(g => {
      const r = document.createElement('div'); r.className = 'friend-row';
      r.innerHTML = `<span>👥 ${g.name} (${g.members.length} membros)</span><button class="btn-sec">Abrir</button>`;
      r.querySelector('button').onclick = () => {
        activeChannelId = g.id;
        document.getElementById('friends-panel').classList.add('hidden');
        document.getElementById('chat-panel').classList.remove('hidden');
        document.getElementById('current-channel-title').textContent = `👥 ${g.name}`;
        socket.emit('dm:open', { channelId: g.id });
      };
      box.appendChild(r);
    });
  }
}

document.querySelectorAll('.close-modal').forEach(b => b.onclick = () => document.getElementById(b.dataset.target).classList.add('hidden'));
document.querySelectorAll('.tab-btn[data-tab]').forEach(b => b.onclick = () => {
  const box = b.closest('.modal-box');
  box.querySelectorAll('.tab-btn').forEach(x => x.classList.remove('active'));
  box.querySelectorAll('.tab-content').forEach(x => x.classList.add('hidden'));
  b.classList.add('active');
  box.querySelector('#' + b.dataset.tab).classList.remove('hidden');
});
