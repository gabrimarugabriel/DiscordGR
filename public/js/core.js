// Núcleo do cliente: estado, conexão, utilitários de interface.
// A interface é servida pelo próprio servidor; o endereço dele é o da página.

// A versão com que esta página foi servida ("?v=" dos arquivos). Quem abre o app no meio de uma publicação fica
// com a interface antiga, e a versão que o servidor informa ao entrar já é a nova.
const versaoDaPagina = (document.currentScript?.src.split('?v=')[1] || '').match(/^[0-9a-f]{10}$/)?.[0] || null;

// ---------- armazenamento à prova de chave corrompida / modo privado ----------
// Um JSON inválido no localStorage chegava a derrubar o boot inteiro (tela morta).
function safeGet(key, fallback = '') { try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch { return fallback; } }
function safeSet(key, value) { try { localStorage.setItem(key, String(value)); } catch {} }
function safeRemove(key) { try { localStorage.removeItem(key); } catch {} }
function safeJson(key, fallback) {
  try {
    const raw = safeGet(key, null);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    return value === null ? fallback : value;
  } catch { safeRemove(key); return fallback; }
}
function safeJsonSet(key, value) { try { safeSet(key, JSON.stringify(value)); } catch {} }
function safeArray(key, fallback = []) {
  const v = safeJson(key, fallback);
  return Array.isArray(v) ? v : fallback;
}

// Janela do aplicativo: niteShell no NiteGR novo, electronAPI nos apps antigos (3.x), null no navegador.
const appShell = window.niteShell || window.electronAPI || null;

const SERVED_BY_SERVER = location.protocol.startsWith('http');
const DEFAULT_URL = SERVED_BY_SERVER ? location.origin : (safeGet('dgr_url') || 'http://localhost:3000');

