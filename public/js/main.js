// Inicialização, navegação e eventos em tempo real.

function bootApp(data) {
  const firstBoot = !S.ready;
  S.me = data.me;
  agendarSilencio();
  rememberLastId(data.me.id);
  // reconexão: quem tinha sido buscado à parte continua na tela enquanto a versão nova não chega
  const buscados = Object.keys(S.profiles).filter(id => !data.profiles[id]);
  const ficam = buscados.length <= 200 ? buscados : [];
  S.profiles = { ...Object.fromEntries(ficam.map(id => [id, S.profiles[id]])), ...data.profiles };
  perfis.semConta.clear();
  if (ficam.length) { ficam.forEach(id => perfis.fila.add(id)); perfis.timer ||= setTimeout(buscarPerfis, 300); }
  S.servers = data.servers;
  S.groups = data.groups;
  S.shop = data.shop;
  applyCatalogStyles();
  S.permissions = data.permissions;
  S.games = data.games;
  S.fileLimitMB = data.me.fileLimitMB || data.fileLimitMB || 500;
  S.release = data.release || '';
  // sistema de atualização: guarda a versão com que esta tela foi carregada
  if (!S.loadedVersion) S.loadedVersion = data.appVersion;
  else if (data.appVersion !== S.loadedVersion) updateAvailable();
  S.apps = data.apps;
  desenharAtualizacao();
  if (firstBoot) setTimeout(avisarNovidades, 1500);
  S.announcement = data.announcement;
  renderAnnouncement();
  lembrarBackup(data.lembreteBackup);
  setTimeout(ligarIaDoPc, 1500); // só faz algo no NiteGR.exe de quem ligou a chave
  S.pendencias = data.pendencias || null;
  (data.notices || []).forEach(showNotice);
  S.voiceStates = data.voiceStates || {};
  S.muralNovo = !!data.muralNovo;
  const naoLidasAntes = S.unread;
  if (data.naoLidas) S.unread = new Map(data.naoLidas.map(({ channelId, ...u }) => [channelId, u]));
  S.iceServers = data.voice?.iceServers || null;
  refreshIceServers();
  buscarProximos();
  buscarPergunta();
  S.ready = true;
  $('#auth').classList.add('hidden');
  document.documentElement.classList.remove('abrindo');
  $('#app').classList.remove('hidden');
  hideConnBanner();
  applyAppearance();
  if (firstBoot) {
    const last = safeJson('dgr_last_view', null);
    if (last?.serverId && S.servers.find(s => s.id === last.serverId)) openServer(last.serverId);
    else goHome();
    if (!usarLinkRecebido()) maybeWelcome();
  } else {
    // reconexão: mantém onde a pessoa estava e recarrega o canal aberto
    if (data.naoLidas) avisarPerdidas(naoLidasAntes);
    const canal = S.activeChannelId, antiga = S.channelCache.get(canal);
    S.channelCache.clear();
    if (S.activeServerId && !activeServer()) goHome();
    else if (canal && !channelContextInfo(canal)) openServer(S.activeServerId); // o canal foi apagado durante a queda
    else if (canal) {
      if (antiga) S.channelCache.set(canal, antiga); // com a lista antiga, openChannel junta o que chegou sem tirar a pessoa do lugar
      openChannel(canal, { force: true });
    }
    renderAll();
    offerVoiceRejoin();
  }
  if (S.ausente) rpc('presence:idle', { idle: true }, { silent: true }); // o servidor esquece quem estava ausente quando a conexão cai
  if (myOutbox().length) setTimeout(flushOutbox, 400);
  if (S.me.password.mode === 'temp' && S.me.password.expiresAt - Date.now() < 2 * 86400000) {
    toast(`Sua senha temporária vence ${fmtRelative(S.me.password.expiresAt)}. Troque em Configurações › Conta e segurança.`, 'error');
  }
}

// O que chegou durante a queda não passou por onMessageNew: um som e um aviso só, com o total.
function avisarPerdidas(antes) {
  const merece = (canal, u) => novidades(canal, u)[canal.startsWith('gdm-') ? 'count' : 'mention'];
  let n = 0;
  for (const [canal, u] of S.unread) {
    const aberto = canal === S.activeChannelId; // o que ele já tinha de novo está em foraDaTela
    const novas = Math.max(0, merece(canal, u) - (aberto ? foraDaTela : antes.has(canal) ? merece(canal, antes.get(canal)) : 0));
    if (aberto && !lendoAgora()) foraDaTela += novas;
    n += novas;
  }
  pintarTitulo();
  if (!n || lendoAgora() || S.me.status === 'dnd') return;
  audioEngine.playTone('mention');
  desktopNotify('NiteGR', n === 1 ? 'Chegou uma mensagem enquanto a conexão estava fora.' : `Chegaram ${n} mensagens enquanto a conexão estava fora.`);
}

// Primeira vez no app: mostra o número e pergunta uma coisa só, o que a pessoa quer fazer agora.
function maybeWelcome() {
  if (safeGet(`dgr_welcomed_${S.me.id}`)) return;
  safeSet(`dgr_welcomed_${S.me.id}`, '1');
  // quem chegou por um link já tem com quem falar: perguntar "por onde começar" só atrapalha
  if (S.me.friends.length || S.me.outgoing.length || S.servers.some(s => s.id !== 'srv-geral')) return;
  const m = openModal({
    title: `Boas-vindas, ${S.me.displayName}`,
    body: `<div class="welcome">
      <div class="id-card compact"><span class="id-label">Seu número</span><span class="id-number">#${esc(S.me.id)}</span><button class="btn sm" data-copiar>${icon('copy', 15)} Copiar</button></div>
      <p class="muted">Aqui ninguém precisa de e-mail nem de @. É por esse número que seus amigos te encontram.</p>
      <h3>O que você quer fazer primeiro?</h3>
      <div class="escolhas">
        <button class="escolha" data-ir="amigo">${icon('user-plus', 22)}<span><b>Adicionar um amigo</b><small>Com o número dele</small></span></button>
        <button class="escolha" data-ir="servidor">${icon('house', 22)}<span><b>Criar um servidor</b><small>Um lugar para a sua turma</small></span></button>
        <button class="escolha" data-ir="convite">${icon('link', 22)}<span><b>Usar um convite</b><small>Alguém já me mandou um link</small></span></button>
      </div></div>`,
    actions: [{ label: 'Só dar uma olhada' }]
  });
  setTimeout(() => m.el.querySelector('[data-ir]').focus(), 60);
  m.el.querySelector('[data-copiar]').onclick = () => copyText(`#${S.me.id}`, 'Número copiado.');
  const ir = { amigo: () => addFriendDialog(), servidor: () => createServerDialog(), convite: () => joinServerDialog() };
  m.el.querySelectorAll('[data-ir]').forEach(b => b.onclick = () => { m.close(); ir[b.dataset.ir](); });
}

