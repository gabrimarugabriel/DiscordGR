// Painel ADM da plataforma (IDs 1, 2 e 3 fixos + quem eles promoverem).
const A = {
  tab: 'hoje',
  query: '',
  users: [],
  avisoUsers: 'Carregando…',
  vezUsers: 0,
  inspectId: null,
  inspect: null,
  overview: null,
  bans: [],
  banFilter: 'active',
  log: [],
  pixOrders: [],
  pixFilter: 'pending',
  shopFilter: 'all',
  editItem: null,
  itemDraft: null
};

let healthTimer = null; // monitor do banco no painel Plataforma

const ADMIN_TABS = [
  ['hoje', 'Hoje', 'sun'],
  ['support', 'Ajuda', 'message-circle'],
  ['users', 'Contas', 'user-search'],
  ['bans', 'Banimentos', 'gavel'],
  ['shop', 'Loja', 'package'],
  ['pix', 'Pix', 'qr-code'],
  ['team', 'Equipe ADM', 'diamond'],
  ['platform', 'Plataforma', 'activity'],
  ['log', 'Registro', 'history']
];

const DURATIONS = [
  ['60', '1 hora'], ['1440', '1 dia'], ['10080', '7 dias'], ['43200', '30 dias'], ['perm', 'Permanente'], ['custom', 'Outro (minutos)']
];

function renderAdmin() {
  const view = $('#view-admin');
  if (!S.me?.isPlatformAdmin) { view.innerHTML = emptyState('lock', 'Sem acesso', 'Esta área é só para a equipe do NiteGR.'); return; }
  view.innerHTML = `<div class="admpage">
    <nav class="adm-tabs">${ADMIN_TABS.map(([k, l, ic]) => `<button class="adm-tab ${A.tab === k ? 'active' : ''}" data-atab="${k}">${icon(ic, 16)}<span>${l}</span></button>`).join('')}</nav>
    <div class="adm-body" id="adm-body"></div>
  </div>`;
  view.querySelectorAll('[data-atab]').forEach(b => b.onclick = () => { clearInterval(healthTimer); healthTimer = null; A.tab = b.dataset.atab; renderAdmin(); });
  const body = $('#adm-body');
  ({ hoje: admHoje, support: admSupport, users: admUsers, bans: admBans, shop: admShop, pix: admPix, team: admTeam, platform: admPlatform, log: admLog })[A.tab](body);
  hydrateIcons(view);
}

// A prova é pedida com a sessão no cabeçalho: no endereço ela ficaria no histórico e nos registros do servidor.
function admCarregarProvas(box) {
  box.querySelectorAll('img[data-prova]').forEach(async (img) => {
    try {
      const r = await fetch(`${S.serverUrl}/api/admin/evidence/${encodeURIComponent(img.dataset.prova)}`, { headers: { Authorization: `Bearer ${S.token}` }, cache: 'no-store' });
      if (!r.ok) return;
      const url = URL.createObjectURL(await r.blob());
      img.onload = img.onerror = () => URL.revokeObjectURL(url); // depois de desenhada, a imagem não precisa mais do endereço
      img.src = url;
    } catch {}
  });
}
const verdictLabel = (v) => (v === 'sexual' ? 'Conteúdo sexual' : v === 'gore' ? 'Gore / violência' : v);

// ======================= USUÁRIOS =======================
async function admLoadUsers() {
  const vez = ++A.vezUsers;
  const res = await rpc('admin:users', { query: A.query }, { silent: true });
  if (res.ok) await Promise.all(res.users.map(u => comPerfil(u.id)));
  if (vez !== A.vezUsers) return; // já pediram outra busca
  if (res.ok) A.users = res.users;
  A.avisoUsers = res.ok ? 'Nenhum resultado.' : res.error === 'timeout' ? 'O servidor demorou para responder. Tente de novo.' : res.error;
}
const admListaHtml = () => A.users.map(x => `<button class="adm-user ${x.id === A.inspectId ? 'active' : ''}" data-insp="${esc(x.id)}">
          ${avatarHtml(x.id, 28, { status: true })}<span>${esc(x.displayName)}</span><small>#${esc(x.id)}</small>
          ${x.banned ? `<i class="pill red" title="Banido">${icon('gavel', 11)}</i>` : ''}${x.isAdmin ? `<i class="pill adm" title="ADM">${icon('diamond', 11)}</i>` : ''}</button>`).join('') || `<p class="muted small pad">${esc(A.avisoUsers)}</p>`;
// Só a lista muda: a busca e o que está sendo escrito nos cartões ficam como estão.
function desenharAdmLista() {
  const lista = $('.adm-user-list');
  if (!lista) return;
  lista.innerHTML = admListaHtml();
  hydrateIcons(lista);
  lista.querySelectorAll('[data-insp]').forEach(b => b.onclick = () => admInspect(b.dataset.insp));
}

async function admInspect(id) {
  const clean = String(id || '').replace(/[^\d]/g, '');
  if (!clean) return toast('Digite um número.', 'error');
  const res = await rpc('admin:inspect', { id: clean });
  if (!res.ok) return;
  A.inspectId = clean;
  A.inspect = res.user;
  S.profiles[clean] = res.user.profile;
  if (A.tab !== 'users') A.tab = 'users';
  renderAdmin();
}
const admRefresh = () => (A.inspectId ? admInspect(A.inspectId) : renderAdmin());