// "serial" do aparelho (no app vem do Windows; no navegador é um ID guardado)
function deviceId() {
  if (appShell?.deviceId) return appShell.deviceId;
  let id = safeGet('dgr_device');
  if (!id) { id = 'web-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); safeSet('dgr_device', id); }
  return id;
}
const fmtLimit = (mb) => (mb >= 1024 ? `${(mb / 1024).toLocaleString(LOCAL)} GB` : `${mb} MB`);

const S = {
  socket: null,
  serverUrl: DEFAULT_URL,
  token: safeGet('dgr_token') || (() => { try { return sessionStorage.getItem('dgr_token') || ''; } catch { return ''; } })() || appShell?.savedSession?.token || '',
  pendingRpc: 0,
  authTerminated: false,
  caiuEm: 0,                 // quando a conexão caiu; 0 com ela de pé
  ausente: false,
  veioPorLink: false,
  me: null,
  profiles: {},
  servers: [],
  groups: [],
  shop: null,
  permissions: [],
  games: [],
  fileLimitMB: 500,
  loadedVersion: versaoDaPagina,
  updatePending: false,
  view: 'home',
  homeTab: 'online',
  activeServerId: null,
  activeChannelId: null,
  lastChannelByServer: safeJson('dgr_last_channels', {}),
  channelCache: new Map(),   // channelId -> {list, hasMore}
  unread: new Map(),         // channelId -> {count, mention, direta, serverId}
  voiceStates: {},           // channelId -> [{socketId, uid, muted, deafened, streaming}]
  iceServers: null,          // STUN/TURN enviados pelo servidor (voz fora da LAN)
  typing: new Map(),         // uid -> timeout
  ready: false
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = escapeHtml;

// ---------- conexão ----------
function connect(url) {
  if (S.socket) { soltarRpcs(); S.socket.removeAllListeners(); S.socket.disconnect(); }
  S.serverUrl = url.replace(/\/+$/, '');
  safeSet('dgr_url', S.serverUrl);
  S.authTerminated = false;
  S.socket = io(S.serverUrl, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 4000,
    randomizationFactor: 0.5,
    timeout: 10000,
    auth: { device: deviceId(), shell: appShell?.shellVersion || null }
  });
  bindSocketEvents(S.socket);
  S.socket.io?.on('reconnect_attempt', pintarConexao);
  return S.socket;
}
// connect() sozinho não faz nada enquanto o Socket.IO espera a vez da próxima tentativa
function religarAgora() {
  if (!S.socket) return connect(S.serverUrl);
  if (S.socket.connected || S.authTerminated) return;
  S.socket.disconnect();
  S.socket.connect();
}

// Pedidos que saíram e perderam a conexão antes da resposta: ela não vem mais, então param de esperar na hora.
const rpcsNoAr = new Set();
function soltarRpcs() { const lista = [...rpcsNoAr]; rpcsNoAr.clear(); lista.forEach(f => f()); }
const textoDoErro = (res, reserva = 'Não deu certo. Tente de novo.') => (res?.error === 'timeout' ? 'O servidor não respondeu. Tente de novo em alguns segundos.' : res?.error || reserva);

function rpc(event, data = {}, { silent = false, timeout = 12000 } = {}) {
  return new Promise((resolve) => {
    if (!S.socket) return resolve({ ok: false, error: 'Sem conexão.' });
    let done = false;
    S.pendingRpc++;
    const finish = (res) => {
      if (done) return;
      done = true;
      rpcsNoAr.delete(caiu);
      S.pendingRpc = Math.max(0, S.pendingRpc - 1);
      clearTimeout(timer);
      resolve(res);
    };
    const caiu = () => finish({ ok: false, error: 'Sem conexão.', event });
    if (S.socket.connected) rpcsNoAr.add(caiu); // sem conexão, o Socket.IO guarda o pedido e entrega depois
    const timer = setTimeout(() => {
      if (done) return;
      if (!silent) toast(textoDoErro({ error: 'timeout' }), 'error');
      finish({ ok: false, error: 'timeout', event });
    }, timeout);
    S.socket.emit(event, data, (res) => {
      if (done) return;
      if (res instanceof Error || res?.error instanceof Error) {
        const msg = res?.message || res.error.message;
        if (!silent) toast(msg, 'error');
        return finish({ ok: false, error: msg, event });
      }
      res = res || { ok: false, error: 'Resposta vazia.' };
      if (!res.ok && !silent && res.error) toast(res.error, 'error');
      if (res.ok && res.text && !silent) toast(res.text);
      finish(res);
    });
  });
}

const asset = (p) => (!p ? '' : /^(https?:|data:|blob:)/.test(p) ? p : S.serverUrl + p);
const uploadUrl = (id) => `${S.serverUrl}/uploads/${id}`;

// ---------- formatação ----------
// Criar um formatador custa caro e uma conversa pede milhares: cada um é criado uma vez só.
const FMT = {
  hora: new Intl.DateTimeFormat(LOCAL, { hour: '2-digit', minute: '2-digit' }),
  data: new Intl.DateTimeFormat(LOCAL),
  completo: new Intl.DateTimeFormat(LOCAL, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }),
  dia: new Intl.DateTimeFormat(LOCAL, { day: 'numeric', month: 'long' }),
  diaEAno: new Intl.DateTimeFormat(LOCAL, { day: 'numeric', month: 'long', year: 'numeric' }),
  relativo: new Intl.RelativeTimeFormat(LOCAL, { numeric: 'auto' })
};
const ordemAlfabetica = new Intl.Collator(LOCAL).compare;
function fmtTime(ts) { return FMT.hora.format(new Date(ts)); }
// "hoje", "ontem", "em 3 dias" no idioma da pessoa
const relativo = (n, unidade) => { const t = FMT.relativo.format(n, unidade); return t[0].toLocaleUpperCase(LOCAL) + t.slice(1); };
function fmtDay(ts) {
  const d = new Date(ts), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return relativo(0, 'day');
  if (d.toDateString() === y.toDateString()) return relativo(-1, 'day');
  return (d.getFullYear() !== today.getFullYear() ? FMT.diaEAno : FMT.dia).format(d);
}
function fmtStamp(ts) {
  const dia = new Date(ts).toDateString(), ontem = new Date(Date.now()); ontem.setDate(ontem.getDate() - 1);
  const perto = dia === new Date().toDateString() ? relativo(0, 'day') : dia === ontem.toDateString() ? relativo(-1, 'day') : '';
  return (perto ? `${perto}${IDIOMA === 'pt' ? ' às ' : ' '}` : `${FMT.data.format(ts)} `) + fmtTime(ts);
}
function fmtSize(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2).replace('.', ',')} GB`;
}
const fmtNum = (n) => Number(n || 0).toLocaleString(LOCAL);
function fmtRelative(ts) {
  const diff = ts - Date.now();
  if (IDIOMA !== 'pt') {
    const d = Math.round(diff / 86400000);
    const f = new Intl.RelativeTimeFormat(LOCAL, { numeric: 'always' });
    return d ? f.format(d, 'day') : f.format(Math.max(0, Math.round(diff / 3600000)), 'hour');
  }
  const days = Math.round(diff / 86400000);
  if (Math.abs(days) >= 1) return days > 0 ? `em ${days} dia${days > 1 ? 's' : ''}` : `há ${-days} dia${days < -1 ? 's' : ''}`;
  const h = Math.round(diff / 3600000);
  return h > 0 ? `em ${h} h` : 'em breve';
}

// ---------- perfis, nomes e avatares ----------
// Ao entrar chegam só as pessoas próximas. Quem faltar é pedido na hora em que aparece na tela,
// vários de uma vez, e a tela é redesenhada quando a resposta chega.
const perfis = { fila: new Set(), semConta: new Set(), espera: [], timer: 0 };
function pedirPerfil(id) {
  id = String(id);
  if (!S.ready || S.profiles[id] || perfis.semConta.has(id) || !/^\d{1,9}$/.test(id)) return;
  perfis.fila.add(id);
  perfis.timer ||= setTimeout(buscarPerfis, 30);
}
async function buscarPerfis() {
  const ids = Array.from(perfis.fila).slice(0, 500);
  const res = ids.length ? await rpc('profiles:get', { ids }, { silent: true }) : { ok: true, profiles: {} };
  if (res.ok) {
    Object.assign(S.profiles, res.profiles);
    for (const id of ids) { perfis.fila.delete(id); if (!res.profiles[id]) perfis.semConta.add(id); }
    perfis.espera = perfis.espera.filter(({ id, pronto }) => perfis.fila.has(id) || pronto(!!S.profiles[id]));
  }
  perfis.timer = perfis.fila.size ? setTimeout(buscarPerfis, res.ok ? 0 : 2000) : 0;
  if (res.ok && ids.length) queueRender(renderPerfisNovos);
}
const conhece = (id) => !!S.profiles[id] || (pedirPerfil(id), false);
// para avisos, que precisam do nome certo antes de aparecer; desiste em 3 s
function comPerfil(id) {
  id = String(id);
  if (conhece(id) || !perfis.fila.has(id)) return Promise.resolve(!!S.profiles[id]);
  return new Promise(ok => { perfis.espera.push({ id, pronto: (v) => { ok(v); return false; } }); setTimeout(() => ok(false), 3000); });
}
function prof(uid) {
  // quem apagou a conta: o nome vem daqui para sair no idioma de quem lê
  if (S.profiles[uid]?.apagada) return { ...S.profiles[uid], displayName: traduzir('Conta apagada') };
  if (!S.profiles[uid]) pedirPerfil(uid);
  return S.profiles[uid] || { id: String(uid), displayName: `#${uid}`, avatar: '', equipped: {}, status: 'offline', gr: 'none' };
}
const shopItem = (id) => S.shop?.items.find(i => i.id === id);