// Depois da primeira mensagem ou do primeiro amigo, explica para que servem os avisos. A pergunta
// do navegador só vem se a pessoa quiser: recusada uma vez, ele não deixa perguntar de novo.
function pedirAvisos() {
  // no celular o navegador só avisa por service worker, que o app não tem: não prometer o que não chega
  if (matchMedia('(pointer: coarse)').matches || !('Notification' in window) || Notification.permission !== 'default' || !notifyOn() || safeGet('dgr_avisos_pedidos') || $('#avisos-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'avisos-bar';
  bar.className = 'announce-bar';
  bar.innerHTML = `${icon('bell', 16)}<span>Quer um aviso na tela quando te responderem?</span><button class="btn sm primary" id="avisos-sim">Quero</button><button class="ghost-icon xs" id="avisos-nao" title="Agora não">${icon('x', 14)}</button>`;
  $('.main').prepend(bar);
  const fim = () => { safeSet('dgr_avisos_pedidos', '1'); bar.remove(); };
  $('#avisos-nao').onclick = fim;
  $('#avisos-sim').onclick = () => { fim(); Promise.resolve(Notification.requestPermission()).catch(() => {}); };
}

// ---------------- links de convite (/?convite=código) e de amizade (/?amigo=número) ----------------
function lerLink(url) {
  try {
    const u = new URL(url, location.href);
    if (u.origin !== new URL(S.serverUrl).origin && u.origin !== location.origin) return null;
    const [, tipo, valor] = u.pathname.match(/^\/(convite|amigo)\/([\w-]+)\/?$/) || [];
    if (tipo) u.searchParams.set(tipo, valor);
    const convite = (u.searchParams.get('convite') || '').replace(/[^\w-]/g, '').slice(0, 40);
    const amigo = (u.searchParams.get('amigo') || '').replace(/\D/g, '').slice(0, 9);
    return convite ? { convite } : amigo ? { amigo } : null;
  } catch { return null; }
}
// Fica guardado até a pessoa entrar ou criar a conta; o endereço volta a ficar limpo.
function guardarLinkRecebido() {
  const link = lerLink(location.href);
  if (!link) return;
  try { sessionStorage.setItem('dgr_link', JSON.stringify(link)); } catch {}
  history.replaceState(null, '', location.pathname);
}
function linkRecebido() { try { return JSON.parse(sessionStorage.getItem('dgr_link') || 'null'); } catch { return null; } }
function usarLinkRecebido() {
  const link = linkRecebido();
  if (!link) return false;
  S.veioPorLink = true;
  try { sessionStorage.removeItem('dgr_link'); } catch {}
  abrirLink(link);
  return true;
}
async function abrirLink({ convite, amigo }) {
  if (convite) {
    // quem já é membro vai direto para o servidor
    const r = await rpc('invite:info', { code: convite }, { silent: true });
    if (!r.ok || !r.joined) return joinServerDialog(convite);
    toast('Você já está neste servidor.');
    return openServer(r.serverId);
  }
  if (amigo === S.me.id) return toast('Esse link é seu. Mande para um amigo.');
  addFriendDialog(amigo);
}

// ---------------- navegação ----------------
function saveLastView() {
  safeJsonSet('dgr_last_view', { serverId: S.activeServerId });
  safeJsonSet('dgr_last_channels', S.lastChannelByServer);
}

function showView(name) {
  const tela = $(`#view-${name}`);
  if (tela.classList.contains('hidden')) { tela.classList.add('entrando'); setTimeout(() => tela.classList.remove('entrando'), 700); }
  ['chat', 'home', 'shop', 'gr', 'admin'].forEach(v => $(`#view-${v}`).classList.toggle('hidden', v !== name));
}

function goHome(tab) {
  S.view = 'home';
  S.activeServerId = null;
  S.activeChannelId = null;
  if (tab) S.homeTab = tab;
  S.panel = null;
  saveLastView();
  leaveChannelRoom();
  renderAll();
}

// Em tela estreita o painel cobre a conversa: ali ele só abre quando a pessoa pede.
const narrowScreen = () => innerWidth <= 960;
const defaultServerPanel = () => (narrowScreen() || safeGet('dgr_members_panel') === '0' ? null : 'members');

function openServer(serverId) {
  const srv = S.servers.find(s => s.id === serverId);
  if (!srv) return goHome();
  S.view = 'server';
  S.activeServerId = serverId;
  S.panel = defaultServerPanel();
  saveLastView();
  const remembered = srv.channels.find(c => c.id === S.lastChannelByServer[serverId] && c.type !== 'voice');
  const first = remembered || srv.channels.find(c => c.type !== 'voice');
  if (first) openChannel(first.id);
  else { S.activeChannelId = null; renderAll(); }
}

function openShop() { S.view = 'shop'; S.activeServerId = null; S.activeChannelId = null; S.panel = null; leaveChannelRoom(); renderAll(); }
function openGR() { S.view = 'gr'; S.activeServerId = null; S.activeChannelId = null; S.panel = null; leaveChannelRoom(); renderAll(); }
function openAdmin() { if (!S.me?.isPlatformAdmin) return; S.view = 'admin'; S.activeServerId = null; S.activeChannelId = null; S.panel = null; leaveChannelRoom(); renderAll(); }

// background = chamada por evento do servidor, não por clique de quem está usando
function renderAll({ background = false } = {}) {
  if (!S.ready) return;
  renderRail();
  renderSidebar();
  renderTopbar();
  renderMeBar();
  renderVoicePanel();
  if (S.view === 'shop') { showView('shop'); renderShop(); }
  else if (S.view === 'gr') { showView('gr'); renderGR(); }
  else if (S.view === 'admin') {
    showView('admin');
    // um evento qualquer não pode apagar o que a equipe está digitando no painel
    if (!background || !$('#adm-body')?.childElementCount) renderAdmin();
  }
  else if (S.activeChannelId) { showView('chat'); renderComposerState(); }
  else if (S.view === 'home') { showView('home'); renderHome(); }
  else { showView('home'); $('#view-home').innerHTML = emptyState('hash', 'Nenhum canal por aqui', 'Crie um canal de texto nas opções do servidor.'); }
  renderSidePanel();
  renderStage();
}

function emptyState(ic, title, text, action = '') {
  return `<div class="empty">${DESENHOS[{ users: 'gato', clock: 'cafe' }[ic] || 'planta']}<h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>${action}</div>`;
}

// ---------------- barra de servidores ----------------
function serverUnread(serverId) {
  let count = 0, mention = 0;
  for (const [cid, { serverId: srv }] of S.unread) if (srv === serverId) { const u = novidades(cid); count += u.count; mention += u.mention; }
  return { count, mention };
}
function homeBadge() {
  let n = (S.me?.incoming || []).length;
  for (const [cid, u] of S.unread) if (!u.serverId) n += novidades(cid).count;
  return n;
}

let servidorNaBarra = null; // o último que a barra rolou para mostrar
function renderRail() {
  $('#rail-home').classList.toggle('active', S.view === 'home');
  $('#rail-shop').classList.toggle('active', S.view === 'shop');
  $('#rail-gr').classList.toggle('active', S.view === 'gr');
  $('#rail-admin').classList.toggle('hidden', !S.me.isPlatformAdmin);
  $('#rail-admin').classList.toggle('active', S.view === 'admin');
  pintarTitulo();
  $('#rail-admin').querySelector('.pill-badge')?.remove();
  $('#rail-admin').insertAdjacentHTML('beforeend', seloAdm());
  const hb = homeBadge();
  $('#rail-home').querySelector('.pill-badge')?.remove();
  if (hb) $('#rail-home').insertAdjacentHTML('beforeend', `<span class="pill-badge">${hb > 99 ? '99+' : hb}</span>`);
  pintar($('#rail-servers'), S.servers.map(s => {
    const u = serverUnread(s.id);
    const inVoice = voice.channelId && s.channels.some(c => c.id === voice.channelId);
    return `<button class="rail-srv ${S.activeServerId === s.id ? 'active' : ''} ${u.count ? 'unread' : ''} ${silencioDe(s.id) ? 'silenciado' : ''}" data-server="${esc(s.id)}" style="--tint:${tintFor(s.id)}" title="${esc(s.name)}" ${S.activeServerId === s.id ? 'aria-current="true"' : ''}>
      ${s.icon ? `<img src="${esc(asset(s.icon))}" alt="" loading="lazy" decoding="async" />` : `<span class="rail-ini">${esc(initials(s.name))}</span>`}
      <span class="rail-name">${esc(s.name)}</span>
      ${silencioDe(s.id) ? icon('bell-off', 13, 'mudo') : ''}
      ${u.mention ? `<span class="pill-badge">${u.mention}</span>` : ''}
      ${inVoice ? `<span class="rail-voice">${icon('volume-2', 11)}</span>` : ''}
    </button>`;
  }).join(''));
  if (servidorNaBarra === S.activeServerId) return;
  servidorNaBarra = S.activeServerId;
  $('#rail-servers .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ---------------- barra lateral ----------------
function renderSidebar() {
  if (S.view === 'server' && activeServer()) return renderServerSidebar();
  const head = $('#side-head');
  head.className = 'side-head';
  pintar(head, `<button class="search-fake" data-act="quick-switch" title="Buscar conversa, servidor ou ação">${icon('search', 15)}<span>Encontrar conversa</span><kbd>Ctrl K</kbd></button>`);
  const dmRows = (S.me.dms || []).filter(conhece).map(id => {
    const cid = dmChannelId(id);
    const u = novidades(cid), mudo = silencioDe(cid);
    return `<div class="side-item dm ${S.activeChannelId === cid ? 'active' : ''} ${u.count ? 'unread' : ''} ${mudo ? 'silenciado' : ''} ${nameplateClass(id)}" data-open-dm="${esc(id)}">
      ${avatarHtml(id, 32, { status: true })}
      <div class="side-item-text"><span class="side-name">${esc(prof(id).displayName)}</span>${prof(id).customStatus ? `<span class="side-sub">${esc(prof(id).customStatus)}</span>` : ''}</div>
      ${mudo ? icon('bell-off', 14, 'mudo') : ''}
      ${u.count ? `<span class="pill-badge">${u.count}</span>` : `<button class="ghost-icon xs hover-only" data-close-dm="${esc(id)}" title="Fechar conversa">${icon('x', 14)}</button>`}
    </div>`;
  }).join('');
  const groupRows = S.groups.filter(g => !g.ia).map(g => {
    const u = novidades(g.id), mudo = silencioDe(g.id);
    return `<div class="side-item dm ${S.activeChannelId === g.id ? 'active' : ''} ${u.count ? 'unread' : ''} ${mudo ? 'silenciado' : ''}" data-open-group="${esc(g.id)}">
      <div class="avatar group" style="--s:32px;--tint:${tintFor(g.id)}">${icon('users', 16)}</div>
      <div class="side-item-text"><span class="side-name">${esc(g.name)}</span><span class="side-sub">${g.members.length} pessoas</span></div>
      ${mudo ? icon('bell-off', 14, 'mudo') : ''}
      ${u.count ? `<span class="pill-badge">${u.count}</span>` : ''}
    </div>`;
  }).join('');
  const incoming = (S.me.incoming || []).length;
  const pode = S.me.friends.length > 0;
  pintar($('#side-body'), `
    <div class="side-item nav ${S.view === 'home' && !S.activeChannelId ? 'active' : ''}" data-act="home">${icon('users', 19)}<span>Amigos</span>${incoming ? `<span class="pill-badge">${incoming}</span>` : ''}</div>
    ${linhaDoAssistente()}
    ${document.documentElement.classList.contains('iphone') ? esperandoHtml() : ''}
    <div class="side-section"><span>Conversas</span>${pode ? `<button class="ghost-icon xs" data-act="new-group" title="Criar grupo">${icon('plus', 15)}</button>` : ''}</div>
    ${dmRows || groupRows ? groupRows + dmRows : `<p class="side-empty">${pode ? 'Suas conversas aparecem aqui. Escolha um amigo na lista e mande um oi.' : 'Suas conversas aparecem aqui assim que você adicionar alguém.'}</p>`}`);
  tornarTeclavel($('#side-body'));
}

// Linhas clicáveis entram na ordem do Tab, abrem com Enter ou Espaço, e as setas andam entre elas.
const LINHAS = '.side-item, .voice-user, .member, .activity-card';
function tornarTeclavel(raiz) {
  raiz.querySelectorAll(LINHAS).forEach(el => {
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    if (el.classList.contains('active')) el.setAttribute('aria-current', 'true');
  });
}
document.addEventListener('keydown', (e) => {
  const el = e.target;
  if (!el.matches?.(LINHAS)) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return el.click(); }
  const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!passo) return;
  const linhas = $$(LINHAS, el.closest('.side-body, .panel-scroll, .home-aside') || undefined);
  e.preventDefault();
  linhas[linhas.indexOf(el) + passo]?.focus();
});

function channelIcon(ch) {
  if (ch.type === 'voice') return 'volume-2';
  if (ch.type === 'announcement') return 'megaphone';
  return ch.isPrivate ? 'lock' : 'hash';
}

function renderServerSidebar() {
  const srv = activeServer();
  const head = $('#side-head');
  head.className = 'side-head server';
  head.parentElement.style.setProperty('--srv', tintFor(srv.id));
  pintar(head, `<button class="srv-title" data-act="server-menu"><span>${esc(srv.name)}</span>${icon('chevron-down', 16)}</button>`);
  const manage = canI('MANAGE_CHANNELS', srv);
  const text = srv.channels.filter(c => c.type !== 'voice');
  const voiceCh = srv.channels.filter(c => c.type === 'voice');
  const row = (ch) => {
    const u = novidades(ch.id), mudo = silencioDe(ch.id);
    const isVoice = ch.type === 'voice';
    const active = isVoice ? voice.channelId === ch.id : S.activeChannelId === ch.id;
    const users = isVoice ? (S.voiceStates[ch.id] || []) : [];
    return `<div class="side-item ch ${active ? 'active' : ''} ${u.count ? 'unread' : ''} ${mudo ? 'silenciado' : ''}" data-channel-open="${esc(ch.id)}">
        ${icon(channelIcon(ch), 17)}<span class="side-name">${esc(ch.name)}</span>
        ${ch.isPrivate && ch.type !== 'text' ? icon('lock', 12, 'dim') : ''}
        ${mudo ? icon('bell-off', 14, 'mudo') : ''}
        ${u.mention ? `<span class="pill-badge">${u.mention}</span>` : ''}
        ${manage ? `<button class="ghost-icon xs hover-only" data-edit-channel="${esc(ch.id)}" title="Editar canal">${icon('settings', 14)}</button>` : ''}
      </div>
      ${users.length ? `<div class="voice-users">${users.map(v => `
        <div class="voice-user" data-user="${esc(v.uid)}" data-voice-user="${esc(v.uid)}">
          ${avatarHtml(v.uid, 22)}<span>${esc(prof(v.uid).displayName)}</span>
          ${v.streaming ? '<span class="live">AO VIVO</span>' : ''}${v.camera ? icon('video', 13, 'dim') : ''}
          ${v.deafened ? icon('headphone-off', 13, 'dim') : v.muted ? icon('mic-off', 13, 'dim') : ''}
        </div>`).join('')}</div>` : ''}`;
  };
  const section = (title, list, type) => `<div class="side-section"><span>${title}</span>${manage ? `<button class="ghost-icon xs" data-create-channel="${type}" title="Criar canal">${icon('plus', 15)}</button>` : ''}</div>${list.map(row).join('')}`;
  const equipe = srv.id === 'srv-geral' ? `<button class="side-equipe" data-act="support">${icon('hand', 19)}<span><b>Falar com a equipe</b><small>Só você e a equipe veem</small></span></button>${muralBotao()}` : '';
  pintar($('#side-body'), equipe + section('Canais de texto', text, 'text') + section('Salas de voz', voiceCh, 'voice'));
  tornarTeclavel($('#side-body'));
}

// ---------------- barra superior ----------------
function renderTopbar() {
  const bar = $('#topbar');
  const btn = (act, ic, title, active = false, dica = title) => `<button class="ghost-icon ${active ? 'on' : ''}" data-act="${act}" title="${dica}" aria-label="${title}">${icon(ic, 19)}</button>`;
  const buscar = () => btn('search', 'search', 'Buscar', S.panel === 'search', 'Buscar (Ctrl F)');
  const mobileBtn = '<button id="btn-mobile-menu" data-act="mobile-menu" aria-label="Abrir canais" title="Canais">☰</button>';
  const sino = () => { const mudo = canalSilenciado(S.activeChannelId, findChannel(S.activeChannelId)?.srv.id); return btn('sino', mudo ? 'bell-off' : 'bell', mudo ? 'Silenciado' : 'Silenciar', mudo); };
  const withMenu = (html) => mobileBtn + html;
  if (S.view === 'shop') { pintar(bar, withMenu(`<div class="tb-title">${icon('shopping-bag', 20)}<h1>Loja</h1></div><div class="tb-actions"><span class="wallet">${icon('gem', 15)}${fmtNum(S.me.points)}</span></div>`)); return; }
  if (S.view === 'admin') { pintar(bar, withMenu(`<div class="tb-title">${icon('diamond', 20)}<h1>Painel ADM</h1><span class="tb-topic">Só a equipe ADM do NiteGR vê esta área</span></div>`)); return; }
  if (S.view === 'gr') { pintar(bar, withMenu(`<div class="tb-title">${icon('gem', 20)}<h1>Planos GR</h1></div><div class="tb-actions"><span class="wallet">${icon('gem', 15)}${fmtNum(S.me.points)}</span></div>`)); return; }
  const cid = S.activeChannelId;
  if (!cid) {
    if (S.view === 'home') {
      const tabs = [['online', 'Online'], ['all', 'Todos'], ['pending', 'Pendentes'], ['blocked', 'Bloqueados']];
      const pending = (S.me.incoming || []).length;
      pintar(bar, withMenu(`<div class="tb-title">${icon('users', 20)}<h1>Amigos</h1></div>
        <nav class="tabs" aria-label="Filtrar amigos">${tabs.map(([k, l]) => `<button class="tab ${S.homeTab === k ? 'active' : ''}" data-home-tab="${k}" aria-pressed="${S.homeTab === k}">${l}${k === 'pending' && pending ? ` <span class="pill-badge">${pending}</span>` : ''}</button>`).join('')}
        <button class="btn primary sm" data-act="add-friend">${icon('user-plus', 15)} Adicionar amigo</button></nav>`));
    } else pintar(bar, mobileBtn);
    return;
  }
  if (cid.startsWith('dm:')) {
    const other = dmOther(cid);
    pintar(bar, withMenu(`<div class="tb-title">${avatarHtml(other, 26, { status: true })}<h1 data-user="${esc(other)}">${esc(prof(other).displayName)}</h1><span class="tb-id">#${esc(other)}</span></div>
      <div class="tb-actions">${S.me.friends.includes(other) ? btn('call', 'phone', 'Ligar') : ''}${btn('pins', 'pin', 'Mensagens fixadas', S.panel === 'pins')}${buscar()}${sino()}${btn('dm-profile', 'circle-user-round', 'Perfil', S.panel === 'profile')}</div>`));
    return;
  }
  if (cid.startsWith('gdm-')) {
    const g = S.groups.find(x => x.id === cid);
    pintar(bar, withMenu(g?.ia ? `<div class="tb-title">${icon('sparkles', 20)}<h1>Assistente</h1><span class="bot-tag">IA</span></div>
      <div class="tb-actions">${buscar()}${sino()}${btn('group-menu', 'ellipsis', 'Opções')}</div>` : `<div class="tb-title">${icon('users', 20)}<h1>${esc(g?.name || 'Grupo')}</h1></div>
      <div class="tb-actions">${btn('pins', 'pin', 'Mensagens fixadas', S.panel === 'pins')}${buscar()}${sino()}${btn('group-menu', 'ellipsis', 'Opções do grupo')}${btn('members', 'users', 'Membros', S.panel === 'members')}</div>`));
    return;
  }
  const found = findChannel(cid);
  if (!found) { pintar(bar, mobileBtn); return; }
  pintar(bar, withMenu(`<div class="tb-title">${icon(channelIcon(found.ch), 20)}<h1>${esc(found.ch.name)}</h1>${found.ch.topic ? `<span class="tb-topic">${esc(found.ch.topic)}</span>` : ''}${found.ch.slowmode ? `<span class="tb-chip" title="Modo lento">${icon('timer', 13)} ${found.ch.slowmode}s</span>` : ''}</div>
    <div class="tb-actions">${found.srv.id === 'srv-geral' ? '' : btn('invite', 'user-plus', 'Convidar pessoas')}${btn('pins', 'pin', 'Mensagens fixadas', S.panel === 'pins')}${buscar()}${sino()}${btn('members', 'users', 'Membros', S.panel === 'members')}</div>`));
}

// ---------------- barra do usuário ----------------
function renderMeBar() {
  const me = S.me;
  pintar($('#me-bar'), `
    <button class="me-main" data-act="status-menu" title="Mudar status">
      ${avatarHtml(me.id, 34, { status: true })}
      <span class="me-text"><span class="me-name">${esc(me.displayName)}</span><span class="me-id">#${esc(me.id)} · ${STATUS_LABEL[me.status] || ''}</span></span>
    </button>
    <button class="ghost-icon ${voice.muted ? 'danger-on' : ''}" data-act="toggle-mute" title="${voice.muted ? 'Ativar microfone' : 'Silenciar microfone'}">${icon(voice.muted ? 'mic-off' : 'mic', 18)}</button>
    <button class="ghost-icon ${voice.deafened ? 'danger-on' : ''}" data-act="toggle-deafen" title="${voice.deafened ? 'Voltar a ouvir' : 'Desativar áudio'}">${icon(voice.deafened ? 'headphone-off' : 'headphones', 18)}</button>
    <button class="ghost-icon" data-act="settings" title="Configurações e idioma">${icon('settings', 18)}</button>`);
}

function statusMenu(e) {
  const r = e.currentTarget?.getBoundingClientRect?.() || { left: 80, top: innerHeight - 200 };
  const set = (status) => rpc('profile:update', { status });
  const items = ['online', 'idle', 'dnd', 'invisible'].map(s => ({ label: STATUS_LABEL[s], icon: 'circle', fn: () => set(s) }));
  const el = openMenu(r.left, r.top - 260, [
    { html: `<div class="menu-id"><span>Seu número</span><strong>#${esc(S.me.id)}</strong></div>` },
    { label: 'Copiar meu número', icon: 'copy', fn: () => copyText(`#${S.me.id}`, 'Número copiado.') },
    '-', ...items, '-',
    { label: 'Definir status personalizado', icon: 'smile', fn: async () => { const t = await promptDialog('Status personalizado', { label: 'O que você está fazendo?', value: S.me.customStatus, maxlength: 60 }); if (t !== null) rpc('profile:update', { customStatus: t }); } },
    { label: 'Editar perfil', icon: 'pencil', fn: () => openSettings('profile') }
  ]);
  el.querySelectorAll('.menu-item').forEach((b, i) => { if (i >= 1 && i <= 4) b.querySelector('svg').outerHTML = `<i class="status-dot inline s-${['online', 'idle', 'dnd', 'invisible'][i - 1]}"></i>`; });
}

// ---------------- painel lateral direito ----------------
// Alguém entrar ou sair redesenha o painel: a rolagem e o campo em uso continuam no mesmo lugar.
function renderSidePanel() {
  const panel = $('#side-panel'), chave = `${S.panel}|${S.activeChannelId}|${chat.threadMsgId}`;
  const escondido = panel.classList.contains('hidden'), antes = $('.panel-scroll', panel), rolado = antes?.scrollTop || 0;
  const noFim = !!antes && antes.scrollHeight - rolado - antes.clientHeight < 60;
  const ativo = document.activeElement, campo = panel.contains(ativo) && ativo.matches('input, textarea, select') ? ativo : null;
  const qual = campo?.id ? `#${CSS.escape(campo.id)}` : campo?.dataset.noteFor ? `[data-note-for="${CSS.escape(campo.dataset.noteFor)}"]` : '';
  const cursor = campo && [campo.selectionStart, campo.selectionEnd];
  desenharPainelLateral();
  if (panel.classList.contains('hidden')) return;
  if (!escondido && panel._chave === chave) {
    const agora = $('.panel-scroll', panel);
    if (agora && !(S.panel === 'thread' && noFim)) agora.scrollTop = rolado;
    const novo = qual && !campo.isConnected && $(qual, panel);
    if (novo) { novo.focus({ preventScroll: true }); if (cursor[0] != null) novo.setSelectionRange(...cursor); }
  }
  panel._chave = chave;
  const raiz = document.documentElement;
  if (escondido && narrowScreen() && !raiz.classList.contains('iphone') && raiz.dataset.effects !== 'off' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    panel.animate([{ opacity: 0, transform: `translateX(${raiz.dir === 'rtl' ? -28 : 28}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
  }
}
function desenharPainelLateral() {
  const panel = $('#side-panel');
  const show = S.panel && (S.activeChannelId || S.panel === 'members') && !['shop', 'gr', 'admin'].includes(S.view);
  panel.classList.toggle('hidden', !show);
  if (!show) return;
  if (S.panel === 'members') return renderMembersPanel(panel);
  if (S.panel === 'profile' && S.activeChannelId?.startsWith('dm:')) return renderDmProfilePanel(panel, dmOther(S.activeChannelId));
  if (S.panel === 'pins') return renderPinsPanel(panel);
  if (S.panel === 'search') return renderSearchPanel(panel);
  if (S.panel === 'thread') return renderThreadPanel(panel);
  panel.classList.add('hidden');
}

function togglePanel(name) {
  S.panel = S.panel === name ? null : name;
  if (name === 'members' && S.view === 'server' && !narrowScreen()) safeSet('dgr_members_panel', S.panel ? '1' : '0');
  renderTopbar();
  renderSidePanel();
}

// ---------------- conexão ----------------
const abrindoAinda = () => document.documentElement.classList.contains('abrindo');
function showConnBanner(text, canRetry = true) {
  if (abrindoAinda()) return avisarAbrindo(text);
  let b = $('#conn-banner');
  if (!b) { b = document.createElement('div'); b.id = 'conn-banner'; b.className = 'conn-banner'; document.body.appendChild(b); }
  b.setAttribute('role', 'status');
  b.setAttribute('aria-live', 'polite');
  b.innerHTML = `${icon('loader-circle', 15, 'spin')}<span>${esc(text)}</span>` +
    (canRetry && !S.authTerminated ? '<button type="button" data-conn-retry>Tentar agora</button>' : '');
  b.querySelector('[data-conn-retry]')?.addEventListener('click', () => {
    showConnBanner('Tentando conectar…', false);
    religarAgora();
  });
  b._texto = text;
}
function hideConnBanner() { $('#conn-banner')?.remove(); }
// na tela "Abrindo suas conversas" a explicação entra no lugar do texto dela
function avisarAbrindo(texto) {
  const p = $('.abrindo-aviso p');
  if (p._texto === texto) return;
  p._texto = texto;
  p.innerHTML = `${esc(texto)} <button type="button" class="btn sm" data-tentar>Tentar agora</button> <button type="button" class="link small" data-outra>Entrar com outra conta</button>`;
  p.querySelector('[data-tentar]').onclick = (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    setTimeout(() => { b.disabled = false; }, 2000);
    if (S.socket?.connected) resumeSession(); else religarAgora();
  };
  p.querySelector('[data-outra]').onclick = async () => {
    if (!await confirmDialog('Entrar com outra conta', 'Você vai precisar do seu número e da senha para entrar de novo.', { ok: 'Continuar' })) return;
    clearToken();
    chat.drafts = {}; saveDrafts();
    location.reload();
  };
}

// Sem conexão, a faixa explica o que está acontecendo. É chamada a cada segundo até a conexão voltar.
let relogioDaQueda = null;
function pintarConexao() {
  if (S.authTerminated || S.socket?.connected) return;
  S.caiuEm ||= Date.now();
  relogioDaQueda ||= setInterval(pintarConexao, 1000);
  const fora = Date.now() - S.caiuEm, semRede = navigator.onLine === false;
  if (abrindoAinda()) {
    if (fora > 6000) avisarAbrindo(semRede ? 'Sem internet. O NiteGR abre sozinho quando a conexão voltar.' : 'O servidor está acordando. Isso pode levar até um minuto. Suas conversas continuam guardadas.');
    return;
  }
  const texto = semRede ? (S.ready ? 'Sem internet. O que você escrever fica guardado e sai quando ela voltar.' : 'Sem conexão com o servidor. Tentando de novo…')
    : fora > 15000 ? 'O servidor está demorando. Se estava parado, pode levar até um minuto.'
    : S.ready ? 'Conexão perdida. Reconectando…' : 'Conectando ao servidor…';
  if ($('#conn-banner')?._texto !== texto) showConnBanner(texto);
}
function conexaoVoltou() {
  clearInterval(relogioDaQueda);
  relogioDaQueda = null;
  S.caiuEm = 0;
  if (!S.token) hideConnBanner(); // com sessão, a faixa só sai quando a conta entrar de novo (bootApp)
}

// Junta os pedidos de desenho num quadro só. Com a janela oculta o navegador não chama o quadro,
// então nada é desenhado até ela voltar.
const renderBackground = () => renderAll({ background: true });
const renderLists = () => { renderRail(); renderSidebar(); };
const renderPresence = () => { renderLists(); renderTopbar(); renderMeBar(); renderSidePanel(); if (S.view === 'home' && !S.activeChannelId) renderHome(); };
const renderProfiles = () => { renderPresence(); if (S.activeChannelId) renderMessages(); };
// o que a conversa mostra de uma pessoa: entrar, sair e mudar de status não a redesenham
const naConversa = (p) => p && JSON.stringify([p.displayName, p.avatar, p.equipped, p.gr, p.isCreator, p.isAdmin, p.level]);
const renderPerfisNovos = () => {
  renderBackground();
  if (S.activeChannelId) renderMessages();
  if (['members', 'bans', 'reports', 'audit'].includes(srvSettings?.tab)) refreshServerSettings(srvSettings.serverId);
  const campo = $('#composer-input');
  if (document.activeElement === campo && /(^|\s)@\S*$/.test(campo.value.slice(0, campo.selectionStart))) handleAutocomplete();
};
const renderVoiceLists = () => { renderLists(); if (S.view === 'home' && !S.activeChannelId) renderHome(); };
const renderCatalog = () => { if (S.view === 'shop') renderShop(); if (S.view === 'gr') renderGR(); if (S.activeChannelId) renderMessages(); renderSidePanel(); };
const renderQueue = new Set();
function queueRender(fn = renderBackground) {
  if (!S.ready) return;
  renderQueue.add(fn);
  if (renderQueue.size > 1) return;
  requestAnimationFrame(() => {
    const fns = Array.from(renderQueue);
    renderQueue.clear();
    if (S.ready) for (const f of fns) f();
  });
}

function bindSocketEvents(sock) {
  sock.on('connect', () => {
    conexaoVoltou();
    refreshIceServers(); // renova credenciais TURN em sessões longas
    if (S.token) return resumeSession();
    if (S.ready) return;
    // a tela de entrada já está aberta: não volta para o começo nem apaga o que foi digitado
    if (abrindoAinda() || $('#auth').classList.contains('hidden')) showAuth();
    else { oferecerRestauracao(); mostrarLinkNaEntrada({ trocar: false }); }
  });
  sock.on('disconnect', (reason) => {
    soltarRpcs();
    if (!S.ready || S.authTerminated) return;
    voiceHardReset();
    if (reason === 'io client disconnect') return;
    pintarConexao();
    // O Socket.IO NÃO reconecta sozinho quando o servidor chama disconnect(true).
    if (reason === 'io server disconnect') setTimeout(() => { if (!S.authTerminated && !S.socket?.connected) S.socket?.connect(); }, 600);
  });
  sock.on('connect_error', (err) => {
    pintarConexao();
    const b = $('#conn-banner');
    if (b && err?.message) b.title = err.message;
  });
  sock.on('auth:revoked', () => { S.authTerminated = true; clearToken(); chat.drafts = {}; saveDrafts(); toast('Esta sessão foi encerrada.', 'error'); setTimeout(() => location.reload(), 800); });

  sock.on('me:update', (me) => {
    const prev = S.me;
    S.me = me;
    agendarSilencio();
    limparOrfas((prev?.dms || []).filter(id => !me.dms?.some(x => String(x) === String(id))).map(dmChannelId));
    topoAjustes();
    if (prev && prev.friends.length !== me.friends.length) buscarPergunta();
    if (!me.isPlatformAdmin && S.view === 'admin') { S.view = 'home'; renderAll(); }
    if (prev && prev.points !== me.points) $$('.wallet-amount').forEach(el => { el.textContent = fmtNum(me.points); });
    queueRender();
  });
  sock.on('profile:update', (p) => {
    const antes = naConversa(S.profiles[p.id]);
    const novo = !S.profiles[p.id];
    S.profiles[p.id] = p;
    if (p.id === S.me?.id) topoAjustes();
    if (novo) return; // ninguém na tela está esperando por esta pessoa
    queueRender(antes === naConversa(p) ? renderPresence : renderProfiles);
  });
  sock.on('wallet:update', ({ points, added, reason }) => {
    if (!S.me) return;
    S.me.points = points;
    if (reason === 'daily') return;
    $$('.wallet-amount').forEach(el => { el.textContent = fmtNum(points); });
    if (S.view === 'shop' || S.view === 'gr') renderTopbar();
  });
  sock.on('server:update', (srv) => {
    const i = S.servers.findIndex(s => s.id === srv.id);
    if (i >= 0) S.servers[i] = srv; else S.servers.push(srv);
    limparOrfas();
    if (S.activeServerId === srv.id && S.activeChannelId && !srv.channels.find(c => c.id === S.activeChannelId)) {
      toast('Você não tem mais acesso a este canal.', 'error');
      return openServer(srv.id);
    }
    queueRender();
    refreshServerSettings?.(srv.id);
  });
  sock.on('server:removed', ({ serverId }) => {
    S.servers = S.servers.filter(s => s.id !== serverId);
    for (const [cid, u] of S.unread) if (u.serverId === serverId) S.unread.delete(cid);
    if (voice.serverId === serverId) leaveVoice();
    if (S.activeServerId === serverId) goHome(); else queueRender();
  });
  sock.on('ia:pergunta', (d, responder) => { responderComOPc(d, responder).catch(() => responder({})); });
  sock.on('groups:update', (groups) => {
    S.groups = groups;
    limparOrfas();
    if (S.activeChannelId?.startsWith('gdm-') && !groups.find(g => g.id === S.activeChannelId)) goHome();
    else queueRender();
  });
  sock.on('message:new', onMessageNew);
  sock.on('message:updated', onMessageUpdated);
  sock.on('message:deleted', onMessageDeleted);
  ouvirCombinados(sock);
  sock.on('jogo:vez', onJogoVez);
  sock.on('pergunta:mudou', () => { clearTimeout(pergunta.espera); pergunta.espera = setTimeout(buscarPergunta, 600); }); // vários amigos ao mesmo tempo, um pedido só
  sock.on('typing', onTyping);
  sock.on('channel:read', onChannelRead);
  sock.on('friends:incoming', async ({ fromId }) => {
    await comPerfil(fromId);
    const p = prof(fromId);
    toast(`${p.displayName} #${fromId} quer ser seu amigo.`);
    if (S.me.status !== 'dnd') audioEngine.playTone('mention');
    desktopNotify('Pedido de amizade', `${p.displayName} #${fromId} quer ser seu amigo.`, () => goHome('pending'));
  });
  sock.on('app:notify', ({ text }) => {
    toast(text);
    desktopNotify('NiteGR', text);
  });
  sock.on('app:version', ({ version, force }) => { if (force || version !== S.loadedVersion) updateAvailable(force); });
  sock.on('support:changed', onSupportChanged);
  sock.on('ideias:novidade', onMuralNovidade);
  sock.on('app:announcement', (a) => { S.announcement = a; renderAnnouncement(); });
  sock.on('app:notice', showNotice);
  sock.on('app:backup', lembrarBackup);
  sock.on('app:ligacao', receberLigacao);
  sock.on('auth:banned', (ban) => { S.authTerminated = true; voiceHardReset(); showBanScreen(ban); });
  sock.on('admin:pendencias', aoMudarPendencias);
  sock.on('admin:novidade', aoChegarNovidade);
  sock.on('admin:flag', ({ text }) => { if (S.me?.isPlatformAdmin) toast(text, 'error'); });
  sock.on('shop:catalog', (shop) => {
    S.shop = shop;
    applyCatalogStyles();
    queueRender(renderCatalog);
  });
  sock.on('pix:update', () => {
    // pedido Pix mudou de status (pago, aprovado, recusado, expirado)
    if (typeof refreshPixOrders === 'function') refreshPixOrders();
  });
  sock.on('messages:purged', ({ uid }) => {
    for (const c of S.channelCache.values()) c.list = c.list.filter(m => m.authorId !== uid || m.isSystem);
    if (S.activeChannelId) renderMessages();
  });
  bindVoiceEvents(sock);
}

// ---------------- ações globais (delegação de cliques) ----------------
const ACTIONS = {
  'home': () => goHome(),
  'shop': () => openShop(),
  'gr': () => openGR(),
  'admin': () => openAdmin(),
  'settings': () => openSettings('profile'),
  'status-menu': (el, e) => statusMenu({ currentTarget: el }),
  'toggle-mute': () => toggleMute(),
  'toggle-deafen': () => toggleDeafen(),
  'members': () => togglePanel('members'),
  'pins': () => togglePanel('pins'),
  'search': () => togglePanel('search'),
  'dm-profile': () => togglePanel('profile'),
  'call': (el) => { closePop(); ligarPara(el.dataset.uid || dmOther(S.activeChannelId)); },
  'invite': () => inviteDialog(activeServer()),
  'server-menu': (el) => serverMenu(el),
  'add-friend': () => addFriendDialog(),
  'new-group': () => createGroupDialog(),
  assistente: () => abrirAssistente(),
  'group-menu': (el) => groupMenu(el),
  sino: (el) => menuDoSino(el),
  'quick-switch': () => quickSwitcher(),
  support: () => openSupport(),
  'new-server': (el) => createServerDialog(el.dataset.modelo),
  'join-server': () => joinServerDialog(),
  'copy-friend-link': () => copyText(linkDeAmigo(), avisoDoEndereco() ? `Link copiado. ${avisoDoEndereco()}` : 'Link copiado. Quem abrir já pode te adicionar.'),
  'share-friend-link': () => compartilharLink(`Me adiciona no NiteGR, meu número é #${S.me.id}:`, linkDeAmigo()),
  'edit-profile': () => openSettings('profile'),
  'hide-steps': () => { safeSet(`dgr_passos_${S.me.id}`, '1'); renderHome(); renderSidebar(); },
  'jogar': () => desafiarDialog(),
  'combinar': () => combinarDialog(),
  'ver-combinado': (el) => verCombinado(el),
  pergunta: () => abrirPergunta(),
  'mais-composer': (el) => maisDoCompositor(el),
  'support-server': () => openServer('srv-geral'),
  'read-rules': () => lerRegras(),
  'mural': () => openMural(),
  'musicas': () => niteMusica.abrir(),
  'accept-rules': (el) => aceitarRegras(el),
  'support-kind': (el) => openSupport({ kind: el.dataset.kind }),
  'mobile-menu': () => document.querySelector('.app')?.classList.toggle('sidebar-open')
};

function bindGlobalClicks() {
  document.addEventListener('click', (e) => {
    const t = e.target;
    const app = document.querySelector('.app');
    if (app?.classList.contains('sidebar-open') && !t.closest('.sidebar') && !t.closest('#btn-mobile-menu')) app.classList.remove('sidebar-open');
    // link de convite colado numa conversa abre aqui dentro, não no navegador
    const link = S.ready && t.closest('a[href]') && lerLink(t.closest('a[href]').href);
    if (link) { e.preventDefault(); return abrirLink(link); }
    const act = t.closest('[data-act]');
    if (act && ACTIONS[act.dataset.act]) { e.preventDefault(); return ACTIONS[act.dataset.act](act, e); }
    const srvBtn = t.closest('[data-server]');
    if (srvBtn) return openServer(srvBtn.dataset.server);
    const closeDm = t.closest('[data-close-dm]');
    if (closeDm) { e.stopPropagation(); return rpc('dm:close', { id: closeDm.dataset.closeDm }); }
    const dm = t.closest('[data-open-dm]');
    if (dm) return openDM(dm.dataset.openDm);
    const grp = t.closest('[data-open-group]');
    if (grp) { S.view = 'home'; S.activeServerId = null; return openChannel(grp.dataset.openGroup); }
    const editCh = t.closest('[data-edit-channel]');
    if (editCh) { e.stopPropagation(); return channelDialog(activeServer(), editCh.dataset.editChannel); }
    const createCh = t.closest('[data-create-channel]');
    if (createCh) return channelDialog(activeServer(), null, createCh.dataset.createChannel);
    const ch = t.closest('[data-channel-open]');
    if (ch) {
      const f = findChannel(ch.dataset.channelOpen);
      if (f?.ch.type === 'voice') return joinVoice(f.ch.id);
      return openChannel(ch.dataset.channelOpen);
    }
    const chRef = t.closest('[data-channel]');
    if (chRef) return openChannel(chRef.dataset.channel);
    const tab = t.closest('[data-home-tab]');
    if (tab) { S.homeTab = tab.dataset.homeTab; renderTopbar(); return renderHome(); }
    const user = t.closest('[data-user]');
    if (user && !t.closest('.popover') && !t.closest('[data-no-profile]')) return openProfilePopover(user.dataset.user, user.getBoundingClientRect());
    const sp = t.closest('[data-spoiler]');
    if (sp && !sp.classList.contains('revealed')) return sp.classList.add('revealed');
    const deFora = t.closest('[data-de-fora]');
    if (deFora) { deForaLiberados.add(deFora.dataset.deFora); return renderMessages(); }
    const zoom = t.closest('[data-zoom]');
    if (zoom) return abrirFoto(zoom);
    const copyCode = t.closest('[data-copy-code]');
    if (copyCode) return copyText(copyCode.closest('.code-block').querySelector('code').innerText, 'Código copiado.');
  });
  document.addEventListener('contextmenu', (e) => {
    const user = e.target.closest('[data-user]');
    if (user && !e.target.closest('.msg')) { e.preventDefault(); userContextMenu(user.dataset.user, e.clientX, e.clientY, !!e.target.closest('[data-voice-user]')); }
    if (S.ready && e.target.closest('#side-body') && menuDaLinha(e.target, e.clientX, e.clientY)) e.preventDefault();
    const srvBtn = e.target.closest('[data-server]');
    if (srvBtn) { e.preventDefault(); const s = S.servers.find(x => x.id === srvBtn.dataset.server); if (s) serverMenu(srvBtn, s, e.clientX, e.clientY); }
  });
  $('#rail-home').onclick = () => goHome();
  // a barra de servidores rola de lado; a roda de um mouse comum só vai para cima e para baixo
  const barra = $('#rail-servers');
  barra.addEventListener('wheel', (e) => {
    if (barra.scrollWidth <= barra.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    barra.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 32 : 1) * (document.documentElement.dir === 'rtl' ? -1 : 1);
  }, { passive: false });
  $('#rail-shop').onclick = () => openShop();
  $('#rail-gr').onclick = () => openGR();
  $('#rail-admin').onclick = () => openAdmin();
  $('#rail-add').onclick = () => createServerDialog();
  $('#rail-join').onclick = () => joinServerDialog();
}

// Busca geral (Ctrl+K): conversas, servidores, canais e as ações mais usadas.
function quickSwitcher() {
  const aberta = modalStack.find(x => $('#qs-input', x.el));
  if (aberta) return aberta.close(); // Ctrl+K de novo fecha
  const naoLidas = (cid) => novidades(cid).count;
  const items = [];
  const dms = [...new Set([...(S.me.dms || []), ...S.me.friends])].filter(conhece);
  for (const id of dms) items.push({ label: prof(id).displayName, sub: `#${id}`, av: id, novas: naoLidas(dmChannelId(id)), go: () => openDM(id) });
  for (const g of S.groups) items.push({ label: g.name, sub: 'grupo', ic: 'users', novas: naoLidas(g.id), go: () => { S.view = 'home'; S.activeServerId = null; openChannel(g.id); } });
  for (const s of S.servers) items.push({ label: s.name, sub: 'servidor', ic: 'server', novas: 0, go: () => openServer(s.id) });
  for (const s of S.servers) for (const c of s.channels) items.push({ canal: true, label: c.name, sub: s.name, ic: channelIcon(c), novas: naoLidas(c.id), go: () => { if (c.type === 'voice') { openServer(s.id); joinVoice(c.id); } else { S.view = 'server'; S.activeServerId = s.id; openChannel(c.id); } } });
  const acoes = [
    ['Adicionar amigo', 'user-plus', () => addFriendDialog()], ['Criar servidor', 'plus', () => createServerDialog()], ['Entrar com convite', 'link', () => joinServerDialog()],
    ['Mudar o tema', 'palette', () => openSettings('appearance')], ['Editar perfil', 'pencil', () => openSettings('profile')], ['Testar o microfone', 'mic', () => openSettings('voice')],
    ['Falar com a equipe', 'hand', () => openSupport()], ['Mural de ideias', 'sparkles', () => openMural()], ['Músicas', 'music', () => niteMusica.abrir()], ['Loja', 'shopping-bag', () => openShop()], ['Planos GR', 'gem', () => openGR()], ['Configurações', 'settings', () => openSettings()]
  ].map(([label, ic, go]) => ({ acao: true, label: traduzir(label), sub: traduzir('ação'), ic, novas: 0, go }));
  // sem nada digitado: o que tem mensagem nova, as últimas conversas e algumas ações
  const inicio = [...items.filter(i => i.novas), ...items.filter(i => !i.novas && !i.canal).slice(0, 5), ...acoes.slice(0, 4)].slice(0, 10);
  const m = openModal({
    size: 'sm', cls: 'switcher', label: 'Buscar',
    body: `<input id="qs-input" placeholder="Nome, canal, #número ou ação" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="qs-list" aria-label="Buscar" /><div id="qs-list" class="qs-list" role="listbox"></div>
      <p class="qs-dica"><span><kbd>↑</kbd> <kbd>↓</kbd> escolher</span><span><kbd>Enter</kbd> abrir</span><span><kbd>Esc</kbd> fechar</span></p>`
  });
  let sel = 0, filtered = inicio;
  const inp = m.el.querySelector('#qs-input'), lista = m.el.querySelector('#qs-list');
  const abrir = (it) => {
    m.close();
    // a conversa abriria por trás das Configurações, e pareceria que nada aconteceu
    if (!it.acao) { settingsModal?.close(); if (typeof srvSettings !== 'undefined') srvSettings?.modal?.close(); }
    it.go();
  };
  const draw = () => {
    lista.innerHTML = filtered.map((it, i) => `<button class="qs-item ${i === sel ? 'sel' : ''}" id="qs-${i}" role="option" aria-selected="${i === sel}" tabindex="-1" data-i="${i}">${it.av ? avatarHtml(it.av, 26, { status: true }) : `<i class="qs-ico">${icon(it.ic, 16)}</i>`}<span ${it.acao ? '' : 'class="uname"'}>${esc(it.label)}</span>${it.novas ? `<b class="pill-badge">${it.novas}</b>` : ''}<small>${esc(it.sub)}</small></button>`).join('') || '<p class="muted small pad">Nada encontrado. Tente outra palavra.</p>';
    inp.setAttribute('aria-activedescendant', filtered.length ? `qs-${sel}` : '');
    lista.querySelectorAll('.qs-item').forEach(b => b.onclick = () => abrir(filtered[Number(b.dataset.i)]));
    lista.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  inp.oninput = () => {
    // "#geral" procura só canais; "#12" é o número de alguém
    const q = semAcento(inp.value.trim()), id = q.replace(/^#/, '').trim(), palavras = id.split(/\s+/);
    const soCanais = q.startsWith('#') && !/^\d+$/.test(id);
    // quem começa com o que foi digitado vem antes de quem só contém
    const nota = (it) => {
      if (soCanais && !it.canal) return 3;
      const l = semAcento(it.label), tudo = `${l} ${semAcento(it.sub)}`;
      return l.startsWith(id) || it.sub === `#${id}` ? 0 : l.includes(id) ? 1 : !it.acao && palavras.every(p => tudo.includes(p)) ? 2 : 3;
    };
    filtered = q ? [...items, ...acoes].map(it => [nota(it), it]).filter(x => x[0] < 3).sort((x, y) => x[0] - y[0]).map(x => x[1]).slice(0, 12) : inicio;
    if (/^\d{1,9}$/.test(id) && id !== S.me.id && !S.me.friends.includes(id)) filtered.push({ acao: true, label: `Adicionar #${id}`, sub: '', ic: 'user-plus', novas: 0, go: () => addFriendDialog(id) });
    sel = 0;
    draw();
  };
  inp.onkeydown = (e) => {
    const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (passo && filtered.length) { sel = (sel + passo + filtered.length) % filtered.length; draw(); e.preventDefault(); }
    if (e.key === 'Enter' && filtered[sel]) { e.preventDefault(); abrir(filtered[sel]); }
  };
  draw();
}

// ausente automático após 10 minutos sem mexer
function setupIdle() {
  let last = Date.now();
  const bump = () => { last = Date.now(); if (S.ausente && S.ready) { S.ausente = false; rpc('presence:idle', { idle: false }, { silent: true }); } };
  ['mousemove', 'keydown', 'mousedown', 'wheel', 'touchstart', 'touchmove'].forEach(ev => window.addEventListener(ev, bump, { passive: true }));
  setInterval(() => {
    if (!S.ausente && S.ready && Date.now() - last > 10 * 60000) { S.ausente = true; rpc('presence:idle', { idle: true }, { silent: true }); }
  }, 30000);
}

function applyAppearance() {
  const m = $('#messages'), noFim = m && m.scrollHeight - m.scrollTop - m.clientHeight < 120;
  niteAparencia.aplicar();
  if (noFim) setTimeout(() => { m.scrollTop = m.scrollHeight; }, 60); // a conversa muda de altura junto com o tema
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg0').trim();
  if (bg) $('meta[name=theme-color]')?.setAttribute('content', bg);
}

// ---------------- atalhos de navegação ----------------
function atalhos(e) {
  if (!S.ready || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  const tecla = e.key.toLowerCase();
  if (tecla === 'k') { e.preventDefault(); return quickSwitcher(); }
  if (modalStack.length || $('#chamada')) return;
  if (tecla === 'f' && S.activeChannelId) {
    e.preventDefault();
    if (S.panel !== 'search') togglePanel('search');
    $('#search-input')?.focus();
    $('#search-input')?.select();
  }
  if (tecla === '/') { e.preventDefault(); openSettings('keys'); }
}
// Alt + setas andam pelas conversas da lista; com Shift, só pelas que têm mensagem nova.
// Vem antes do compositor, onde a seta para cima edita a última mensagem.
function andarPelasConversas(e) {
  const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!passo || !e.altKey || e.ctrlKey || e.metaKey || !S.ready || modalStack.length || openMenuEl || $('#chamada')) return;
  e.preventDefault();
  e.stopPropagation();
  const linhas = $$('#side-body :is([data-open-dm], [data-open-group], [data-channel-open])').filter(el => !el.dataset.channelOpen || findChannel(el.dataset.channelOpen)?.ch.type !== 'voice');
  const n = linhas.length, atual = linhas.findIndex(el => el.classList.contains('active'));
  for (let i = 1; i <= n; i++) {
    const el = linhas[((atual < 0 && passo < 0 ? 0 : atual) + passo * i + n * 2) % n];
    if (e.shiftKey && !el.classList.contains('unread')) continue;
    el.scrollIntoView({ block: 'nearest' });
    return el.click();
  }
}

// ---------------- início ----------------
document.addEventListener('DOMContentLoaded', () => {
  guardarLinkRecebido();
  $('#auth-idioma').innerHTML = opcoesDeIdioma(IDIOMA);
  $('#auth-idioma').onchange = (e) => mudarIdioma(e.target.value);
  hydrateIcons();
  applyAppearance();
  try {
    if (sessionStorage.getItem('dgr_after_update') === '1') {
      sessionStorage.removeItem('dgr_after_update');
      setTimeout(() => toast('NiteGR atualizado. Sua conta e suas conversas continuaram aqui.'), 900);
    }
  } catch {}
  initAuth();
  bindGlobalClicks();
  initComposer();
  initVoiceKeys();
  setupIdle();
  window.addEventListener('keydown', atalhos);
  window.addEventListener('keydown', andarPelasConversas, true);
  window.addEventListener('online', () => { religarAgora(); if (S.caiuEm) pintarConexao(); });
  window.addEventListener('offline', () => { if (S.caiuEm) pintarConexao(); });
  // mensagem que falhou na queda e ficou na fila: tenta de novo sozinha (o servidor ignora a repetida)
  setInterval(() => {
    if (S.ready && S.socket?.connected && myOutbox().some(i => i.status === 'failed' && !i.refused && !chat.sending.has(i.nonce))) flushOutbox();
  }, 8000);
  connect(S.serverUrl);
  if (!S.token) showAuth();
  else if (abrindoAinda()) pintarConexao(); // conta os segundos: demorando, a tela explica
});

// ---------------- sistema de atualização ----------------
let updateTimer = null, updateSnoozeUntil = 0;
function canAutoReload() {
  return S.socket?.connected && !S.pendingRpc && !myOutbox().length &&
    !voice.channelId && !voice.joining && !voice.voltando && !chamada.atual && !$('#composer-input').value.trim() && !modalStack.length && !chat.uploads.length && !chat.recorder &&
    !textoAberto() && !chat.replyTo && atualizacao.feito === null && !authState.guardando &&
    !window.niteMusica?.tocando && !$$('audio, video').some(m => !m.paused && !m.ended && !m.muted);
}
function doReload() {
  try { sessionStorage.setItem('dgr_after_update', '1'); if (S.ready) guardarLugar('atualizacao'); } catch {}
  location.reload();
}
function updateAvailable(force = false) {
  S.updatePending = true;
  if (force && !authState.guardando && !voice.channelId && !voice.joining && !voice.voltando && !chamada.atual && S.socket?.connected && !S.pendingRpc && !myOutbox().length) return doReload();
  renderUpdateBar();
}
function renderUpdateBar() {
  let bar = $('#update-bar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'update-bar'; bar.className = 'update-bar'; document.body.appendChild(bar); }
  clearInterval(updateTimer);
  const auto = canAutoReload() && Date.now() > updateSnoozeUntil;
  let left = 15;
  const draw = () => {
    bar.innerHTML = `${icon('refresh-cw', 16)}<span>${auto ? `Nova versão do NiteGR. Atualizando em ${left}s…` : voice.channelId ? 'Nova versão do NiteGR. Ela entra quando você sair da call.' : 'Nova versão do NiteGR disponível.'}</span>
      <button class="btn sm primary" id="upd-now">Atualizar agora</button><button class="btn sm" id="upd-later">Depois</button>`;
    $('#upd-now').onclick = doReload;
    $('#upd-later').onclick = () => {
      updateSnoozeUntil = Date.now() + 10 * 60000;
      bar.remove();
      clearInterval(updateTimer);
      updateTimer = setTimeout(renderUpdateBar, 10 * 60000 + 500); // o clearInterval lá de cima também cancela este
    };
  };
  draw();
  updateTimer = setInterval(() => {
    if (!auto) { if (canAutoReload() && Date.now() > updateSnoozeUntil) renderUpdateBar(); return; }
    if (!canAutoReload()) return renderUpdateBar();
    left--;
    if (left <= 0) return doReload();
    draw();
  }, 1000);
}
function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}
// ---------------- comunicados e avisos da equipe ----------------
function renderAnnouncement() {
  $('#announce-bar')?.remove();
  const a = S.announcement;
  if (!a || safeGet('dgr_announce_seen') === a.id) return;
  const bar = document.createElement('div');
  bar.id = 'announce-bar';
  bar.className = 'announce-bar';
  bar.innerHTML = `${icon('megaphone', 16)}<span>${esc(a.text)}</span><button class="ghost-icon xs" id="announce-close" title="Fechar">${icon('x', 14)}</button>`;
  $('.main').prepend(bar);
  $('#announce-close').onclick = () => { safeSet('dgr_announce_seen', a.id); bar.remove(); };
}
// ligação de aviso: toca como um telefone e, ao atender, uma voz conta o que quebrou
function receberLigacao(l) {
  if ($('#ligacao')) return;
  const el = document.createElement('div');
  el.id = 'ligacao';
  el.className = 'ligacao tocando';
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-label', 'NiteGR está ligando');
  el.innerHTML = `<div class="lig-card"><span class="lig-foto"><img src="/icon.svg" alt="" /></span>
    <h2>NiteGR</h2><p class="lig-estado">está te ligando…</p><div class="lig-texto hidden"><b>${esc(l.titulo)}</b><p>${esc(l.fala)}</p>${l.detalhe ? `<code>${esc(l.detalhe)}</code>` : ''}</div>
    <div class="lig-acoes"><button class="round-btn lig-nao" title="Recusar">${icon('phone-off', 24)}</button><button class="round-btn lig-sim" title="Atender">${icon('phone', 24)}</button></div></div>`;
  document.body.appendChild(el);
  const voz = window.speechSynthesis;
  const toca = () => { if (S.me?.status !== 'dnd') audioEngine.playTone('ligacao'); navigator.vibrate?.([350, 150, 350]); };
  toca();
  const toque = setInterval(toca, 2600);
  const fim = () => { clearInterval(toque); clearTimeout(desiste); navigator.vibrate?.(0); voz?.cancel(); el.remove(); };
  const desiste = setTimeout(() => { fim(); showNotice({ text: `Ligação perdida: ${l.titulo}.${l.detalhe ? '\n' + l.detalhe : ''}`, from: 'NiteGR' }); }, 40000);
  const falar = () => {
    if (!voz) return;
    voz.cancel();
    const f = new SpeechSynthesisUtterance(`${l.titulo}. ${l.fala}`);
    f.lang = 'pt-BR';
    f.voice = voz.getVoices().find(v => /^pt[-_]BR/i.test(v.lang)) || null;
    voz.speak(f);
  };
  $('.lig-nao', el).onclick = fim;
  $('.lig-sim', el).onclick = (e) => {
    if (!el.classList.contains('tocando')) return falar();
    clearInterval(toque); clearTimeout(desiste); navigator.vibrate?.(0);
    el.classList.remove('tocando');
    $('.lig-estado', el).textContent = voz ? 'em ligação' : 'este aparelho não tem voz automática; leia o recado';
    $('.lig-texto', el).classList.remove('hidden');
    e.currentTarget.innerHTML = icon('volume-2', 24);
    e.currentTarget.title = 'Ouvir de novo';
    $('.lig-nao', el).title = 'Desligar';
    falar();
  };
  $('.lig-sim', el).focus();
  desktopNotify('NiteGR está te ligando', l.titulo);
}
function showNotice(n) {
  openModal({
    title: 'Aviso da equipe do NiteGR', size: 'sm',
    body: `<p style="white-space:pre-wrap">${esc(n.text)}</p><p class="muted small" style="margin-top:12px">${esc(n.from || 'Equipe')} · ${esc(fmtStamp(n.createdAt))}</p>`,
    actions: [{ label: 'Entendi', kind: 'primary' }]
  });
}

// ---------------- luz que segue o mouse na borda dos botões ----------------
let luzEvento = null;
document.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || document.documentElement.dataset.effects !== 'full') return;
  if (!luzEvento) requestAnimationFrame(() => {
    const ev = luzEvento;
    luzEvento = null;
    const el = ev.target.closest?.('button, a.btn, .tool');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${Math.round(ev.clientX - r.left)}px`);
    el.style.setProperty('--my', `${Math.round(ev.clientY - r.top)}px`);
  });
  luzEvento = e;
}, { passive: true });

// gota de luz no ponto do clique
document.addEventListener('pointerdown', (e) => {
  if (document.documentElement.dataset.effects !== 'full' || e.button) return;
  const el = e.target.closest?.('.btn, .round-btn, .vp-btn, .modelo, .seg, .side-item, .rail-btn, .rail-srv, .tool.send, .passo, .side-equipe, .menu-item');
  if (!el || el.disabled || getComputedStyle(el).position === 'static') return;
  const r = el.getBoundingClientRect(), g = document.createElement('i');
  g.className = 'gota-luz';
  g.style.setProperty('--gx', `${e.clientX - r.left}px`);
  g.style.setProperty('--gy', `${e.clientY - r.top}px`);
  el.classList.add('gota');
  el.append(g);
  setTimeout(() => { g.remove(); if (!el.querySelector(':scope > .gota-luz')) el.classList.remove('gota'); }, 600);
}, { passive: true });

// ---------------- a tela se redesenha o tempo todo: o foco do teclado continua no mesmo lugar ----------------
function manterFoco(desenhar) {
  return function (...a) {
    const antes = document.activeElement;
    const caixa = antes && !antes.matches('body, input, textarea, select') && antes.closest('#side-head, #side-body, #rail-servers, #topbar, #me-bar, #view-home, #side-panel');
    const dado = caixa && Array.from(antes.attributes).find(x => /^(id|data-(?!icon|nt|size|no-profile))/.test(x.name));
    const r = desenhar.apply(this, a);
    if (dado && !antes.isConnected) caixa.querySelector(`[${dado.name}="${CSS.escape(dado.value)}"]`)?.focus({ preventScroll: true });
    return r;
  };
}
renderRail = manterFoco(renderRail);
renderSidebar = manterFoco(renderSidebar);
renderTopbar = manterFoco(renderTopbar);
renderMeBar = manterFoco(renderMeBar);
renderHome = manterFoco(renderHome);
renderSidePanel = manterFoco(renderSidePanel);