// ======================= PEDIDOS PIX =======================
async function admPix(body) {
  body.innerHTML = '<p class="muted pad">Carregando pedidos…</p>';
  const r = await rpc('admin:pix-list', {}, { silent: true });
  if (!r.ok) { body.innerHTML = `<p class="muted pad">${esc(r.error || 'Não foi possível carregar os pedidos.')}</p>`; return; }
  A.pixOrders = r.orders || [];
  const labels = {
    awaiting_payment: 'Aguardando pagamento', under_review: 'Em conferência',
    approved: 'Aprovado', rejected: 'Recusado', cancelled: 'Cancelado', expired: 'Expirado'
  };
  const filters = [
    ['pending', 'Em conferência'], ['awaiting', 'Aguardando'], ['done', 'Encerrados'], ['all', 'Todos']
  ];
  const match = (o) => A.pixFilter === 'all'
    || (A.pixFilter === 'pending' && o.status === 'under_review')
    || (A.pixFilter === 'awaiting' && o.status === 'awaiting_payment')
    || (A.pixFilter === 'done' && ['approved', 'rejected', 'cancelled', 'expired'].includes(o.status));
  const list = (A.pixOrders || []).filter(match);
  let config = null;
  if (S.me.id === '1') { const c = await rpc('admin:pix-config', {}, { silent: true }); if (c.ok) config = c.config; }
  if (A.tab !== 'pix' || !body.isConnected) return;
  const date = (t) => t ? new Date(t).toLocaleString('pt-BR') : '—';
  body.innerHTML = `<div class="admpix">
    <div class="admpix-top"><h2>Pedidos Pix</h2><span class="pix-pending-badge">${r.pending || 0} em conferência</span></div>
    <p class="muted small">O NiteGR não vê a conta do banco: ele só sabe que a pessoa clicou em “Já paguei”. Procure o valor e o código do pedido no extrato antes de aprovar. O GR entra sem debitar cristais.</p>
    <div class="admpix-filters">${filters.map(([k, l]) => `<button class="btn sm ${A.pixFilter === k ? 'primary' : ''}" data-pix-filter="${k}">${l}</button>`).join('')}</div>
    <div class="admpix-list">${list.map(o => `<article class="pix-order ${esc(o.status)}">
      <header><div><span class="muted small">PEDIDO</span> <b>${esc(o.txid || '#' + o.id)}</b></div><span class="pix-status ${esc(o.status)}">${labels[o.status] || esc(o.status)}</span></header>
      <div class="pix-order-grid">
        <div><span>Comprador</span><b>${esc(o.userName)} #${esc(o.uid)}</b></div>
        <div><span>Plano</span><b>${esc(o.tierName)}</b></div>
        <div><span>Valor</span><b>${Number(o.amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b></div>
        <div><span>Criado</span><b>${date(o.createdAt)}</b></div>
        <div><span>Validade do QR</span><b>${date(o.expiresAt)}${o.expired ? ' (expirado)' : ''}</b></div>
        <div><span>Destinatário</span><b>${o.toName ? `${esc(o.toName)} #${esc(o.to)}` : 'o próprio comprador'}</b></div>
      </div>
      <code class="pix-order-code">${esc(o.payload)}</code>
      ${o.note ? `<p class="pix-order-note">${esc(o.note)}</p>` : ''}
      <div class="pix-order-actions">
        ${o.status === 'under_review' ? `<button class="btn sm primary neon-hover" data-pix-approve="${esc(o.id)}">${icon('check', 14)} Aprovar e ativar GR</button><button class="btn sm" data-pix-reject="${esc(o.id)}">${icon('x', 14)} Recusar</button>` : ''}
      </div>
    </article>`).join('') || '<p class="muted pad">Nenhum pedido nesse filtro.</p>'}</div>
    ${config ? pixConfigHtml(config) : ''}
  </div>`;
  if (config) bindPixConfig(body, config);
  body.querySelectorAll('[data-pix-filter]').forEach(b => b.onclick = () => { A.pixFilter = b.dataset.pixFilter; admPix(body); });
  body.querySelectorAll('[data-pix-approve]').forEach(b => b.onclick = async () => {
    if (!(await confirmDialog('Aprovar Pix', 'Confirma que o pagamento entrou na sua conta? O plano será ativado agora, sem debitar cristais.', { ok: 'Aprovar' }))) return;
    const res = await rpc('admin:pix-approve', { orderId: b.dataset.pixApprove });
    if (res.ok) admPix(body);
  });
  body.querySelectorAll('[data-pix-reject]').forEach(b => b.onclick = async () => {
    const reason = await promptDialog('Recusar Pix', { label: 'Motivo (o comprador vai ver)', value: 'Pagamento não conferido', maxlength: 200 });
    if (!reason) return;
    const res = await rpc('admin:pix-reject', { orderId: b.dataset.pixReject, reason });
    if (res.ok) admPix(body);
  });
}

// Dados do recebedor e preços: só o #1 vê e altera. O servidor valida de novo.
function pixConfigHtml(c) {
  return `<form class="pix-config" id="pix-config">
    <header class="row between"><h3>Dados do Pix e preços</h3><span class="muted small">só você (#1) vê</span></header>
    <div class="grid-2">
      <label class="field"><span>Nome de quem recebe</span><input name="nome" maxlength="25" required value="${esc(c.name)}" /></label>
      <label class="field"><span>Cidade</span><input name="cidade" maxlength="15" required value="${esc(c.city)}" /></label>
    </div>
    <label class="field"><span>Chave Pix</span><input readonly value="${esc(c.key)}" /></label>
    <div class="row gap wrap">${Object.entries(c.prices).map(([id, v]) => `<label class="field grow"><span>${esc(S.shop.grTiers[id]?.name || id)} (R$)</span><input name="preco-${esc(id)}" inputmode="decimal" required value="${esc(Number(v).toFixed(2).replace('.', ','))}" /></label>`).join('')}</div>
    <p class="muted small">Acentos são retirados do código porque o padrão do Pix pede. Pedidos já criados mantêm o valor antigo.</p>
    <div class="row end"><button class="btn primary" type="submit">Salvar dados do Pix</button></div>
  </form>`;
}
function bindPixConfig(body, c) {
  const form = body.querySelector('#pix-config');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const prices = Object.fromEntries(Object.keys(c.prices).map(id => [id, form.elements[`preco-${id}`].value]));
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    const res = await rpc('admin:pix-config', { save: true, name: form.elements.nome.value, city: form.elements.cidade.value, prices });
    btn.disabled = false;
    if (res.ok) admPix(body);
  };
}

function admUsers(body) {
  const u = A.inspect;
  body.innerHTML = `<div class="adm-users">
    <aside class="adm-col adm-search">
      <label class="field"><span>Número da conta</span>
        <form class="id-input big" id="adm-id-form"><span>#</span><input id="adm-id" inputmode="numeric" maxlength="9" placeholder="12" value="${esc(A.inspectId || '')}" autocomplete="off" /></form>
      </label>
      <button class="btn primary wide" id="adm-inspect">${icon('user-search', 16)} Ver conta</button>
      <div class="adm-sub">
        <input id="adm-q" placeholder="Ou procure pelo nome" value="${esc(A.query)}" />
        <div class="adm-user-list"></div>
      </div>
    </aside>
    <section class="adm-col adm-actions">${u ? admActionsHtml(u) : emptyState('user-search', 'Escolha uma conta', 'Digite o número ou procure pelo nome. O que dá para fazer com ela aparece aqui.')}</section>
    <aside class="adm-col adm-profile">${u ? admProfileHtml(u) : ''}</aside>
  </div>`;
  $('#adm-id-form').onsubmit = (e) => { e.preventDefault(); admInspect($('#adm-id').value); };
  $('#adm-inspect').onclick = () => admInspect($('#adm-id').value);
  $('#adm-id').oninput = (e) => { e.target.value = e.target.value.replace(/[^\d]/g, ''); };
  let t = null;
  $('#adm-q').oninput = (e) => { A.query = e.target.value; clearTimeout(t); t = setTimeout(() => admLoadUsers().then(desenharAdmLista), 300); };
  desenharAdmLista();
  admLoadUsers().then(() => { if (body.isConnected) desenharAdmLista(); });
  if (u) bindAdmActions(body, u);
}

function admActionsHtml(u) {
  const p = u.profile;
  const protectedTarget = u.isAdmin && (p.id === '1' || S.me.id !== '1') && p.id !== S.me.id;
  const activeBans = u.bans.filter(b => b.activeNow);
  const items = S.shop.items;
  return `${protectedTarget ? `<div class="note">${icon('shield', 15)} Esta conta é de um ADM. ${p.id === '1' ? 'Ninguém pode mexer no criador (#1).' : 'Só o criador (#1) pode fazer ações nela.'}</div>` : ''}
    ${admRoleCardHtml(u)}
    <div class="adm-cards ${protectedTarget ? 'locked' : ''}">
    <article class="adm-card">
      <header>${icon('gem', 17)}<h3>Cristais</h3><span class="muted small">Atual: <b>${fmtNum(u.points)}</b></span></header>
      <div class="row gap"><input type="number" id="ac-points" min="0" placeholder="Quantidade" />
        <button class="btn sm primary" data-pts="set">Definir</button><button class="btn sm" data-pts="add">Dar</button><button class="btn sm" data-pts="sub">Tirar</button></div>
    </article>
    <article class="adm-card">
      <header>${icon('gem', 17)}<h3>Plano GR</h3><span class="muted small">Atual: <b>${u.gr.active === 'none' ? 'Gratuito' : ({ lite: 'GR Lite', plus: 'GR Pro', ultra: 'GR Ultra' }[u.gr.active] || u.gr.active) + (u.gr.lifetime ? ' vitalício' : ` até ${new Date(u.gr.expiresAt).toLocaleDateString('pt-BR')}`)}</b></span></header>
      <div class="row gap wrap"><select id="ac-gr-tier"><option value="none">Gratuito (tirar GR)</option><option value="lite">GR Lite</option><option value="plus" selected>GR Pro</option><option value="ultra">GR Ultra</option></select>
        <select id="ac-gr-days"><option value="7">7 dias</option><option value="30" selected>30 dias</option><option value="90">90 dias</option><option value="365">1 ano</option><option value="life">Vitalício</option></select>
        <button class="btn sm primary" id="ac-gr">Aplicar</button></div>
    </article>
    <article class="adm-card danger">
      <header>${icon('gavel', 17)}<h3>Banir da plataforma</h3>${activeBans.length ? `<span class="pill red">banido</span>` : ''}</header>
      <div class="ban-scope">
        <label class="check"><input type="checkbox" id="ac-ban-acc" checked /> Conta</label>
        <label class="check"><input type="checkbox" id="ac-ban-ip" /> IP <small class="muted">${esc(u.ips[0] || 'sem IP')}</small></label>
        <label class="check"><input type="checkbox" id="ac-ban-dev" /> Serial do PC <small class="muted">${u.devices[0] ? esc(u.devices[0].slice(0, 14)) + '…' : 'sem serial'}</small></label>
      </div>
      <div class="row gap wrap"><select id="ac-ban-dur">${DURATIONS.map(([v, l]) => `<option value="${v}" ${v === '10080' ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input type="number" id="ac-ban-min" class="hidden" min="1" placeholder="Minutos" style="max-width:120px" />
        <input id="ac-ban-reason" placeholder="Motivo" maxlength="200" class="grow" /></div>
      <div class="row end"><button class="btn danger" id="ac-ban">${icon('gavel', 15)} Banir</button></div>
      ${activeBans.length ? `<div class="adm-mini-list">${activeBans.map(b => `<div class="mini-row"><span>${esc(admBanScope(b))} · ${b.expiresAt ? 'até ' + esc(fmtStamp(b.expiresAt)) : 'permanente'} · ${esc(b.reason)}</span><button class="btn sm" data-unban="${esc(b.id)}">Remover ban</button></div>`).join('')}</div>` : ''}
    </article>
    <article class="adm-card">
      <header>${icon('volume-x', 17)}<h3>Silenciar na plataforma</h3>${u.globalMuteUntil > Date.now() ? `<span class="pill">até ${esc(fmtStamp(u.globalMuteUntil))}</span>` : ''}</header>
      <p class="muted small">A pessoa continua lendo, mas não manda mensagens em lugar nenhum.</p>
      <div class="row gap wrap">${[[10, '10 min'], [60, '1 hora'], [1440, '1 dia'], [10080, '7 dias']].map(([v, l]) => `<button class="btn sm" data-mute="${v}">${l}</button>`).join('')}${u.globalMuteUntil > Date.now() ? '<button class="btn sm primary" data-mute="0">Tirar silêncio</button>' : ''}</div>
    </article>
    <article class="adm-card">
      <header>${icon('user-cog', 17)}<h3>Conta</h3></header>
      <div class="row gap wrap">
        <button class="btn sm" id="ac-rename">${icon('pencil', 14)} Renomear</button>
        <button class="btn sm" data-clear="clearAvatar">Limpar avatar</button>
        <button class="btn sm" data-clear="clearBanner">Limpar banner</button>
        <button class="btn sm" data-clear="clearAbout">Limpar "sobre mim"</button>
      </div>
      <div class="row gap wrap">
        <button class="btn sm" id="ac-resetpw">${icon('key-round', 14)} Gerar senha temporária</button>
        <button class="btn sm" id="ac-logout">${icon('log-out', 14)} Desconectar de todos os aparelhos</button>
      </div>
      <p class="muted small">Pediram uma senha nova para esta conta? Só gere se tiver certeza de que é a pessoa.</p>
    </article>
    <article class="adm-card">
      <header>${icon('package', 17)}<h3>Itens</h3><span class="muted small">${u.inventory.length} no inventário</span></header>
      <div class="row gap wrap"><select id="ac-item" class="grow">${items.map(i => `<option value="${esc(i.id)}">${esc(i.name)} · ${esc(S.shop.categories[i.category]?.label || i.category)}${u.inventory.includes(i.id) ? ' (já tem)' : ''}</option>`).join('')}</select>
        <button class="btn sm primary" id="ac-give">Dar</button><button class="btn sm" id="ac-take">Tirar</button></div>
    </article>
    <article class="adm-card">
      <header>${icon('megaphone', 17)}<h3>Aviso direto</h3></header>
      <textarea id="ac-notice" rows="2" maxlength="500" placeholder="Mensagem que aparece numa janela para a pessoa"></textarea>
      <div class="row end"><button class="btn sm primary" id="ac-send-notice">Enviar aviso</button></div>
    </article>
    <article class="adm-card danger">
      <header>${icon('trash-2', 17)}<h3>Mensagens</h3><span class="muted small">${fmtNum(u.messages)} enviadas</span></header>
      <div class="row end"><button class="btn sm danger" id="ac-purge">Apagar todas as mensagens desta pessoa</button></div>
    </article>
  </div>`;
}

// cartão "Cargo de ADM" (fica fora do bloqueio porque tem regras próprias)
function admRoleCardHtml(u) {
  const p = u.profile;
  let inner;
  if (!u.isAdmin) {
    inner = S.me.isFixedAdmin
      ? `<p class="muted small">Dá acesso a este painel. A pessoa vê a aba ADM na hora, sem precisar sair.</p>
         <div class="row end"><button class="btn sm primary" id="ac-promote">${icon('diamond', 14)} Promover para Admin do NiteGR</button></div>`
      : '<p class="muted small">Só os ADMs fixos (#1, #2 e #3) podem promover alguém.</p>';
  } else if (u.isFixedAdmin) {
    inner = `<p class="muted small">${p.id === '1' ? 'Criador do NiteGR.' : 'ADM fixo: não perde o cargo pelo painel.'}</p>`;
  } else {
    inner = S.me.id === '1'
      ? `<p class="muted small">Promovido pelo painel.</p><div class="row end"><button class="btn sm danger" id="ac-demote">Remover de Admin</button></div>`
      : '<p class="muted small">Promovido pelo painel. Só o criador (#1) pode tirar o cargo.</p>';
  }
  return `<article class="adm-card role-card">
    <header>${icon('diamond', 17)}<h3>Cargo de ADM</h3>${u.isAdmin ? `<span class="pill adm-pill">${u.isFixedAdmin ? 'ADM fixo' : 'ADM'}</span>` : '<span class="muted small">Usuário comum</span>'}</header>
    ${inner}
  </article>`;
}

async function admPromote(id, name) {
  if (!(await confirmDialog('Promover para Admin do NiteGR', `${name ? `${name} #${id}` : `O usuário #${id}`} vai ter acesso ao painel ADM: banir, dar cristais e GR, mexer na loja e ver dados das contas.`, { ok: 'Promover' }))) return false;
  const r = await rpc('admin:promote', { id });
  return r.ok;
}
async function admDemote(id, name) {
  if (!(await confirmDialog('Remover de Admin', `Tirar o cargo de ADM de ${name || 'usuário'} #${id}? A aba ADM some na hora para essa pessoa.`, { ok: 'Remover', danger: true }))) return false;
  const r = await rpc('admin:demote', { id });
  return r.ok;
}

function admBanScope(b) {
  return [b.account && 'conta', b.ip && `IP ${b.ip}`, b.device && 'serial'].filter(Boolean).join(' + ') || '—';
}

function bindAdmActions(body, u) {
  const id = u.profile.id;
  const act = async (event, payload, after) => { const r = await rpc(event, { id, ...payload }); if (r.ok) { after?.(r); admRefresh(); } return r; };
  const pr = $('#ac-promote');
  if (pr) pr.onclick = async () => { if (await admPromote(id, u.profile.displayName)) admRefresh(); };
  const dm = $('#ac-demote');
  if (dm) dm.onclick = async () => { if (await admDemote(id, u.profile.displayName)) admRefresh(); };
  body.querySelectorAll('[data-pts]').forEach(b => b.onclick = () => {
    const amount = $('#ac-points').value;
    if (amount === '') return toast('Digite a quantidade de cristais.', 'error');
    act('admin:set-points', { mode: b.dataset.pts, amount });
  });
  $('#ac-gr').onclick = () => {
    const d = $('#ac-gr-days').value;
    act('admin:set-gr', { tier: $('#ac-gr-tier').value, days: d === 'life' ? 0 : Number(d), lifetime: d === 'life' });
  };
  $('#ac-ban-dur').onchange = (e) => $('#ac-ban-min').classList.toggle('hidden', e.target.value !== 'custom');
  $('#ac-ban').onclick = async () => {
    const dur = $('#ac-ban-dur').value;
    const minutes = dur === 'perm' ? null : dur === 'custom' ? Number($('#ac-ban-min').value) : Number(dur);
    if (dur === 'custom' && !(minutes > 0)) return toast('Digite os minutos do banimento.', 'error');
    const scope = { account: $('#ac-ban-acc').checked, ip: $('#ac-ban-ip').checked, device: $('#ac-ban-dev').checked };
    const label = $('#ac-ban-dur').selectedOptions[0].textContent.toLowerCase();
    if (!(await confirmDialog('Banir da plataforma', `Banir ${u.profile.displayName} #${id} (${[scope.account && 'conta', scope.ip && 'IP', scope.device && 'serial'].filter(Boolean).join(' + ')}) — ${dur === 'custom' ? minutes + ' min' : label}?`, { ok: 'Banir', danger: true }))) return;
    act('admin:ban', { scope, minutes, reason: $('#ac-ban-reason').value });
  };
  body.querySelectorAll('[data-unban]').forEach(b => b.onclick = async () => { const r = await rpc('admin:unban', { banId: b.dataset.unban }); if (r.ok) admRefresh(); });
  body.querySelectorAll('[data-mute]').forEach(b => b.onclick = () => act('admin:mute', { minutes: Number(b.dataset.mute) }));
  $('#ac-rename').onclick = async () => {
    const n = await promptDialog('Renomear', { label: 'Novo nome de exibição', value: u.profile.displayName, maxlength: 32 });
    if (n) act('admin:edit-profile', { displayName: n });
  };
  body.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => act('admin:edit-profile', { [b.dataset.clear]: true }));
  $('#ac-resetpw').onclick = async () => {
    if (!(await confirmDialog('Gerar senha temporária', `A senha atual de ${u.profile.displayName} para de funcionar e todas as sessões dela são encerradas. Passe a senha nova para a pessoa.`, { ok: 'Gerar' }))) return;
    act('admin:reset-password', {}, (r) => openModal({
      title: 'Senha temporária gerada', size: 'sm',
      body: `<p class="muted">Vale por 3 dias. Ao entrar, a pessoa escolhe uma senha nova.</p><div class="secret-row"><div><span class="muted small">Conta #${esc(id)}</span><code class="secret">${esc(r.tempPassword)}</code></div><button class="btn sm" id="tp-copy">${icon('copy', 15)}</button></div>`,
      onMount: (m) => m.el.querySelector('#tp-copy').onclick = () => copyText(r.tempPassword, 'Senha copiada.'),
      actions: [{ label: 'Pronto', kind: 'primary' }]
    }));
  };
  $('#ac-logout').onclick = () => act('admin:logout', {});
  $('#ac-give').onclick = () => act('admin:give-item', { itemId: $('#ac-item').value });
  $('#ac-take').onclick = () => act('admin:give-item', { itemId: $('#ac-item').value, remove: true });
  $('#ac-send-notice').onclick = () => { const text = $('#ac-notice').value.trim(); if (!text) return toast('Escreva o aviso.', 'error'); act('admin:notice', { text }); };
  $('#ac-purge').onclick = async () => {
    if (await confirmDialog('Apagar mensagens', `Apagar TODAS as ${fmtNum(u.messages)} mensagens de ${u.profile.displayName} em todos os canais e DMs? Não dá para desfazer.`, { ok: 'Apagar tudo', danger: true })) act('admin:purge-messages', {});
  };
}

function admProfileHtml(u) {
  const p = u.profile;
  const row = (label, value) => `<div class="kv"><span>${esc(label)}</span><b>${value}</b></div>`;
  const list = (arr, fmt = (x) => esc(x)) => arr.length ? `<div class="kv-list">${arr.map(x => `<code>${fmt(x)}</code>`).join('')}</div>` : '<span class="muted small">—</span>';
  return `<div class="adm-pcard">${profileCardHtml(p, { preview: false })}</div>
    <div class="kv-box">
      ${row('Número', `#${esc(p.id)}${u.isCreator ? ' · criador' : ''}${u.isAdmin ? ' · ADM' : ''}`)}
      ${row('Nome', esc(p.displayName))}
      ${u.legacyUsername ? row('Usuário antigo', '@' + esc(u.legacyUsername)) : ''}
      ${row('Conta criada', u.createdAt ? esc(new Date(u.createdAt).toLocaleString('pt-BR')) : '—')}
      ${row('Último acesso', u.online ? '<span class="ok-text">online agora</span>' : u.lastSeen ? esc(fmtStamp(u.lastSeen)) : '—')}
      ${row('Status escolhido', esc(STATUS_LABEL[u.realStatus] || u.realStatus))}
      ${row('Nível', `${esc(u.level)} <small class="muted">(${fmtNum(u.xp)} XP)</small>`)}
      ${row('Cristais', fmtNum(u.points))}
      ${row('GR', u.gr.active === 'none' ? 'Gratuito' : `${grLabel(u.gr.active)}${u.gr.lifetime ? ' vitalício' : ` · vence ${esc(new Date(u.gr.expiresAt).toLocaleDateString('pt-BR'))}`}`)}
      ${row('Senha', `${u.passwordMode === 'temp' ? `temporária · vence ${esc(new Date(u.passwordExpiresAt).toLocaleDateString('pt-BR'))}` : 'fixa'} · ${u.recoveryCodesLeft} códigos`)}
      ${row('Amigos', fmtNum(u.friends))}
      ${row('Mensagens', fmtNum(u.messages))}
      ${row('Arquivos enviados', `${fmtNum(u.uploads)} · ${fmtSize(u.uploadsBytes)}`)}
      ${u.globalMuteUntil > Date.now() ? row('Silenciado até', esc(fmtStamp(u.globalMuteUntil))) : ''}
    </div>
    <div class="kv-sec"><h4>Servidores (${u.servers.length})</h4>${u.servers.length ? u.servers.map(s => `<div class="kv-line">${esc(s.name)}${s.owner ? ' <span class="pill">dono</span>' : ''}</div>`).join('') : '<span class="muted small">—</span>'}</div>
    <div class="kv-sec"><h4>IPs usados</h4>${list(u.ips)}</div>
    <div class="kv-sec"><h4>Seriais de aparelho</h4>${list(u.devices)}</div>
    <div class="kv-sec"><h4>Sessões abertas (${u.sessions.length})</h4>${u.sessions.map(s => `<div class="kv-line small">${s.shell || /Electron/i.test(s.device) ? 'App' : 'Navegador'}${s.shell ? ' ' + esc(s.shell) : ''} · ${esc(s.ip || '')} · ${esc(fmtStamp(s.lastSeen))}</div>`).join('') || '<span class="muted small">—</span>'}</div>
    <div class="kv-sec"><h4>Denúncias recebidas (${u.reportsAgainst.length})</h4>${u.reportsAgainst.map(r => `<div class="kv-line small"><b>${esc(r.category)}</b> · por ${esc(r.reporter || '—')} · ${esc(fmtStamp(r.createdAt))}${r.messageContent ? `<br><span class="muted">"${esc(r.messageContent.slice(0, 120))}"</span>` : ''}</div>`).join('') || '<span class="muted small">Nenhuma.</span>'}</div>
    <div class="kv-sec"><h4>Moderação automática</h4>${u.flags.map(f => `<div class="kv-line small">${esc(verdictLabel(f.verdict))} · ${esc(f.kind)} · ${esc(fmtStamp(f.createdAt))}</div>`).join('') || '<span class="muted small">Nada registrado.</span>'}</div>
    <div class="kv-sec"><h4>Histórico de banimentos</h4>${u.bans.map(b => `<div class="kv-line small">${b.activeNow ? '<span class="pill red">ativo</span>' : '<span class="pill">encerrado</span>'} ${esc(admBanScope(b))} · ${esc(b.reason)} · por ${esc(b.byName)} · ${esc(fmtStamp(b.createdAt))}</div>`).join('') || '<span class="muted small">Nenhum.</span>'}</div>`;
}

// ======================= BANIMENTOS =======================
async function admBans(body) {
  body.innerHTML = `<div class="adm-page">
    <div class="row between wrap"><nav class="chips">${[['active', 'Ativos'], ['auto', 'Pela moderação automática'], ['all', 'Todos']].map(([k, l]) => `<button class="chip ${A.banFilter === k ? 'active' : ''}" data-bf="${k}">${l}</button>`).join('')}</nav></div>
    <article class="adm-card">
      <header>${icon('gavel', 17)}<h3>Banir por IP ou serial</h3><span class="muted small">Para quem não tem conta ou criou várias</span></header>
      <div class="row gap wrap"><input id="mb-ip" placeholder="IP (ex.: 192.168.0.25)" /><input id="mb-dev" placeholder="Serial do PC" />
        <select id="mb-dur" aria-label="Duração">${DURATIONS.filter(d => d[0] !== 'custom').map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <input id="mb-reason" placeholder="Motivo" class="grow" /><button class="btn danger" id="mb-go">Banir</button></div>
    </article>
    <div id="ban-list" class="ban-list"><div class="msg-loading">${icon('loader-circle', 20, 'spin')}</div></div>
  </div>`;
  body.querySelectorAll('[data-bf]').forEach(b => b.onclick = () => { A.banFilter = b.dataset.bf; renderAdmin(); });
  $('#mb-go').onclick = async () => {
    const dur = $('#mb-dur').value;
    const r = await rpc('admin:ban', { ip: $('#mb-ip').value.trim(), device: $('#mb-dev').value.trim(), minutes: dur === 'perm' ? null : Number(dur), reason: $('#mb-reason').value });
    if (r.ok) renderAdmin();
  };
  const res = await rpc('admin:bans', { filter: A.banFilter }, { silent: true });
  if (res.ok) await Promise.all([...new Set(res.bans.map(b => b.uid).filter(Boolean))].map(comPerfil)); // as fotos, antes de desenhar
  const box = $('#ban-list');
  if (!box || A.tab !== 'bans' || !body.isConnected) return;
  if (!res.ok || !res.bans.length) { box.innerHTML = emptyState('gavel', 'Nenhum banimento aqui', 'Banimentos aparecem nesta lista.'); return; }
  box.innerHTML = res.bans.map(b => `<article class="ban-row ${b.activeNow ? '' : 'over'}">
      <div class="ban-who">${b.uid ? `${avatarHtml(b.uid, 34)}<div><b>${esc(b.userName || '—')}</b><small>#${esc(b.uid)}</small></div>` : `<div class="avatar" style="--s:34px">${icon('server', 16)}</div><div><b>${esc(b.ip || 'Serial')}</b><small>${esc(b.device ? b.device.slice(0, 18) + '…' : '')}</small></div>`}</div>
      <div class="ban-info">
        <div class="row gap wrap">${b.auto ? `<span class="pill red">${icon('shield-alert', 11)} automático</span>` : ''}<span class="pill">${esc(admBanScope(b))}</span><span class="pill">${b.expiresAt ? 'até ' + esc(fmtStamp(b.expiresAt)) : 'permanente'}</span>${b.activeNow ? '' : '<span class="pill">encerrado</span>'}</div>
        <p>${esc(b.reason)}</p>
        <small class="muted">por ${esc(b.byName)} · ${esc(fmtStamp(b.createdAt))}${b.liftedAt ? ` · removido ${esc(fmtStamp(b.liftedAt))}` : ''}</small>
        ${b.flag ? `<div class="evidence"><button class="evid" data-evid="${esc(b.flag.id)}" title="Clique para ver"><img data-prova="${esc(b.flag.id)}" alt="" /><span>${icon('eye', 14)} Ver prova</span></button>
          <small class="muted">${esc(verdictLabel(b.flag.verdict))} · sexual ${b.flag.scores.sexual != null ? Math.round(b.flag.scores.sexual * 100) + '%' : '—'} · gore ${b.flag.scores.gore != null ? Math.round(b.flag.scores.gore * 100) + '%' : '—'}</small></div>` : ''}
      </div>
      <div class="ban-acts">${b.uid ? `<button class="btn sm" data-insp="${esc(b.uid)}">Inspecionar</button>` : ''}${b.activeNow ? `<button class="btn sm primary" data-unban="${esc(b.id)}">Remover ban</button>` : ''}</div>
    </article>`).join('');
  admCarregarProvas(box);
  box.querySelectorAll('[data-evid]').forEach(b => b.onclick = () => b.classList.toggle('show'));
  box.querySelectorAll('[data-unban]').forEach(b => b.onclick = async () => {
    if (!(await confirmDialog('Remover banimento', 'A pessoa poderá entrar de novo na hora.', { ok: 'Remover ban' }))) return;
    const r = await rpc('admin:unban', { banId: b.dataset.unban });
    if (r.ok) renderAdmin();
  });
  box.querySelectorAll('[data-insp]').forEach(b => b.onclick = () => admInspect(b.dataset.insp));
}

// ======================= LOJA =======================
const ITEM_HELP = {
  frame: 'Envie um PNG quadrado com fundo transparente: o anel/moldura em volta e o miolo vazio. O avatar aparece no meio.',
  theme: 'Envie a imagem do banner do cartão de perfil (de preferência 680×240).',
  effect: 'Envie um GIF animado ou PNG com fundo transparente. Ele fica por cima do banner do perfil.',
  badge: 'Envie um ícone pequeno e quadrado (PNG com fundo transparente fica melhor).',
  nameColor: 'Escolha as duas cores do gradiente do nome.',
  bubble: 'Escolha a cor da barra e do fundo das mensagens.',
  nameplate: 'Escolha duas cores para o gradiente atrás do nome, ou envie uma imagem larga (ex.: 600×100).',
  sound: 'Envie um som curto (MP3, WAV ou OGG, até 2 MB).'
};

function admShop(body) {
  const d = A.itemDraft || (A.itemDraft = { name: '', category: 'frame', rarity: 'rare', price: 5000, desc: '', grOnly: false, hidden: false, colors: ['#8b7cf6', '#ffb38a'], animated: false, image: null, sound: null, previewImage: null });
  const items = S.shop.items.filter(i => A.shopFilter === 'all' ? true : A.shopFilter === 'custom' ? !i.builtIn : i.hidden);
  const cat = d.category;
  body.innerHTML = `<div class="adm-shop">
    <article class="adm-card item-form">
      <header>${icon('package-plus', 17)}<h3>${A.editItem ? 'Editar item' : 'Novo item da loja'}</h3>${A.editItem ? '<button class="link small" id="if-cancel">Cancelar edição</button>' : ''}</header>
      <div class="grid-2">
        <label class="field"><span>Nome</span><input id="if-name" maxlength="40" value="${esc(d.name)}" placeholder="Ex.: Moldura Neon" /></label>
        <label class="field"><span>Tipo</span><select id="if-cat" ${A.editItem ? 'disabled' : ''}>${Object.entries(S.shop.categories).map(([k, v]) => `<option value="${k}" ${k === cat ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
        <label class="field"><span>Raridade</span><select id="if-rar">${Object.entries(S.shop.rarities).map(([k, v]) => `<option value="${k}" ${k === d.rarity ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
        <label class="field"><span>Preço (cristais)</span><input id="if-price" type="number" min="0" value="${esc(d.price)}" /></label>
      </div>
      <label class="field"><span>Descrição</span><input id="if-desc" maxlength="160" value="${esc(d.desc)}" placeholder="Uma frase curta sobre o item" /></label>
      <p class="note small">${icon('info', 14)} ${esc(ITEM_HELP[cat])}</p>
      ${['frame', 'theme', 'effect', 'badge', 'nameplate'].includes(cat) ? `<div class="row gap"><button class="btn sm" id="if-img">${icon('image-up', 15)} ${d.image || d.previewImage ? 'Trocar imagem' : 'Escolher imagem'}</button><span class="muted small">${d.image ? 'Imagem nova escolhida' : d.previewImage ? 'Usando a imagem atual' : 'Nenhuma imagem'}</span></div>` : ''}
      ${['nameColor', 'bubble', 'theme', 'nameplate'].includes(cat) ? `<div class="row gap"><span class="muted small">${cat === 'theme' ? 'Cor de fundo do cartão' : 'Cores'}</span><input type="color" id="if-c1" value="${esc(d.colors[0])}" />${cat !== 'theme' ? `<input type="color" id="if-c2" value="${esc(d.colors[1])}" />` : ''}${['nameColor', 'nameplate'].includes(cat) ? `<label class="check"><input type="checkbox" id="if-anim" ${d.animated ? 'checked' : ''} /> Animado</label>` : ''}</div>` : ''}
      ${cat === 'sound' ? `<div class="row gap"><button class="btn sm" id="if-snd">${icon('music', 15)} ${d.sound ? 'Trocar som' : 'Escolher som'}</button>${d.sound ? `<button class="btn sm" id="if-snd-play">${icon('volume-2', 15)} Ouvir</button>` : ''}</div>` : ''}
      <div class="row gap wrap"><label class="check"><input type="checkbox" id="if-gr" ${d.grOnly ? 'checked' : ''} /> Exclusivo GR</label><label class="check"><input type="checkbox" id="if-hidden" ${d.hidden ? 'checked' : ''} /> Criar escondido</label></div>
      <div class="if-preview"><span class="muted small">Prévia</span><div id="if-prev"></div></div>
      <div class="row end"><button class="btn primary" id="if-save">${A.editItem ? 'Salvar item' : 'Criar item'}</button></div>
    </article>
    <section class="adm-card">
      <header>${icon('package', 17)}<h3>Itens da loja</h3><nav class="chips inline">${[['all', 'Todos'], ['custom', 'Criados no painel'], ['hidden', 'Escondidos']].map(([k, l]) => `<button class="chip ${A.shopFilter === k ? 'active' : ''}" data-sf="${k}">${l}</button>`).join('')}</nav></header>
      <div class="adm-items">${items.map(i => `<div class="adm-item ${i.hidden ? 'is-hidden' : ''}">
        <div class="ai-prev">${itemPreviewHtml(i)}</div>
        <div class="ai-info"><b>${esc(i.name)}</b><small>${esc(S.shop.categories[i.category]?.label || i.category)} · ${fmtNum(i.price)} ${i.grOnly ? '· GR' : ''} ${i.builtIn ? '· fixo' : '· criado no painel'}${i.hidden ? ' · escondido' : ''}</small></div>
        <div class="ai-acts">
          <button class="btn sm" data-toggle-item="${esc(i.id)}" data-hide="${i.hidden ? '0' : '1'}">${i.hidden ? 'Mostrar' : 'Esconder'}</button>
          ${i.builtIn ? '' : `<button class="ghost-icon" data-edit-item="${esc(i.id)}" title="Editar">${icon('pencil', 16)}</button><button class="ghost-icon danger" data-del-item="${esc(i.id)}" title="Apagar">${icon('trash-2', 16)}</button>`}
        </div></div>`).join('') || '<p class="muted small pad">Nada por aqui.</p>'}</div>
    </section>
  </div>`;
  const sync = () => {
    d.name = $('#if-name').value; d.rarity = $('#if-rar').value; d.price = Number($('#if-price').value);
    d.desc = $('#if-desc').value; d.grOnly = $('#if-gr').checked; d.hidden = $('#if-hidden').checked;
    if ($('#if-c1')) d.colors[0] = $('#if-c1').value;
    if ($('#if-c2')) d.colors[1] = $('#if-c2').value;
    if ($('#if-anim')) d.animated = $('#if-anim').checked;
    drawItemPreview(d);
  };
  ['if-name', 'if-rar', 'if-price', 'if-desc', 'if-gr', 'if-hidden', 'if-c1', 'if-c2', 'if-anim'].forEach(x => { const el = $('#' + x); if (el) el.oninput = el.onchange = sync; });
  $('#if-cat').onchange = (e) => { sync(); d.category = e.target.value; renderAdmin(); };
  const img = $('#if-img');
  if (img) img.onclick = async () => {
    const f = await pickFile('image/png,image/jpeg,image/gif,image/webp');
    if (!f) return;
    if (f.size > 3 * 1024 * 1024) return toast('Imagem grande demais (máx. 3 MB).', 'error');
    d.image = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
    sync(); renderAdmin();
  };
  const snd = $('#if-snd');
  if (snd) snd.onclick = async () => {
    const f = await pickFile('audio/mpeg,audio/wav,audio/ogg,audio/webm');
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return toast('Som grande demais (máx. 2 MB).', 'error');
    d.sound = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
    sync(); renderAdmin();
  };
  const play = $('#if-snd-play');
  if (play) play.onclick = () => audioEngine.playUrl(d.sound);
  const cancel = $('#if-cancel');
  if (cancel) cancel.onclick = () => { A.editItem = null; A.itemDraft = null; renderAdmin(); };
  $('#if-save').onclick = async () => {
    sync();
    const payload = { itemId: A.editItem, name: d.name, category: d.category, rarity: d.rarity, price: d.price, desc: d.desc, grOnly: d.grOnly, hidden: d.hidden, colors: d.colors, animated: d.animated };
    if (d.image) payload.image = d.image;
    if (d.sound && d.sound.startsWith('data:')) payload.sound = d.sound;
    const r = await rpc('admin:shop-save', payload);
    if (r.ok) { A.editItem = null; A.itemDraft = null; }
  };
  body.querySelectorAll('[data-sf]').forEach(b => b.onclick = () => { A.shopFilter = b.dataset.sf; renderAdmin(); });
  body.querySelectorAll('[data-toggle-item]').forEach(b => b.onclick = () => rpc('admin:shop-toggle', { itemId: b.dataset.toggleItem, hidden: b.dataset.hide === '1' }));
  body.querySelectorAll('[data-del-item]').forEach(b => b.onclick = async () => {
    const it = shopItem(b.dataset.delItem);
    if (await confirmDialog('Apagar item', `Apagar "${it?.name}"? Ele some do inventário de quem comprou.`, { ok: 'Apagar', danger: true })) rpc('admin:shop-delete', { itemId: b.dataset.delItem });
  });
  body.querySelectorAll('[data-edit-item]').forEach(b => b.onclick = () => {
    const it = shopItem(b.dataset.editItem);
    if (!it) return;
    A.editItem = it.id;
    A.itemDraft = { name: it.name, category: it.category, rarity: it.rarity, price: it.price, desc: it.desc || '', grOnly: !!it.grOnly, hidden: !!it.hidden, colors: it.colors ? [...it.colors] : ['#8b7cf6', '#ffb38a'], animated: !!it.animated, image: null, sound: it.sound ? asset(it.sound) : null, previewImage: it.image || null };
    renderAdmin();
    $('#adm-body').scrollTop = 0;
  });
  drawItemPreview(d);
}

// prévia ao vivo do item que está sendo criado
function drawItemPreview(d) {
  const box = $('#if-prev');
  if (!box) return;
  const temp = { id: 'cpreview', name: d.name || 'Item', category: d.category, rarity: d.rarity, price: d.price, colors: d.colors, animated: d.animated, image: d.image || d.previewImage, sound: d.sound, builtIn: false, icon: 'sparkles' };
  let el = document.getElementById('preview-item-css');
  if (!el) { el = document.createElement('style'); el.id = 'preview-item-css'; document.head.appendChild(el); }
  el.textContent = temp.image || ['nameColor', 'bubble', 'nameplate'].includes(temp.category) ? customItemCss(temp).replace(/url\("(data:[^"]+)"\)/, (m) => m) : '';
  if (temp.category === 'badge') {
    box.innerHTML = `<div class="prev-center"><span class="prev-badge r-${esc(temp.rarity)}">${temp.image ? `<img src="${esc(/^data:/.test(temp.image) ? temp.image : asset(temp.image))}" alt="" />` : icon('sparkles', 30)}</span></div>`;
    return;
  }
  if (temp.category === 'sound') { box.innerHTML = `<div class="prev-center"><span class="prev-badge">${icon('music', 30)}</span></div>`; return; }
  if (['bubble', 'nameColor', 'nameplate'].includes(temp.category)) { box.innerHTML = itemPreviewHtml(temp); return; }
  const p = { ...S.me, equipped: { ...S.me.equipped, [temp.category]: temp.image ? 'cpreview' : null } };
  box.innerHTML = `<div class="if-card">${profileCardHtml(p, { preview: true })}</div>`;
}

// ======================= PLATAFORMA =======================
// O banco pode começar a falhar no meio da sessão (disco cheio, permissão, SQLite travado).
// Enquanto o painel estiver aberto, mostramos o estado real em vez da foto do login.
function watchDatabaseHealth() {
  clearInterval(healthTimer);
  healthTimer = setInterval(async () => {
    const pill = $('#db-health-pill');
    if (A.tab !== 'platform' || !S.ready || !pill) { clearInterval(healthTimer); healthTimer = null; return; }
    try {
      const r = await fetch(`${S.serverUrl}/api/health`, { cache: 'no-store' });
      if (!r.ok) throw new Error('health fora');
      const h = await r.json();
      const ok = h.saving !== false;
      pill.className = 'pill ' + (ok ? 'ok' : 'red');
      pill.textContent = ok ? 'gravando normal' : 'falha ao gravar';
      const last = $('#db-health-last');
      if (last) last.textContent = `verificado às ${new Date().toLocaleTimeString('pt-BR')}`;
      if (!ok && !pill.dataset.warned) toast('O banco não está gravando. Baixe um backup e avise a equipe.', 'error');
      if (ok) delete pill.dataset.warned; else pill.dataset.warned = '1';
    } catch {}
  }, 30000);
}

async function admPlatform(body) {
  body.innerHTML = `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`;
  const res = await rpc('admin:overview');
  if (!res.ok || A.tab !== 'platform') return;
  A.overview = res;
  const st = res.stats, am = res.automod, ms = res.automodStatus;
  const stat = (label, value, ic) => `<div class="stat">${icon(ic, 18)}<b>${value}</b><span>${esc(label)}</span></div>`;
  const statusTxt = (x) => ({ pronto: '<span class="ok-text">pronto</span>', carregando: 'carregando…', erro: `<span class="err-text">erro</span>`, desligado: 'desligado', 'não instalado': 'não instalado (opcional)', 'em espera': 'em espera (carrega só quando uma imagem é enviada)' }[x.status] || x.status) + (x.error && x.status !== 'não instalado' ? ` <small class="muted">(${esc(x.error)})</small>` : '');
  const actSel = (k) => `<select id="am-${k}-act" aria-label="O que fazer">${[['ban', 'Banir permanentemente'], ['block', 'Só bloquear a imagem'], ['off', 'Não verificar']].map(([v, l]) => `<option value="${v}" ${am[k].action === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  body.innerHTML = `<div class="adm-page">
    <div class="stats">${stat('Contas', fmtNum(st.users), 'users')}${stat('Online agora', fmtNum(st.online), 'radio')}${stat('Novas hoje', fmtNum(st.newToday), 'user-plus')}${stat('Servidores', fmtNum(st.servers), 'server')}${stat('Mensagens', fmtNum(st.messages), 'message-square')}${stat('Arquivos', fmtSize(st.uploadsBytes), 'hard-drive')}${stat('Com GR', fmtNum(st.grActive), 'gem')}${stat('Banidos agora', fmtNum(st.bansActive), 'gavel')}</div>
    <div class="adm-grid2">
      <article class="adm-card">
        <header>${icon('shield-alert', 17)}<h3>Moderação automática de imagens</h3><label class="switch-row inline"><input type="checkbox" class="switch" id="am-on" aria-label="Moderação automática de imagens" ${am.enabled ? 'checked' : ''} /></label></header>
        ${[ms.sexual, ms.gore].some(x => x.status === 'não instalado') ? '<p class="note small">' + icon('info', 14) + '<span>As bibliotecas de análise não estão instaladas neste servidor, então as imagens passam sem verificação. Isso não é um erro: são opcionais e grandes. Para usar, rode <code>npm run moderacao:instalar</code> na pasta do projeto e reinicie.</span></p>' : ''}
        <p class="muted small">Analisa toda imagem enviada (anexos, avatares, banners e ícones de servidor) antes de ela aparecer. ADMs não são analisados. Os modelos de IA só sobem quando a primeira imagem é enviada e descarregam sozinhos após 3 min sem uso — assim o servidor fica leve.</p>
        <div class="am-row"><div><b>Conteúdo sexual</b><small class="muted">Modelo NSFWJS · ${statusTxt(ms.sexual)}</small></div>${actSel('sexual')}<label class="am-th"><span>Sensibilidade</span><input type="range" id="am-sexual-th" min="0.5" max="0.99" step="0.01" value="${am.sexual.threshold}" /><b id="am-sexual-v">${Math.round(am.sexual.threshold * 100)}%</b></label></div>
        <div class="am-row"><div><b>Gore / violência gráfica</b><small class="muted">Modelo CLIP · ${statusTxt(ms.gore)}</small></div>${actSel('gore')}<label class="am-th"><span>Sensibilidade</span><input type="range" id="am-gore-th" min="0.5" max="0.99" step="0.01" value="${am.gore.threshold}" /><b id="am-gore-v">${Math.round(am.gore.threshold * 100)}%</b></label></div>
        <p class="muted small">A porcentagem é a certeza mínima do modelo para agir. Mais alta = menos engano, mas deixa passar mais coisa.</p>
        <div class="row end"><button class="btn primary" id="am-save">Salvar moderação</button></div>
      </article>
      <article class="adm-card">
        <header>${icon('megaphone', 17)}<h3>Comunicado geral</h3></header>
        <p class="muted small">Aparece numa faixa no topo do app para todo mundo, até a pessoa fechar.</p>
        <textarea id="an-text" rows="3" maxlength="300" placeholder="Ex.: Manutenção hoje às 22h">${esc(res.announcement?.text || '')}</textarea>
        <div class="row end gap">${res.announcement ? '<button class="btn" id="an-clear">Remover comunicado</button>' : ''}<button class="btn primary" id="an-save">Publicar</button></div>
        <hr class="sep" />
        <header>${icon('bell', 17)}<h3>Aviso para quem está online</h3></header>
        <textarea id="na-text" rows="2" maxlength="500" placeholder="Abre uma janela para todo mundo online agora"></textarea>
        <div class="row end"><button class="btn primary" id="na-send">Enviar aviso</button></div>
      </article>
      ${S.me.id === '1' ? `<article class="adm-card">
        <header>${icon('phone', 17)}<h3>Ligação de aviso</h3><label class="switch-row inline"><input type="checkbox" class="switch" id="lig-on" aria-label="Ligação de aviso" ${res.ligarNoErro ? 'checked' : ''} /></label></header>
        <p class="muted small">Se o banco parar de gravar, o servidor der erro ou o app falhar para alguém, o NiteGR toca aqui como uma chamada e uma voz conta o que houve. Só toca com o app aberto. Com ele fechado, você vê a ligação perdida quando voltar.</p>
        <div class="row end"><button class="btn" id="lig-teste">${icon('phone', 15)} Me liga pra testar</button></div>
      </article>` : ''}
      <article class="adm-card">
        <header>${icon('refresh-cw', 17)}<h3>Atualizações do app</h3></header>
        <p class="muted small">NiteGR <b>${esc(S.release)}</b> · arquivos <code>${esc(res.appVersion)}</code>. Quando os arquivos do app mudam no servidor, todo mundo recebe o aviso sozinho. Use o botão abaixo para obrigar todo mundo a recarregar agora.</p>
        <div class="row end"><button class="btn" id="fu-go">${icon('refresh-cw', 15)} Atualizar todo mundo agora</button></div>
      </article>
      <article class="adm-card">
        <header>${icon('hard-drive', 17)}<h3>Banco de dados</h3><span id="db-health-pill" class="pill ${res.database.saving ? 'ok' : 'red'}">${res.database.saving ? 'gravando normal' : 'falha ao gravar'}</span></header>
        <div class="kv compact">
          <span>Tipo</span><b>${res.database.driver === 'json' ? 'Arquivo JSON (modo reserva)' : 'SQLite (' + esc(res.database.driver) + ')'}</b>
          <span>Arquivo</span><code class="path">${esc(res.database.path)}</code>
          ${res.database.counts ? `<span>Guardado</span><b>${fmtNum(res.database.counts.usuarios)} contas · ${fmtNum(res.database.counts.mensagens)} mensagens · ${fmtNum(res.database.counts.sessoes)} sessões</b>` : ''}
          <span>Backups</span><b>${res.database.backups} ${res.database.lastBackup ? `· último: ${esc(res.database.lastBackup)}` : ''}</b>
          ${res.database.cofre ? `<span>Cofre</span><b>${res.database.cofre.guardadoEm ? `última cópia: ${esc(fmtStamp(res.database.cofre.guardadoEm))}` : 'fazendo a primeira cópia'}${res.database.cofre.pendente ? ' · guardando as últimas mudanças' : ''}</b>` : ''}
        </div>
        ${res.database.driver === 'json' ? '<p class="muted small err-text">O Node.js do servidor é antigo e não tem SQLite. Instale o Node 22 ou mais novo (ou rode "npm install") e reinicie o servidor.</p>' : `<p class="muted small">Backup automático ao ligar o servidor e a cada ${res.database.backupHours || 2} horas (guarda os ${res.database.keepBackups || 48} mais recentes). Cada backup passa por checagem de integridade antes de ser aceito.${res.database.backupMirror ? ` Espelho em <code>${esc(res.database.backupMirror)}</code>.` : ''}</p>`}
        ${avisoDeBackup(res.database)}
        <div class="row end gap">
          <button class="btn" id="db-backup" ${S.me.isFixedAdmin ? '' : 'disabled'}>${icon('hard-drive', 15)} Guardar cópia no servidor</button>
          <button class="btn" id="db-download-leve" ${S.me.isFixedAdmin ? '' : 'disabled'}>${icon('download', 15)} Baixar sem as fotos</button>
          <button class="btn primary" id="db-download" ${S.me.isFixedAdmin ? '' : 'disabled'}>${icon('download', 15)} Baixar backup</button>
        </div>
        ${S.me.id === '1' && res.database.driver !== 'json' ? `<hr class="sep" />
        <header>${icon('history', 17)}<h3>Restaurar um backup</h3></header>
        <p class="muted small">Troca tudo que está aqui pelo que está no arquivo. Antes disso, o servidor guarda uma cópia do que existe agora.</p>
        <div class="row end"><button class="btn" id="db-restaurar">${icon('undo-2', 15)} Restaurar backup</button></div>` : ''}
        <small id="db-health-last" class="muted">health verificado ao abrir o painel</small>
      </article>
      ${cartaoDaIaDoPc()}
      <article class="adm-card">
        <header>${icon('shield-alert', 17)}<h3>Imagens bloqueadas recentemente</h3></header>
        <div class="flag-list">${res.flags.length ? res.flags.map(f => `<div class="flag-row">
          <button class="evid sm" data-evid title="Clique para ver"><img data-prova="${esc(f.id)}" alt="" /><span>${icon('eye', 13)}</span></button>
          <div><b>${esc(f.userName)}</b> <small class="muted">#${esc(f.uid)}</small><br><small class="muted">${esc(verdictLabel(f.verdict))} · ${esc(f.kind)} · ${esc(fmtStamp(f.createdAt))}${f.banActive ? ' · banido' : ''}</small></div>
          <button class="btn sm" data-insp="${esc(f.uid)}">Inspecionar</button></div>`).join('') : '<p class="muted small">Nada bloqueado até agora.</p>'}</div>
      </article>
    </div>
  </div>`;
  for (const k of ['sexual', 'gore']) $(`#am-${k}-th`).oninput = (e) => { $(`#am-${k}-v`).textContent = Math.round(e.target.value * 100) + '%'; };
  $('#am-save').onclick = () => rpc('admin:automod', {
    enabled: $('#am-on').checked,
    sexual: { action: $('#am-sexual-act').value, threshold: Number($('#am-sexual-th').value) },
    gore: { action: $('#am-gore-act').value, threshold: Number($('#am-gore-th').value) }
  }).then(r => r.ok && renderAdmin());
  $('#an-save').onclick = () => rpc('admin:announcement', { text: $('#an-text').value }).then(r => r.ok && renderAdmin());
  const clr = $('#an-clear');
  if (clr) clr.onclick = () => rpc('admin:announcement', { text: '' }).then(r => r.ok && renderAdmin());
  $('#na-send').onclick = () => { const t = $('#na-text').value.trim(); if (!t) return toast('Escreva o aviso.', 'error'); rpc('admin:notice', { id: 'all', text: t }).then(r => { if (r.ok) $('#na-text').value = ''; }); };
  if ($('#lig-on')) {
    $('#lig-on').onchange = (e) => rpc('admin:ligacao', { ligado: e.target.checked });
    $('#lig-teste').onclick = () => rpc('admin:ligacao', { teste: true });
  }
  $('#fu-go').onclick = async () => { if (await confirmDialog('Atualizar todo mundo', 'Quem está online recarrega o app agora (quem está em call recarrega ao sair).', { ok: 'Atualizar' })) rpc('admin:force-update'); };
  cuidarDoCartaoDaIa();
  $('#db-backup').onclick = async () => { const r = await rpc('admin:backup'); if (r.ok) renderAdmin(); };
  for (const [id, completo] of [['#db-download', true], ['#db-download-leve', false]]) {
    $(id).onclick = async () => { if (await baixarBackup($(id), completo) && A.tab === 'platform') renderAdmin(); };
  }
  if ($('#db-restaurar')) $('#db-restaurar').onclick = () => abrirRestauracao();
  admCarregarProvas(body);
  body.querySelectorAll('[data-evid]').forEach(b => b.onclick = () => b.classList.toggle('show'));
  body.querySelectorAll('[data-insp]').forEach(b => b.onclick = () => admInspect(b.dataset.insp));
  watchDatabaseHealth();
}

// ======================= EQUIPE ADM =======================
async function admTeam(body) {
  body.innerHTML = `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`;
  const res = await rpc('admin:overview');
  if (!res.ok || A.tab !== 'team') return;
  A.overview = res;
  const row = (a) => `<div class="team-row">
      ${a.name ? avatarHtml(a.id, 34) : `<div class="avatar" style="--s:34px">?</div>`}
      <div class="grow"><b>${esc(a.name || 'Conta ainda não criada')}</b> <small class="muted">#${esc(a.id)}</small><br>
        <small class="muted">${a.fixed ? (a.id === '1' ? 'Criador · ADM fixo' : 'ADM fixo') : 'Promovido pelo painel'}${a.online ? ' · <span class="ok-text">online</span>' : ''}</small></div>
      ${a.name ? `<button class="btn sm" data-insp="${esc(a.id)}">Inspecionar</button>` : ''}
      ${!a.fixed && res.canDemote ? `<button class="btn sm danger" data-demote="${esc(a.id)}" data-name="${esc(a.name || '')}">Remover de Admin</button>` : ''}
    </div>`;
  body.innerHTML = `<div class="adm-page adm-team">
    <article class="adm-card promote-card">
      <header>${icon('diamond', 17)}<h3>Promover para Admin do NiteGR</h3></header>
      ${res.canPromote ? `<p class="muted small">Coloque o número da pessoa. Ela ganha a aba ADM na hora.</p>
      <div class="promote-row">
        <label class="field grow"><span>Número da conta</span><div class="id-input"><span>#</span><input id="tm-id" inputmode="numeric" placeholder="6" /></div></label>
        <button class="btn primary" id="tm-promote">${icon('diamond', 15)} Promover para Admin do NiteGR</button>
      </div>` : '<p class="muted small">Só os ADMs fixos (#1, #2 e #3) podem promover alguém. Peça para um deles.</p>'}
      <p class="muted small">Os IDs fixos nunca perdem o cargo. Quem foi promovido só pode ser removido pelo criador (#1).</p>
    </article>
    <article class="adm-card">
      <header>${icon('users', 17)}<h3>Equipe atual</h3><span class="muted small">${res.admins.length} ADMs</span></header>
      <div class="team-list">${res.admins.map(row).join('')}</div>
    </article>
  </div>`;
  const go = $('#tm-promote');
  if (go) {
    const input = $('#tm-id');
    const run = async () => {
      const id = input.value.replace(/\D/g, '');
      if (!id) return toast('Coloque o número da pessoa.', 'error');
      await comPerfil(id);
      const known = S.profiles[id]?.displayName;
      if (await admPromote(id, known)) renderAdmin();
    };
    go.onclick = run;
    input.onkeydown = (e) => { if (e.key === 'Enter') run(); };
  }
  body.querySelectorAll('[data-demote]').forEach(b => b.onclick = async () => { if (await admDemote(b.dataset.demote, b.dataset.name)) renderAdmin(); });
  body.querySelectorAll('[data-insp]').forEach(b => b.onclick = () => admInspect(b.dataset.insp));
  hydrateIcons(body);
}

// ======================= REGISTRO =======================
async function admLog(body) {
  body.innerHTML = `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`;
  const res = await rpc('admin:log');
  if (!res.ok || A.tab !== 'log') return;
  body.innerHTML = `<div class="adm-page"><article class="adm-card"><header>${icon('history', 17)}<h3>Tudo que a equipe e a moderação automática fizeram</h3></header>
    <div class="audit">${res.log.map(l => `<div class="audit-row">${l.actorId === 'auto' ? `<div class="avatar" style="--s:26px">${icon('shield-alert', 13)}</div>` : avatarHtml(l.actorId, 26)}<span><b>${esc(l.actorName)}</b> — ${esc(l.action)}</span><small class="muted">${esc(fmtStamp(l.createdAt))}</small>${l.targetId ? `<button class="btn sm" data-insp="${esc(l.targetId)}">Ver</button>` : ''}</div>`).join('') || '<p class="muted">Nada registrado ainda.</p>'}</div></article></div>`;
  body.querySelectorAll('[data-insp]').forEach(b => b.onclick = () => admInspect(b.dataset.insp));
}