const AVATAR_TINTS = ['#f7b9b0', '#f5b82e', '#7db5e3', '#f08058', '#a9d08a', '#efdcae', '#cfaede', '#6cc4b4'];
function tintFor(uid) { let h = 0; for (const ch of String(uid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AVATAR_TINTS[h % AVATAR_TINTS.length]; }
function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function avatarHtml(uid, size = 36, { status = false, speaking = false, cls = '' } = {}) {
  const p = prof(uid);
  const frame = p.equipped?.frame ? `frame ${p.equipped.frame}` : '';
  const inner = p.isSystem
    ? `<span class="av-sys">${icon('sparkle', size * 0.5)}</span>`
    : p.avatar ? `<img src="${esc(asset(p.avatar))}" alt="" loading="lazy" decoding="async" />` : `<span>${esc(initials(p.displayName))}</span>`;
  const dot = status ? `<i class="status-dot s-${esc(p.status || 'offline')}"></i>` : '';
  return `<div class="avatar ${frame} ${cls}" style="--s:${size}px;--tint:${tintFor(uid)}" data-avatar="${esc(uid)}">${inner}${dot}</div>`;
}

// classe da plaquinha equipada (lista de membros e DMs)
function nameplateClass(uid) { const np = prof(uid).equipped?.nameplate; return np ? `np ${np}` : ''; }

function badgesHtml(uid) {
  const p = prof(uid);
  let out = '';
  if (p.isCreator) out += `<span class="badge-ico creator" title="Criador do NiteGR">${icon('crown', 13)}</span>`;
  if (p.gr && p.gr !== 'none') out += `<span class="badge-ico gr ${p.gr === 'ultra' ? 'ultra' : ''}" title="${grLabel(p.gr)}">${icon(p.gr === 'ultra' ? 'crown' : 'gem', 13)}</span>`;
  const b = p.equipped?.badge && shopItem(p.equipped.badge);
  if (b) out += `<span class="badge-ico bdg" title="${esc(b.name)}">${b.image ? `<img class="bdg-img" src="${esc(asset(b.image))}" alt="" />` : icon(b.icon, 13)}</span>`;
  return out;
}

function nameHtml(uid, { color = '', withBadges = true, tag = 'span' } = {}) {
  const p = prof(uid);
  const style = p.equipped?.nameColor ? '' : color ? `style="color:${esc(color)}"` : '';
  return `<${tag} class="uname ${esc(p.equipped?.nameColor || '')}" ${style} data-user="${esc(uid)}">${esc(p.displayName)}</${tag}>${withBadges ? badgesHtml(uid) : ''}`;
}

const grLabel = (tier) => ({ none: 'Gratuito', lite: 'GR Lite', plus: 'GR Pro', ultra: 'GR Ultra' })[tier] || 'GR';
const STATUS_LABEL = { online: 'Disponível', idle: 'Ausente', dnd: 'Não perturbe', invisible: 'Invisível', offline: 'Offline' };

// ---------- servidores e permissões ----------
const activeServer = () => S.servers.find(s => s.id === S.activeServerId) || null;
function canI(perm, srv = activeServer()) {
  if (!srv) return false;
  return srv.myPerms?.includes(perm) || srv.myPerms?.includes('ADMINISTRATOR');
}
function topRole(srv, uid) {
  if (!srv) return null;
  const mine = srv.members?.[uid] || [];
  let best = null;
  srv.roles.forEach((r, i) => { if (r.id !== 'role-everyone' && mine.includes(r.id)) best = { ...r, pos: i }; });
  return best;
}
function findChannel(channelId) {
  for (const s of S.servers) { const c = s.channels.find(x => x.id === channelId); if (c) return { srv: s, ch: c }; }
  return null;
}
function dmChannelId(otherId) { return 'dm:' + [S.me.id, String(otherId)].sort((a, b) => a - b).join(':'); }
function dmOther(channelId) { return channelId.split(':').slice(1).find(x => x !== S.me.id); }

// Só mexe na tela se o conteúdo mudou. Redesenhar um botão enquanto o dedo está nele perde o toque,
// e com muita gente entrando e saindo isso acontecia toda hora.
function pintar(el, html) {
  if (el._pintado === html && el._ultimo?.parentNode === el) return;
  el.innerHTML = html;
  el._pintado = html;
  el._ultimo = el.lastElementChild; // se outra função trocou o conteúdo, este já saiu daqui
}

// ---------- toasts ----------
// Texto longo fica mais tempo, um aviso igual ao que já está na tela só renova o tempo dele, e um toque fecha.
function toast(text, kind = 'info') {
  const box = $('#toasts'), chave = `${kind}|${text}`;
  let el = Array.from(box.children).find(x => x._chave === chave && !x.classList.contains('out'));
  if (!el) {
    el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = `${icon(kind === 'error' ? 'triangle-alert' : kind === 'gem' ? 'gem' : 'check', 16)}<span>${esc(text)}</span>`;
    el._chave = chave;
    el.style.pointerEvents = 'auto';
    el.style.cursor = 'pointer';
    el.onclick = () => el.remove();
    const cabem = innerWidth <= 960 || modalStack.length ? 2 : 5;
    while (box.children.length >= cabem) box.firstElementChild.remove(); // uma enxurrada de avisos não cobre a tela
    box.appendChild(el);
  }
  const dura = Math.min(10000, Math.max(4000, 1500 + String(text).length * 60)) + (kind === 'error' ? 1000 : 0);
  el._t?.forEach(clearTimeout);
  el._t = [setTimeout(() => el.classList.add('out'), dura - 400), setTimeout(() => el.remove(), dura)];
}

// ---------- modais ----------
const modalStack = [];
function openModal({ title = '', label = title, body = '', size = '', actions = [], onMount, onClose, dismissable = true, cls = '' }) {
  const previousFocus = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${size} ${cls}" role="dialog" aria-modal="true" aria-label="${esc(label)}">
      ${title ? `<header class="modal-head"><h2>${esc(title)}</h2>${dismissable ? `<button class="ghost-icon" data-close aria-label="Fechar">${icon('x', 18)}</button>` : ''}</header>` : ''}
      <div class="modal-body">${body}</div>
      ${actions.length ? `<footer class="modal-foot">${actions.map((a, i) => `<button class="btn ${a.kind || ''}" data-modal-action="${i}">${esc(a.label)}</button>`).join('')}</footer>` : ''}
    </div>`;
  $('#layer').appendChild(wrap);
  const close = () => {
    if (!wrap.isConnected) return;
    wrap.classList.add('closing');
    setTimeout(() => wrap.remove(), 140);
    const i = modalStack.indexOf(api);
    if (i >= 0) modalStack.splice(i, 1);
    try { previousFocus?.focus?.(); } catch {}
    onClose?.();
  };
  const api = { el: wrap.firstElementChild, close, dismissable };
  modalStack.push(api);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && dismissable) close(); });
  wrap.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
  wrap.querySelectorAll('[data-modal-action]').forEach(b => {
    b.onclick = async () => {
      const a = actions[Number(b.dataset.modalAction)];
      if (!a.fn) return close();
      b.disabled = true;
      let res;
      try { res = await a.fn(api); }
      catch (e) { console.error('[modal]', e); toast('Essa ação falhou. Nada foi apagado.', 'error'); }
      finally { b.disabled = false; }
      if (res !== false) close();
    };
  });
  hydrateIcons(wrap);
  onMount?.(api);
  // no iPhone o foco abre o teclado: numa janela grande ele taparia o que a pessoa quer ler
  if (size !== 'sm' && document.documentElement.classList.contains('iphone')) { api.el.tabIndex = -1; api.el.focus({ preventScroll: true }); return api; }
  setTimeout(() => { const f = $('input:not([type=hidden]), textarea, [data-modal-action], [data-close]', api.el); f?.focus?.(); }, 20);
  const first = wrap.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea, select');
  if (first) setTimeout(() => first.focus(), 30);
  return api;
}

// Tab não sai da janela de cima, nem quando o foco se perdeu atrás dela.
document.addEventListener('keydown', (e) => {
  const janela = modalStack[modalStack.length - 1], ativo = document.activeElement;
  if (e.key !== 'Tab' || e.defaultPrevented || !janela || openMenuEl || popEl || ativo?.closest?.('#ligacao, #chamada')) return;
  const focaveis = $$('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', janela.el)
    .filter(el => el.getClientRects().length);
  if (!focaveis.length) return;
  const primeiro = focaveis[0], ultimo = focaveis[focaveis.length - 1];
  if (janela.el.contains(ativo) && ativo !== (e.shiftKey ? primeiro : ultimo)) return;
  e.preventDefault();
  (e.shiftKey ? ultimo : primeiro).focus();
});

// "Cancelar combinado" ao lado de "Cancelar" confundia: ali o botão de desistir vira "Voltar"
function confirmDialog(title, text, { ok = 'Confirmar', nao = /^Cancelar/.test(ok) ? 'Voltar' : 'Cancelar', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    openModal({
      title, size: 'sm',
      body: `<p class="muted">${esc(text)}</p>`,
      actions: [
        { label: nao, fn: () => { answered = true; resolve(false); } },
        { label: ok, kind: danger ? 'danger' : 'primary', fn: () => { answered = true; resolve(true); } }
      ],
      onClose: () => { if (!answered) resolve(false); }
    });
  });
}

function promptDialog(title, { label = '', value = '', placeholder = '', ok = 'Salvar', maxlength = 100 } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    openModal({
      title, size: 'sm',
      body: `<label class="field"><span>${esc(label)}</span><input id="prompt-input" maxlength="${maxlength}" value="${esc(value)}" placeholder="${esc(placeholder)}" /></label>`,
      actions: [
        { label: 'Cancelar', fn: () => { answered = true; resolve(null); } },
        { label: ok, kind: 'primary', fn: (m) => { answered = true; resolve(m.el.querySelector('#prompt-input').value.trim()); } }
      ],
      onMount: (m) => m.el.querySelector('#prompt-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') m.el.querySelector('[data-modal-action="1"]').click(); }),
      onClose: () => { if (!answered) resolve(null); }
    });
  });
}

// ---------- menus de contexto / popovers ----------
let openMenuEl = null;
function closeMenu() { openMenuEl?.remove(); openMenuEl = null; }
function openMenu(x, y, items, { header = '' } = {}) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = header + items.filter(Boolean).map((it, i) => it === '-' ? '<div class="menu-sep"></div>'
    : it.html ? `<div class="menu-html">${it.html}</div>`
    : `<button role="menuitem" class="menu-item ${it.danger ? 'danger' : ''}" data-i="${i}">${it.icon ? icon(it.icon, 16) : ''}<span>${esc(it.label)}</span>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}</button>`).join('');
  document.body.appendChild(el);
  // aberto pelo teclado: o foco entra no menu, as setas andam e Esc devolve o foco
  const antes = document.activeElement;
  const list = items.filter(Boolean);
  el.querySelectorAll('.menu-item').forEach(b => b.onclick = (e) => {
    const it = list[Number(b.dataset.i)], devolver = el.contains(document.activeElement) && !matchMedia('(pointer: coarse)').matches;
    closeMenu();
    if (devolver) antes?.focus?.({ preventScroll: true });
    it.fn?.(e);
  });
  const r = { width: el.offsetWidth, height: el.offsetHeight }; // sem a escala da animação de abrir
  el.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  openMenuEl = el;
  const pontos = $$('.menu-item', el);
  el.onkeydown = (e) => {
    const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (passo) { e.preventDefault(); pontos[(pontos.indexOf(document.activeElement) + passo + pontos.length) % pontos.length]?.focus(); }
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); pontos.at(e.key === 'Home' ? 0 : -1)?.focus(); }
    if (e.key === 'Escape') antes?.focus?.();
    if (e.key === 'Tab') { e.preventDefault(); closeMenu(); antes?.focus?.(); }
  };
  if (antes?.matches?.(':focus-visible') && !antes.matches('input, textarea, select')) pontos[0]?.focus();
  return el;
}
document.addEventListener('mousedown', (e) => { if (openMenuEl && !openMenuEl.contains(e.target)) closeMenu(); });
window.addEventListener('blur', closeMenu);

let popEl = null;
function closePop() {
  const el = popEl;
  popEl = null;
  if (!el) return;
  const devolver = el.contains(document.activeElement) && el._antes?.isConnected && !matchMedia('(pointer: coarse)').matches;
  el.remove();
  if (devolver) el._antes.focus({ preventScroll: true });
}
function openPopover(anchorRect, html, { cls = '', side = 'right' } = {}) {
  closePop();
  const el = document.createElement('div');
  el.className = `popover ${cls}`;
  el._antes = document.activeElement;
  el.innerHTML = html;
  document.body.appendChild(el);
  hydrateIcons(el);
  const r = { width: el.offsetWidth, height: el.offsetHeight }; // sem a escala da animação de abrir
  let x = side === 'right' ? anchorRect.right + 10 : side === 'left' ? anchorRect.left - r.width - 10 : anchorRect.left;
  let y = side === 'top' ? anchorRect.top - r.height - 10 : anchorRect.top;
  x = Math.max(8, Math.min(x, innerWidth - r.width - 8));
  y = Math.max(8, Math.min(y, innerHeight - r.height - 8));
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  popEl = el;
  return el;
}
document.addEventListener('mousedown', (e) => { if (popEl && !popEl.contains(e.target) && !e.target.closest('[data-user],[data-avatar]')) closePop(); });

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // uma coisa por vez, a de cima primeiro. Quem fecha algo segura a tecla para a ligação aberta não encolher junto.
  const fechei = () => { e.preventDefault(); e.stopPropagation(); };
  if (openMenuEl) { fechei(); return closeMenu(); }
  if (popEl) { fechei(); return closePop(); }
  const top = modalStack[modalStack.length - 1];
  if (top) { if (top.dismissable) { fechei(); top.close(); } return; }
  if (S.panel && document.activeElement?.closest?.('#side-panel')) { fechei(); togglePanel(S.panel); $('#composer-input').focus(); }
});

// ---------- emoji picker ----------
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// [emoji, palavras] de todas as categorias, montado na primeira busca
let emojiIndice = null;
function buscarEmojis(texto) {
  emojiIndice ||= Object.entries(EMOJI_LISTA).flatMap(([categoria, linhas]) => linhas.split('\n').map(l => {
    const [emoji, ...palavras] = l.trim().split(' ');
    return [emoji, palavras, semAcento(categoria)];
  }));
  const termos = semAcento(texto).trim().split(/\s+/);
  // palavra igual vem antes de "começa com": "sol" mostra o sol antes de "solitário"
  const nota = ([emoji, palavras, categoria]) => termos.reduce((n, t) => n < 0 ? n
    : emoji === t || palavras[0] === t ? n + 4 : palavras.includes(t) ? n + 3 : palavras.some(p => p.startsWith(t)) ? n + 2 : t.length > 2 && categoria.includes(t) ? n + 1 : -1, 0);
  const vistos = new Set();
  return emojiIndice.map(e => [e[0], nota(e)]).filter(([e, n]) => n > 0 && !vistos.has(e) && vistos.add(e))
    .sort((x, y) => y[1] - x[1]).map(([e]) => e).slice(0, 64);
}
const emojisRecentes = () => safeArray('dgr_recent_emojis', ['👍', '😂', '❤️', '🔥', '👀', '🎉']);
function lembrarEmoji(em) { safeJsonSet('dgr_recent_emojis', [em, ...emojisRecentes().filter(x => x !== em)].slice(0, 24)); }

// aoFigurinha: quem passa ganha a aba de figurinhas (só faz sentido no compositor, não em reações)
function openEmojiPicker(anchorRect, onPick, { aoFigurinha = null } = {}) {
  const grade = (list) => `<div class="emoji-grid">${list.map(e => `<button type="button" class="emoji" data-emoji="${esc(e)}">${esc(e)}</button>`).join('')}</div>`;
  const section = (title, list) => `<div class="emoji-sec"><div class="emoji-title">${esc(title)}</div>${grade(list)}</div>`;
  const todos = section('Recentes', emojisRecentes()) + Object.entries(EMOJI_LISTA).map(([t, l]) => section(t, l.split('\n').map(x => x.trim().split(' ')[0]))).join('');
  const primeira = aoFigurinha && safeGet('dgr_aba_emoji') === 'figurinhas' ? 'figurinhas' : 'emojis';
  const abas = !aoFigurinha ? '' : `<div class="emoji-abas" role="tablist"><button type="button" role="tab" data-aba-emoji="emojis">${icon('smile', 16)}Emojis</button><button type="button" role="tab" data-aba-emoji="figurinhas">${icon('sticker', 16)}Figurinhas</button></div>`;
  const figurinhas = !aoFigurinha ? '' : `<div data-parte="figurinhas" class="fig-grade ${primeira === 'emojis' ? 'hidden' : ''}">${Object.entries(FIGURINHAS).map(([id, [nome]]) => `<button type="button" data-figurinha="${id}" title="${esc(nome)}">${figurinhaHtml(id, 72)}</button>`).join('')}</div>`;
  const el = openPopover(anchorRect, `${abas}<div data-parte="emojis" class="${primeira === 'emojis' ? '' : 'hidden'}"><input class="emoji-search" placeholder="Buscar emoji" autocomplete="off" /><div class="emoji-scroll">${todos}</div></div>${figurinhas}`, { cls: 'emoji-pop', side: 'top' });
  const rolo = el.querySelector('.emoji-scroll'), busca = el.querySelector('.emoji-search');
  const escolher = (em) => { lembrarEmoji(em); onPick(em); closePop(); };
  busca.oninput = () => {
    const achados = busca.value.trim() ? buscarEmojis(busca.value) : null;
    rolo.innerHTML = !achados ? todos : achados.length ? grade(achados) : '<p class="muted small pad">Nenhum emoji encontrado.</p>';
    rolo.scrollTop = 0;
  };
  busca.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const primeiro = busca.value.trim() && rolo.querySelector('[data-emoji]');
    if (primeiro) escolher(primeiro.dataset.emoji);
  };
  const abrirAba = (aba) => {
    if (aoFigurinha) safeSet('dgr_aba_emoji', aba);
    el.querySelectorAll('[data-parte]').forEach(p => p.classList.toggle('hidden', p.dataset.parte !== aba));
    el.querySelectorAll('[data-aba-emoji]').forEach(b => b.setAttribute('aria-selected', b.dataset.abaEmoji === aba));
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-emoji], [data-figurinha], [data-aba-emoji]');
    if (!b) return;
    if (b.dataset.emoji) return escolher(b.dataset.emoji);
    if (b.dataset.figurinha) { closePop(); return aoFigurinha(b.dataset.figurinha); }
    abrirAba(b.dataset.abaEmoji);
  });
  abrirAba(primeira);
  // no celular o foco abriria o teclado por cima dos emojis
  if (!matchMedia('(pointer: coarse)').matches) busca.focus();
}

// ---------- imagens ----------
function readImage(file, { maxW, maxH, keepGif = false, quality = 0.88, crop = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('Escolha uma imagem.'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    fr.onload = () => {
      if (keepGif && file.type === 'image/gif') {
        if (file.size > 2.5 * 1024 * 1024) return reject(new Error('GIF grande demais (máx. 2,5 MB).'));
        return resolve(fr.result);
      }
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = maxW; c.height = maxH;
        const g = c.getContext('2d');
        // recorte central mantendo proporção (antes a imagem era esticada)
        const scale = crop ? Math.max(maxW / img.width, maxH / img.height) : Math.min(maxW / img.width, maxH / img.height);
        const w = img.width * scale, h = img.height * scale;
        g.drawImage(img, (maxW - w) / 2, (maxH - h) / 2, w, h);
        // JPEG não guarda transparência: o fundo sairia preto
        let tipo = 'image/jpeg';
        if (file.type !== 'image/jpeg') {
          const px = g.getImageData(0, 0, maxW, maxH).data;
          for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { tipo = 'image/webp'; break; }
        }
        resolve(c.toDataURL(tipo, quality));
      };
      img.onerror = () => reject(new Error('Imagem inválida.'));
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function pickFile(accept = 'image/*') {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}

async function copyText(text, label = 'Copiado!') {
  let copiou = true;
  try { await navigator.clipboard.writeText(text); } // em http fora do localhost (servidor na rede de casa) não existe
  catch {
    const t = document.createElement('textarea'), antes = document.activeElement;
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    (modalStack[modalStack.length - 1]?.el || document.body).appendChild(t);
    t.select();
    try { copiou = document.execCommand('copy'); } catch { copiou = false; }
    t.remove();
    antes?.focus?.({ preventScroll: true });
  }
  if (copiou) toast(label); else toast('Não foi possível copiar.', 'error');
}

// ---------- aplicativo do Android: ele ainda não salva arquivos, então o app diz isso e mostra outro caminho ----------
const semDownload = () => window.Capacitor?.getPlatform?.() === 'android';
function avisoSemDownload(url = '') {
  openModal({
    title: 'Não dá para baixar por aqui', size: 'sm',
    body: '<p class="muted">O aplicativo do Android ainda não salva arquivos. Abra o NiteGR no navegador do celular para baixar.</p>',
    actions: url ? [{ label: 'Agora não' }, { label: 'Copiar link', kind: 'primary', fn: () => { copyText(url); } }] : [{ label: 'Entendi', kind: 'primary' }]
  });
}
if (semDownload()) document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[download], a.baixar-app, [data-lb-original]');
  if (!a?.href || a.href.startsWith('blob:')) return;
  e.preventDefault();
  e.stopPropagation();
  avisoSemDownload(a.href);
}, true);

function download(name, text) {
  if (semDownload()) {
    if (text instanceof Blob) return avisoSemDownload();
    return openModal({
      title: 'Copie e guarde', size: 'sm',
      body: `<p class="muted">O aplicativo do Android ainda não salva arquivos. Copie o texto e cole nas suas notas.</p><pre data-nt style="white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:text;user-select:text">${esc(text)}</pre>`,
      actions: [{ label: 'Fechar' }, { label: 'Copiar tudo', kind: 'primary', fn: () => { copyText(text, 'Tudo copiado. Cole nas suas notas e guarde.'); return false; } }]
    });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Visor de fotos: passa por todas as fotos carregadas da conversa, com botões, setas do teclado ou o dedo.
// Spoiler que ainda não foi aberto fica de fora.
function abrirFoto(img) {
  const todas = img.closest('#messages') ? $$('#messages img[data-zoom]').filter(el => !el.closest('.spoiler-media:not(.revealed)')) : [img];
  lightbox(todas.map(el => ({ src: el.currentSrc || el.src, nome: el.alt })), Math.max(0, todas.indexOf(img)));
}
function lightbox(fotos, atual = 0) {
  openModal({
    cls: 'lightbox',
    body: `<div class="lb-palco"><img alt="" draggable="false" /></div>
      <div class="lb-barra">
        <button class="ghost-icon virado" data-lb="-1" title="Foto anterior">${icon('chevron-right', 22)}</button><span class="lb-conta" data-nt></span><button class="ghost-icon" data-lb="1" title="Próxima foto">${icon('chevron-right', 22)}</button>
        <button class="btn sm" data-lb-baixar>${icon('download', 16)} Baixar</button>
        <a class="ghost-icon" data-lb-original target="_blank" rel="noopener" title="Abrir original">${icon('maximize', 18)}</a>
        <button class="ghost-icon" data-close title="Fechar">${icon('x', 20)}</button>
      </div>`,
    onMount: (m) => {
      const palco = m.el.querySelector('.lb-palco'), img = palco.querySelector('img');
      const mostrar = (i) => {
        if (i < 0 || i >= fotos.length) return;
        atual = i;
        img.src = fotos[i].src;
        img.alt = fotos[i].nome || '';
        m.el.querySelector('.lb-conta').textContent = `${i + 1} / ${fotos.length}`;
        m.el.querySelector('[data-lb-original]').href = fotos[i].src;
        m.el.querySelector('[data-lb="-1"]').disabled = i === 0;
        m.el.querySelector('[data-lb="1"]').disabled = i === fotos.length - 1;
        for (const j of [i - 1, i + 1]) if (fotos[j]) new Image().src = fotos[j].src; // a vizinha já chega pronta
      };
      m.el.classList.toggle('uma-so', fotos.length < 2);
      m.el.querySelectorAll('[data-lb]').forEach(b => b.onclick = () => mostrar(atual + Number(b.dataset.lb)));
      m.el.querySelector('[data-lb-baixar]').onclick = () => baixarFoto(fotos[atual]);
      // no documento: ao chegar na última foto o botão desliga e o foco sai da janela
      const setas = (e) => {
        if (!m.el.isConnected) return document.removeEventListener('keydown', setas);
        if (modalStack[modalStack.length - 1] !== m) return;
        if (e.key === 'ArrowLeft') mostrar(atual - 1);
        if (e.key === 'ArrowRight') mostrar(atual + 1);
      };
      document.addEventListener('keydown', setas);
      // dedo: para os lados troca de foto, para baixo fecha
      let inicio = null;
      const andou = (t) => [t.clientX - inicio.clientX, t.clientY - inicio.clientY];
      palco.addEventListener('touchstart', (e) => { inicio = e.touches.length === 1 && !m.el.classList.contains('zoom') ? e.touches[0] : null; }, { passive: true });
      palco.addEventListener('touchmove', (e) => {
        if (!inicio || e.touches.length !== 1) { inicio = null; img.style.transform = ''; return; }
        const [dx, dy] = andou(e.touches[0]);
        img.style.transform = Math.abs(dx) > Math.abs(dy) ? `translateX(${dx}px)` : `translateY(${Math.max(0, dy)}px)`;
      }, { passive: true });
      palco.addEventListener('touchend', (e) => {
        img.style.transform = '';
        if (!inicio) return;
        const [dx, dy] = andou(e.changedTouches[0]);
        inicio = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) mostrar(atual + (dx < 0 ? 1 : -1));
        else if (dy > 90) m.close();
      });
      mostrar(atual);
    }
  });
}
async function baixarFoto({ src, nome }) {
  if (semDownload()) return avisoSemDownload(new URL(src, location.href).href);
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob();
    const arquivo = new File([blob], nome || `foto.${(blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: blob.type });
    // no iPhone link de baixar não funciona dentro do app: a folha de compartilhar tem "Salvar imagem"
    if (document.documentElement.classList.contains('iphone') && navigator.canShare?.({ files: [arquivo] })) return await navigator.share({ files: [arquivo] });
    download(arquivo.name, blob);
  } catch (e) {
    if (e.name !== 'AbortError') window.open(src, '_blank', 'noopener'); // foto de outro site: o navegador não deixa ler
  }
}

// notificações do sistema quando a janela está em segundo plano
const notifyOn = () => safeGet('dgr_notify') !== '0';
const avisosNaTela = new Map(); // título -> aviso; várias mensagens da mesma pessoa atualizam um só
window.addEventListener('focus', () => { for (const n of avisosNaTela.values()) n.close(); avisosNaTela.clear(); });
function desktopNotify(title, body, onOpen) {
  if (document.hasFocus() || S.me?.status === 'dnd' || !notifyOn()) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(traduzir(title), { body: traduzir(body || ''), icon: '/icon-192.png', silent: true, tag: title, renotify: true });
    avisosNaTela.set(title, n);
    n.onclose = () => { if (avisosNaTela.get(title) === n) avisosNaTela.delete(title); };
    n.onclick = () => { window.focus(); n.close(); onOpen?.(); };
  } catch {} // no Android o navegador só aceita pelo service worker
}
