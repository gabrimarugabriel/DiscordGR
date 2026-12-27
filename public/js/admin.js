// Servidores: criar, entrar, convites, canais e administração (cargos, membros, moderação).
const PERM_INFO = {
  ADMINISTRATOR: ['Administrador', 'Acesso total. Só quem é dono pode conceder.'],
  MANAGE_SERVER: ['Gerenciar servidor', 'Mudar nome, ícone e convites.'],
  MANAGE_CHANNELS: ['Gerenciar canais', 'Criar, editar e apagar canais. Postar em anúncios.'],
  MANAGE_ROLES: ['Gerenciar cargos', 'Criar cargos e dar cargos abaixo do seu.'],
  MANAGE_MESSAGES: ['Gerenciar mensagens', 'Apagar e fixar mensagens de qualquer pessoa.'],
  SEND_MESSAGES: ['Enviar mensagens', 'Conversar nos canais de texto.'],
  MENTION_EVERYONE: ['Mencionar @everyone', 'Notificar todo mundo de uma vez.'],
  CONNECT_VOICE: ['Entrar em salas de voz', 'Falar e ouvir nas calls.'],
  STREAM_SCREEN: ['Transmitir tela', 'Compartilhar a tela nas calls.'],
  KICK_MEMBERS: ['Expulsar membros', 'Tirar alguém do servidor.'],
  BAN_MEMBERS: ['Banir membros', 'Impedir alguém de voltar.'],
  TIMEOUT_MEMBERS: ['Castigo', 'Deixar alguém sem falar por um tempo.'],
  CREATE_INVITE: ['Criar convites', 'Gerar códigos para chamar pessoas.']
};

// Modelos de servidor: cada um já nasce com as salas que esse tipo de grupo usa.
const MODELOS_DE_SERVIDOR = {
  amigos: ['Amigos', 'smile', 'Papo do dia a dia, fotos e rolês', [
    ['text', 'geral', 'Conversa do dia a dia'], ['text', 'fotos e memes', 'Manda ver'], ['text', 'rolês', 'Quem vai, onde e que horas'],
    ['voice', 'Sofá'], ['voice', 'Sessão de filme']]],
  jogos: ['Jogos', 'gamepad-2', 'Montar time, mostrar clipe, entrar em call', [
    ['text', 'geral', 'Conversa livre'], ['text', 'montar time', 'Diga o jogo, o horário e quantas vagas'], ['text', 'clipes', 'As melhores jogadas'],
    ['voice', 'Sala principal'], ['voice', 'Time 1'], ['voice', 'Time 2']]],
  estudos: ['Estudos', 'scroll-text', 'Turma, dúvidas, material e provas', [
    ['text', 'geral', 'Conversa da turma'], ['announcement', 'provas e prazos', 'Datas que ninguém pode esquecer'], ['text', 'dúvidas', 'Pergunte sem vergonha'], ['text', 'materiais', 'Resumos, links e arquivos'],
    ['voice', 'Estudo em grupo'], ['voice', 'Sala silenciosa']]],
  familia: ['Família', 'house', 'Avisos, fotos e a lista do mercado', [
    ['text', 'geral', 'Conversa da família'], ['text', 'fotos', 'Um álbum só nosso'], ['text', 'lista do mercado', 'O que está faltando em casa'], ['announcement', 'avisos', 'Recados importantes'],
    ['voice', 'Sala de casa']]],
  vazio: ['Do zero', 'plus', 'Um canal e uma sala, o resto é com você', [
    ['text', 'geral', ''], ['voice', 'Sala de voz']]]
};

function createServerDialog(modelo = 'amigos') {
  openModal({
    title: 'Criar servidor', size: 'md', cls: 'novo-servidor',
    body: `<p class="muted">Um lugar seu, com salas de texto e de voz. Escolha o jeito dele e mude o que quiser depois.</p>
      <button type="button" class="link small tenho-convite" id="ns-convite">${icon('link', 15)} Tenho um convite</button>
      <div class="modelos" role="radiogroup" aria-label="Modelo do servidor">${Object.entries(MODELOS_DE_SERVIDOR).map(([k, [nome, ic, desc]]) =>
        `<button type="button" class="modelo m-${k}" role="radio" data-modelo="${k}">${icon(ic, 22)}<b>${nome}</b><small>${desc}</small></button>`).join('')}</div>
      <div class="modelo-salas" id="ns-salas" aria-live="polite"></div>
      <label class="field"><span>Nome do servidor</span><input id="ns-name" maxlength="60" placeholder="Servidor de ${esc(S.me.displayName)}" /></label>`,
    onMount: (m) => {
      const escolher = (k) => {
        modelo = k;
        m.el.querySelectorAll('[data-modelo]').forEach(b => { b.classList.toggle('on', b.dataset.modelo === k); b.setAttribute('aria-checked', String(b.dataset.modelo === k)); });
        m.el.querySelector('#ns-salas').innerHTML = `<span class="muted small">Já vem com</span>${MODELOS_DE_SERVIDOR[k][3].map(([type, nome]) => `<span class="sala">${icon(channelIcon({ type }), 14)}<span>${nome}</span></span>`).join('')}`;
      };
      m.el.querySelectorAll('[data-modelo]').forEach(b => b.onclick = () => escolher(b.dataset.modelo));
      m.el.querySelector('#ns-convite').onclick = () => { m.close(); joinServerDialog(); };
      m.el.querySelector('#ns-name').onkeydown = (e) => { if (e.key === 'Enter') m.el.querySelector('[data-modal-action="1"]').click(); };
      escolher(MODELOS_DE_SERVIDOR[modelo] ? modelo : 'amigos');
    },
    actions: [{ label: 'Cancelar' }, { label: 'Criar servidor', kind: 'primary', fn: async (m) => {
      // os nomes das salas nascem no idioma de quem cria
      const channels = MODELOS_DE_SERVIDOR[modelo][3].map(([type, name, topic]) => ({ type, name: traduzir(name), topic: topic ? traduzir(topic) : '' }));
      const res = await rpc('server:create', { name: m.el.querySelector('#ns-name').value.trim() || `Servidor de ${S.me.displayName}`, channels });
      if (res.ok) setTimeout(() => { openServer(res.serverId); inviteDialog(activeServer(), { novo: true }); }, 160);
      return res.ok;
    } }]
  });
}

// ---------------- convites ----------------
const linkDoConvite = (code) => `${S.serverUrl}/convite/${code}`;
const linkDeAmigo = () => `${S.serverUrl}/amigo/${S.me.id}`;
// Quem roda o servidor no próprio PC mandaria um link que não abre para mais ninguém.
function avisoDoEndereco() {
  const h = new URL(S.serverUrl).hostname;
  if (/^(localhost|.*\.localhost|127\..*|\[::1\])$/.test(h)) return 'Este endereço só abre neste computador.';
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return 'Este endereço só abre para quem está na mesma rede que você.';
  return '';
}
const avisoDoEnderecoHtml = () => (avisoDoEndereco() ? `<p class="aviso-endereco">${icon('triangle-alert', 16)}<span>${avisoDoEndereco()}</span></p>` : '');
// A folha de compartilhar do aparelho; onde ela não existe, o botão nem aparece.
const podeCompartilhar = () => typeof navigator.share === 'function';
async function compartilharLink(text, url) {
  try { await navigator.share({ title: 'NiteGR', text: traduzir(text), url }); }
  catch (e) { if (e.name !== 'AbortError') copyText(url, 'Link copiado. Agora é só colar na conversa.'); }
}

function conviteHtml(i) {
  return `<div class="convite-card"><div class="avatar" style="--s:52px;--tint:${tintFor(i.serverId)}">${i.icon ? `<img src="${esc(asset(i.icon))}" alt="" />` : `<span>${esc(initials(i.name))}</span>`}</div>
    <div><b data-nt>${esc(i.name)}</b><small><i class="status-dot inline s-online"></i><span>${i.online} online</span><i class="status-dot inline s-offline"></i><span>${i.members} ${i.members === 1 ? 'membro' : 'membros'}</span></small></div></div>`;
}

// Quem acabou de entrar cai na conversa. No iPhone openServer mostra só a lista de canais, e a pessoa nova não saberia onde tocar.
function chegarNoServidor(id) {
  openServer(id);
  const canal = S.servers.find(s => s.id === id)?.channels.find(c => c.type !== 'voice');
  if (canal && !S.activeChannelId) openChannel(canal.id);
}

function joinServerDialog(code = '') {
  let espera = null;
  openModal({
    title: code ? 'Você recebeu um convite' : 'Entrar em um servidor', size: 'sm',
    body: `<label class="field ${code ? 'hidden' : ''}"><span>Link ou código do convite</span><input id="js-code" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Cole aqui o que te mandaram" value="${esc(code)}" /></label>
      <div id="js-prev" class="af-preview" aria-live="polite"></div>`,
    onMount: (m) => {
      const inp = m.el.querySelector('#js-code'), prev = m.el.querySelector('#js-prev'), ok = m.el.querySelector('[data-modal-action="1"]');
      const ver = async () => {
        const valor = inp.value.trim();
        if (!valor) { prev.innerHTML = ''; return; }
        const r = await rpc('invite:info', { code: valor }, { silent: true });
        if (inp.value.trim() !== valor) return;
        prev.innerHTML = r.ok ? conviteHtml(r) + (r.joined ? '<p class="muted small">Você já está neste servidor.</p>' : '') : `<p class="err-text">${esc(r.error)}</p>`;
        ok.textContent = r.ok && r.joined ? 'Abrir' : 'Entrar'; ok.disabled = !!code && !r.ok;
      };
      inp.oninput = () => { clearTimeout(espera); espera = setTimeout(ver, 300); };
      inp.onkeydown = (e) => { if (e.key === 'Enter') ok.click(); };
      ver();
      if (code) setTimeout(() => ok.focus(), 60);
    },
    actions: [{ label: code ? 'Agora não' : 'Cancelar' }, { label: 'Entrar', kind: 'primary', fn: async (m) => {
      const res = await rpc('server:join', { code: m.el.querySelector('#js-code').value });
      if (res.ok) setTimeout(() => chegarNoServidor(res.serverId), 160);
      return res.ok;
    } }]
  });
}

async function inviteDialog(srv, { novo = false } = {}) {
  if (!srv) return;
  const res = await rpc('invite:create', { serverId: srv.id });
  if (!res.ok) return;
  const link = linkDoConvite(res.code);
  const fora = S.me.friends.filter(f => !srv.members[f]);
  openModal({
    title: novo ? 'Servidor pronto. Chame a galera' : `Convidar para ${srv.name}`, size: 'sm',
    body: `<p class="muted">Quem abrir este link entra com um clique. Se a pessoa não tiver conta, ela cria na hora.</p>
      <div class="link-row"><input id="inv-link" readonly data-nt value="${esc(link)}" aria-label="Link do convite" /><button class="btn primary" id="inv-copy">${icon('copy', 16)} Copiar link</button></div>
      ${podeCompartilhar() ? `<button class="btn wide" id="inv-share">${icon('send', 16)} Compartilhar</button>` : ''}
      ${avisoDoEnderecoHtml()}
      <p class="muted small convite-codigo"><span>Ou passe só o código:</span> <button class="id-chip" id="inv-code" title="Copiar código" data-nt>${esc(res.code)} ${icon('copy', 12)}</button></p>
      ${S.me.friends.length ? `<div class="field"><span>Mandar para um amigo</span><div class="pick-list">${fora.map(f => `<div class="pick-item">${avatarHtml(f, 30, { status: true })}<span class="uname">${esc(prof(f).displayName)}</span><button class="btn sm" data-inv-to="${esc(f)}">Enviar</button></div>`).join('') || '<p class="muted small">Todos os seus amigos já estão aqui.</p>'}</div></div>` : ''}`,
    onMount: (m) => {
      const campo = m.el.querySelector('#inv-link'), copiar = m.el.querySelector('#inv-copy');
      campo.onclick = () => campo.select();
      copiar.onclick = () => copyText(link, 'Link copiado. Agora é só colar na conversa.');
      const mandar = m.el.querySelector('#inv-share');
      if (mandar) mandar.onclick = () => compartilharLink(`Entra no ${srv.name} comigo no NiteGR:`, link);
      setTimeout(() => copiar.focus(), 60);
      m.el.querySelector('#inv-code').onclick = () => copyText(res.code, 'Código copiado.');
      m.el.querySelectorAll('[data-inv-to]').forEach(b => b.onclick = async () => {
        b.disabled = true;
        const dm = await rpc('dm:open', { id: b.dataset.invTo });
        const r = dm.ok && await rpc('message:send', { channelId: dm.channelId, content: `Entra no **${srv.name}**! ${link}` });
        if (r?.ok) b.textContent = 'Enviado'; else b.disabled = false;
      });
    }
  });
}

function serverMenu(el, srv = activeServer(), x, y) {
  if (!srv) return;
  const r = el.getBoundingClientRect();
  const owner = srv.ownerId === S.me.id;
  const items = [
    srv.id !== 'srv-geral' && { label: 'Convidar pessoas', icon: 'user-plus', fn: () => inviteDialog(srv) }, // no suporte todo mundo já está
    (canI('MANAGE_SERVER', srv) || canI('MANAGE_ROLES', srv) || canI('BAN_MEMBERS', srv) || canI('KICK_MEMBERS', srv)) && { label: 'Configurações do servidor', icon: 'settings', fn: () => openServerSettings(srv.id) },
    canI('MANAGE_CHANNELS', srv) && { label: 'Criar canal', icon: 'plus', fn: () => channelDialog(srv, null, 'text') },
    { label: 'Marcar tudo como lido', icon: 'check', fn: () => { for (const [cid, u] of S.unread) if (u.serverId === srv.id) S.unread.delete(cid); rpc('channel:read', { serverId: srv.id }, { silent: true }); renderAll(); } },
    itemDeSilencio(srv.id, x ?? r.left + 8, y ?? r.bottom + 6),
    !owner && srv.id !== 'srv-geral' && '-',
    !owner && srv.id !== 'srv-geral' && { label: 'Sair do servidor', icon: 'log-out', danger: true, fn: async () => { if (await confirmDialog('Sair do servidor', `Sair de "${srv.name}"? Você só volta com um convite.`, { ok: 'Sair', danger: true })) rpc('server:leave', { serverId: srv.id }); } }
  ];
  openMenu(x ?? r.left + 8, y ?? r.bottom + 6, items);
}

// criar ou editar canal
function channelDialog(srv, channelId, type = 'text') {
  if (!srv) return;
  const ch = channelId ? srv.channels.find(c => c.id === channelId) : null;
  const t = ch?.type || type;
  const roles = srv.roles.filter(r => r.id !== 'role-everyone');
  openModal({
    title: ch ? `Editar ${t === 'voice' ? 'sala' : 'canal'}` : 'Criar canal', size: 'sm',
    body: `${ch ? '' : `<div class="segmented three" id="cd-type">${[['text', 'hash', 'Texto'], ['announcement', 'megaphone', 'Anúncios'], ['voice', 'volume-2', 'Voz']].map(([k, ic, l]) => `<button type="button" class="seg ${t === k ? 'active' : ''}" data-v="${k}">${icon(ic, 18)}<strong>${l}</strong></button>`).join('')}</div>`}
      <label class="field"><span>Nome</span><input id="cd-name" maxlength="40" value="${esc(ch?.name || '')}" placeholder="${t === 'voice' ? 'Sala de jogo' : 'novo-canal'}" /></label>
      <label class="field ${t === 'voice' ? 'hidden' : ''}" id="cd-topic-f"><span>Descrição</span><input id="cd-topic" maxlength="200" value="${esc(ch?.topic || '')}" placeholder="Sobre o que é este canal?" /></label>
      <label class="field ${t === 'voice' ? 'hidden' : ''}" id="cd-slow-f"><span>Modo lento</span><select id="cd-slow">${[[0, 'Desligado'], [5, '5 segundos'], [10, '10 segundos'], [30, '30 segundos'], [60, '1 minuto'], [300, '5 minutos'], [900, '15 minutos']].map(([v, l]) => `<option value="${v}" ${(ch?.slowmode || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="switch-row"><span><b>Canal privado</b><small class="muted">Só cargos escolhidos (e administração) veem.</small></span><input type="checkbox" class="switch" id="cd-private" ${ch?.isPrivate ? 'checked' : ''} /></label>
      <div class="field ${ch?.isPrivate ? '' : 'hidden'}" id="cd-roles"><span>Quem pode ver</span><div class="role-picks">${roles.map(r => `<label class="role-pick" style="--rc:${esc(r.color)}"><input type="checkbox" value="${esc(r.id)}" ${(ch?.allowedRoles || []).includes(r.id) ? 'checked' : ''} />${esc(r.name)}</label>`).join('') || '<p class="muted small">Crie cargos nas configurações do servidor.</p>'}</div></div>
      ${ch ? `<div class="row between"><div class="row gap"><button class="btn sm" id="cd-up">${icon('arrow-up', 14)} Subir</button><button class="btn sm" id="cd-down">${icon('arrow-down', 14)} Descer</button></div><button class="btn sm danger" id="cd-delete">${icon('trash-2', 14)} Apagar</button></div>` : ''}`,
    onMount: (m) => {
      let curType = t;
      m.el.querySelectorAll('#cd-type .seg').forEach(b => b.onclick = () => {
        curType = b.dataset.v;
        m.el.querySelectorAll('#cd-type .seg').forEach(x => x.classList.toggle('active', x === b));
        m.el.querySelector('#cd-topic-f').classList.toggle('hidden', curType === 'voice');
        m.el.querySelector('#cd-slow-f').classList.toggle('hidden', curType === 'voice');
      });
      m.typeRef = () => curType;
      m.el.querySelector('#cd-private').onchange = (e) => m.el.querySelector('#cd-roles').classList.toggle('hidden', !e.target.checked);
      if (ch) {
        m.el.querySelector('#cd-up').onclick = () => rpc('channel:update', { serverId: srv.id, channelId: ch.id, move: 'up' });
        m.el.querySelector('#cd-down').onclick = () => rpc('channel:update', { serverId: srv.id, channelId: ch.id, move: 'down' });
        m.el.querySelector('#cd-delete').onclick = async () => {
          if (await confirmDialog('Apagar canal', `Apagar "${ch.name}" e todas as mensagens dele? Não dá para desfazer.`, { ok: 'Apagar', danger: true })) { rpc('channel:delete', { serverId: srv.id, channelId: ch.id }); m.close(); }
        };
      }
    },
    actions: [{ label: 'Cancelar' }, { label: ch ? 'Salvar' : 'Criar canal', kind: 'primary', fn: async (m) => {
      const payload = {
        serverId: srv.id, name: m.el.querySelector('#cd-name').value, topic: m.el.querySelector('#cd-topic').value,
        slowmode: Number(m.el.querySelector('#cd-slow').value), isPrivate: m.el.querySelector('#cd-private').checked,
        allowedRoles: $$('#cd-roles input:checked', m.el).map(i => i.value)
      };
      if (ch) return (await rpc('channel:update', { ...payload, channelId: ch.id })).ok;
      const res = await rpc('channel:create', { ...payload, type: m.typeRef() });
      if (res.ok && m.typeRef() !== 'voice') setTimeout(() => openChannel(res.channelId), 150);
      return res.ok;
    } }]
  });
}

// ---------------- moderação rápida ----------------
async function kickMember(srv, uid) {
  if (await confirmDialog('Expulsar', `Expulsar ${prof(uid).displayName} de ${srv.name}? A pessoa pode voltar com um convite.`, { ok: 'Expulsar', danger: true })) rpc('member:kick', { serverId: srv.id, targetId: uid });
}
// devolve true quando a pessoa foi mesmo banida
async function banMember(srv, uid) {
  return await confirmDialog('Banir', `Banir ${prof(uid).displayName} de ${srv.name}? A pessoa não consegue voltar até ser desbanida.`, { ok: 'Banir', danger: true }) && (await rpc('member:ban', { serverId: srv.id, targetId: uid })).ok;
}
// quem já está de castigo sai dele; com "mudar", a janela abre para trocar o tempo
function timeoutDialog(srv, uid, { mudar = false, depois } = {}) {
  const active = (srv.timeouts?.[uid] || 0) > Date.now();
  if (active && !mudar) return rpc('member:timeout', { serverId: srv.id, targetId: uid, minutes: 0 });
  openModal({
    title: `Castigo para ${prof(uid).displayName}`, size: 'sm',
    body: `<p class="muted">Durante o castigo a pessoa lê, mas não escreve nem entra em calls deste servidor.</p>
      <div class="chips" id="to-opts">${[[5, '5 min'], [10, '10 min'], [60, '1 hora'], [1440, '1 dia'], [10080, '1 semana']].map(([v, l], i) => `<button class="chip ${i === 1 ? 'active' : ''}" data-v="${v}">${l}</button>`).join('')}</div>`,
    onMount: (m) => m.el.querySelectorAll('#to-opts .chip').forEach(b => b.onclick = () => m.el.querySelectorAll('#to-opts .chip').forEach(x => x.classList.toggle('active', x === b))),
    actions: [{ label: 'Cancelar' }, { label: 'Aplicar castigo', kind: 'danger', fn: async (m) => {
      const { ok } = await rpc('member:timeout', { serverId: srv.id, targetId: uid, minutes: Number(m.el.querySelector('#to-opts .active').dataset.v) });
      if (ok) depois?.();
      return ok;
    } }]
  });
}

// A mesma hierarquia do servidor (topRolePos e canManageRole), só para a tela não oferecer o que ele vai recusar.
function posDoCargo(srv, uid) {
  if (srv.ownerId === uid) return Infinity;
  return Math.max(0, ...(srv.members[uid] || []).map(id => srv.roles.findIndex(r => r.id === id)));
}
function podeMexerNoCargo(srv, roleId) {
  if (roleId === 'role-everyone') return canI('ADMINISTRATOR', srv);
  const i = srv.roles.findIndex(r => r.id === roleId);
  return i >= 0 && canI('MANAGE_ROLES', srv) && posDoCargo(srv, S.me.id) > i;
}

// ---------------- configurações do servidor ----------------
let srvSettings = null; // {modal, serverId, tab, roleId, memberFilter}

function openServerSettings(serverId, tab = 'overview', focusUid = null) {
  srvSettings?.modal.close();
  const srv = S.servers.find(s => s.id === serverId);
  if (!srv) return;
  const tabs = [
    ['overview', 'Visão geral', 'settings', canI('MANAGE_SERVER', srv)],
    ['roles', 'Cargos', 'shield', canI('MANAGE_ROLES', srv)],
    ['members', 'Membros', 'users', true],
    ['bots', 'Bots', 'bot', podeMexerNosBots(srv)],
    ['invites', 'Convites', 'link', canI('MANAGE_SERVER', srv)],
    ['bans', 'Banimentos', 'hammer', canI('BAN_MEMBERS', srv)],
    ['reports', 'Denúncias', 'flag', canI('BAN_MEMBERS', srv) || canI('KICK_MEMBERS', srv)],
    ['audit', 'Registro', 'scroll-text', canI('MANAGE_SERVER', srv)]
  ].filter(t => t[3]);
  if (!tabs.find(t => t[0] === tab)) tab = tabs[0][0];
  const modal = openModal({
    size: 'full', cls: 'settings', label: 'Configurações do servidor',
    body: `<div class="settings-layout">
      <nav class="settings-nav"><div class="settings-user"><div class="avatar" style="--s:36px;--tint:${tintFor(srv.id)}">${srv.icon ? `<img src="${esc(asset(srv.icon))}" alt="" />` : `<span>${esc(initials(srv.name))}</span>`}</div><div><b>${esc(srv.name)}</b><small>${Object.keys(srv.members).length} membros</small></div></div>
        ${tabs.map(([k, l, ic]) => `<button class="settings-tab" data-sstab="${k}">${icon(ic, 17)}<span>${l}</span></button>`).join('')}</nav>
      <section class="settings-content" id="ss-content"></section>
      <button class="ghost-icon settings-close" data-close title="Fechar (Esc)">${icon('x', 22)}</button></div>`,
    onClose: () => { srvSettings = null; }
  });
  srvSettings = { modal, serverId, tab, roleId: null, memberFilter: '', focusUid };
  modal.el.querySelectorAll('[data-sstab]').forEach(b => b.onclick = () => { srvSettings.tab = b.dataset.sstab; drawServerSettings(); });
  drawServerSettings();
}

function refreshServerSettings(serverId) {
  if (srvSettings && srvSettings.serverId === serverId) {
    // não redesenha enquanto a pessoa digita em um campo
    const focused = document.activeElement;
    if (focused && srvSettings.modal.el.contains(focused) && ['INPUT', 'TEXTAREA'].includes(focused.tagName) && focused.type !== 'checkbox') return;
    drawServerSettings();
  }
}

// O que a pessoa mudou e ainda não salvou, para devolver depois de redesenhar.
function camposMudados(box) {
  return $$('.role-edit input, #ov-name, #bot-prefixo', box)
    .filter(e => (e.type === 'checkbox' ? e.checked !== e.defaultChecked : e.value.toLowerCase() !== e.defaultValue.toLowerCase() || (e.type !== 'color' && e.value !== e.defaultValue)))
    .map(e => [e.id ? `#${e.id}` : `.perm-list input[value="${e.value}"]`, e.type === 'checkbox' ? e.checked : e.value]);
}
// Depois de salvar vale o que o servidor gravou, que pode ser diferente do que foi digitado.
function mostrarSalvo(serverId, tab, roleId = null) {
  if (srvSettings?.serverId !== serverId || srvSettings.tab !== tab || (roleId && srvSettings.roleId !== roleId)) return;
  delete srvSettings.modal.el.querySelector('#ss-content').dataset.onde;
  drawServerSettings();
}
// Como achar de novo, na tela redesenhada, o botão em que o teclado estava. Campo de texto fica de fora.
function seletorDoFoco(el) {
  if (el.matches('input:not([type=checkbox]), textarea, select')) return '';
  if (el.id) return `#${CSS.escape(el.id)}`;
  if (el.matches('.perm-list input')) return `.perm-list input[value="${CSS.escape(el.value)}"]`;
  return [...el.attributes].filter(a => /^data-(?!icon$|nt$|size$|user$)/.test(a.name)).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
}

function drawServerSettings() {
  const srv = S.servers.find(s => s.id === srvSettings.serverId);
  if (!srv) return srvSettings.modal.close();
  const el = srvSettings.modal.el;
  el.querySelectorAll('[data-sstab]').forEach(b => { b.classList.toggle('active', b.dataset.sstab === srvSettings.tab); b.toggleAttribute('aria-current', b.dataset.sstab === srvSettings.tab); });
  el.querySelector('[data-sstab].active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  const box = el.querySelector('#ss-content');
  const scroll = box.scrollTop, antes = document.activeElement, foco = box.contains(antes) ? seletorDoFoco(antes) : '';
  const onde = () => `${srvSettings.tab}/${srvSettings.roleId}`, estava = box.dataset.onde, mudados = estava === onde() ? camposMudados(box) : [];
  ({ overview: ssOverview, roles: ssRoles, members: ssMembers, bots: ssBots, invites: ssInvites, bans: ssBans, reports: ssReports, audit: ssAudit })[srvSettings.tab](box, srv);
  hydrateIcons(box);
  box.dataset.onde = onde();
  if (estava === onde()) for (const [sel, valor] of mudados) {
    const e = box.querySelector(sel);
    if (e && !e.disabled) e[e.type === 'checkbox' ? 'checked' : 'value'] = valor;
  }
  if (foco && !antes.isConnected) box.querySelector(foco)?.focus({ preventScroll: true });
  box.scrollTop = scroll;
}

function ssOverview(box, srv) {
  const owner = srv.ownerId === S.me.id;
  box.innerHTML = `<h2>Visão geral</h2>
    <section class="set-sec"><div class="row gap align-start">
      <div class="srv-icon-edit"><div class="avatar" style="--s:88px;--tint:${tintFor(srv.id)}">${srv.icon ? `<img src="${esc(asset(srv.icon))}" alt="" />` : `<span>${esc(initials(srv.name))}</span>`}</div>
        <button class="btn sm" id="ov-icon">${icon('image', 15)} Trocar ícone</button>${srv.icon ? '<button class="link small" id="ov-icon-rm">Remover</button>' : ''}</div>
      <div class="grow">
        <label class="field"><span>Nome do servidor</span><input id="ov-name" maxlength="60" value="${esc(srv.name)}" /></label>
        <div class="row end"><button class="btn primary" id="ov-save">Salvar</button></div>
      </div>
    </div></section>
    ${owner && srv.id !== 'srv-geral' ? `<section class="set-sec danger-zone"><h3>Zona de perigo</h3>
      <div class="row between"><span><b>Transferir servidor</b><br><small class="muted">Passa a posse para outro membro.</small></span><button class="btn" id="ov-transfer">Transferir</button></div>
      <div class="row between"><span><b>Apagar servidor</b><br><small class="muted">Apaga canais e mensagens para sempre.</small></span><button class="btn danger" id="ov-delete">Apagar servidor</button></div></section>` : ''}`;
  $('#ov-save', box).onclick = () => rpc('server:update', { serverId: srv.id, name: $('#ov-name', box).value }).then(r => { if (r.ok) { mostrarSalvo(srv.id, 'overview'); toast('Servidor atualizado.'); } });
  $('#ov-icon', box).onclick = async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    try { const d = await readImage(f, { maxW: 256, maxH: 256 }); rpc('server:update', { serverId: srv.id, icon: d }); } catch (e) { toast(e.message, 'error'); }
  };
  const rm = $('#ov-icon-rm', box);
  if (rm) rm.onclick = () => rpc('server:update', { serverId: srv.id, icon: '' });
  const del = $('#ov-delete', box);
  if (del) del.onclick = async () => {
    const typed = await promptDialog('Apagar servidor', { label: `Digite "${srv.name}" para confirmar`, ok: 'Apagar para sempre' });
    if (typed === srv.name) { rpc('server:delete', { serverId: srv.id }); srvSettings?.modal.close(); }
    else if (typed !== null) toast('O nome não confere.', 'error');
  };
  const tr = $('#ov-transfer', box);
  if (tr) tr.onclick = () => {
    const members = Object.keys(srv.members).filter(u => u !== S.me.id);
    openModal({ title: 'Transferir servidor', size: 'sm', body: `<div class="pick-list">${members.map(u => `<button class="pick-item" data-to="${esc(u)}">${avatarHtml(u, 26)}<span>${esc(prof(u).displayName)}</span><small>#${esc(u)}</small></button>`).join('')}</div>`,
      onMount: (m) => m.el.querySelectorAll('[data-to]').forEach(b => b.onclick = async () => {
        if (await confirmDialog('Transferir', `Passar ${srv.name} para ${prof(b.dataset.to).displayName}? Você deixa de ser dono.`, { ok: 'Transferir', danger: true })) { rpc('server:transfer', { serverId: srv.id, toId: b.dataset.to }); m.close(); }
      }) });
  };
}

function ssRoles(box, srv) {
  const ordered = [...srv.roles].map((r, i) => ({ ...r, pos: i })).reverse();
  if (!srvSettings.roleId || !srv.roles.find(r => r.id === srvSettings.roleId)) srvSettings.roleId = (ordered.find(r => podeMexerNoCargo(srv, r.id)) || ordered[0])?.id;
  const role = srv.roles.find(r => r.id === srvSettings.roleId);
  const pode = !!role && podeMexerNoCargo(srv, role.id), travado = pode ? '' : 'disabled';
  const count = (rid) => rid === 'role-everyone' ? Object.keys(srv.members).length : Object.values(srv.members).filter(l => l.includes(rid)).length;
  const isOwner = srv.ownerId === S.me.id;
  box.innerHTML = `<h2>Cargos</h2><p class="muted">Cargos mais acima na lista mandam nos de baixo. Você só edita cargos abaixo do seu.</p>
    <div class="roles-layout">
      <div class="roles-list">
        <button class="btn sm primary wide" id="rl-new">${icon('plus', 15)} Novo cargo</button>
        ${ordered.map(r => `<button class="role-row ${r.id === srvSettings.roleId ? 'active' : ''}" data-role="${esc(r.id)}"><i style="background:${esc(r.color)}"></i><span>${esc(r.name)}</span><small>${count(r.id)}</small></button>`).join('')}
      </div>
      ${role ? `<div class="role-edit">
        ${pode ? '' : `<p class="muted" style="margin-bottom:12px">${role.id === 'role-everyone' ? 'Só quem tem a permissão Administrador muda este cargo.' : 'Este cargo está no mesmo nível do seu ou acima. Você pode ver, mas não mudar.'}</p>`}
        <div class="row gap"><label class="field grow"><span>Nome</span><input id="re-name" maxlength="32" value="${esc(role.name)}" ${role.id === 'role-everyone' ? 'disabled' : travado} /></label>
          <label class="field"><span>Cor</span><input type="color" id="re-color" value="${esc(role.color)}" ${travado} /></label></div>
        <label class="switch-row"><span><b>Mostrar separado</b><small class="muted">Membros com este cargo aparecem em um grupo próprio na lista.</small></span><input type="checkbox" class="switch" id="re-sep" ${role.separate ? 'checked' : ''} ${travado} /></label>
        <h3>Permissões</h3>
        <div class="perm-list">${S.permissions.map(p => {
          // ninguém dá uma permissão que não tem; a que o cargo já tem continua podendo sair
          const falta = !role.permissions.includes(p) && (!canI(p, srv) || (p === 'ADMINISTRATOR' && !isOwner));
          return `<label class="switch-row ${falta || !pode || (p === 'ADMINISTRATOR' && !isOwner) ? 'locked' : ''}"><span><b>${esc(PERM_INFO[p]?.[0] || p)}</b><small class="muted">${esc(PERM_INFO[p]?.[1] || '')}</small></span><input type="checkbox" class="switch" value="${p}" ${role.permissions.includes(p) ? 'checked' : ''} ${falta || !pode ? 'disabled' : ''} /></label>`;
        }).join('')}</div>
        <div class="row between sticky-foot">
          <div class="row gap">${role.id !== 'role-everyone' ? `<button class="btn sm" id="re-up" title="Subir cargo" ${travado}>${icon('arrow-up', 14)}</button><button class="btn sm" id="re-down" title="Descer cargo" ${travado}>${icon('arrow-down', 14)}</button><button class="btn sm danger" id="re-del" ${travado}>Apagar cargo</button>` : ''}</div>
          <button class="btn primary" id="re-save" ${travado}>Salvar cargo</button></div>
      </div>` : ''}
    </div>`;
  $('#rl-new', box).onclick = async () => {
    const r = await rpc('role:create', { serverId: srv.id, name: 'Novo cargo' });
    if (!r.ok || srvSettings?.serverId !== srv.id || srvSettings.tab !== 'roles') return;
    srvSettings.roleId = r.roleId;
    drawServerSettings();
    const nome = srvSettings.modal.el.querySelector('#re-name');
    nome?.focus();
    nome?.select();
    nome?.scrollIntoView({ block: 'nearest' });
  };
  box.querySelectorAll('[data-role]').forEach(b => b.onclick = () => { srvSettings.roleId = b.dataset.role; drawServerSettings(); });
  if (!role) return;
  $('#re-save', box).onclick = () => rpc('role:update', {
    serverId: srv.id, roleId: role.id, name: $('#re-name', box).value, color: $('#re-color', box).value, separate: $('#re-sep', box).checked,
    permissions: $$('.perm-list input:checked', box).map(i => i.value)
  }).then(r => { if (r.ok) { mostrarSalvo(srv.id, 'roles', role.id); toast('Cargo salvo.'); } });
  const up = $('#re-up', box), down = $('#re-down', box), del = $('#re-del', box);
  if (up) up.onclick = () => rpc('role:move', { serverId: srv.id, roleId: role.id, dir: 'up' });
  if (down) down.onclick = () => rpc('role:move', { serverId: srv.id, roleId: role.id, dir: 'down' });
  if (del) del.onclick = async () => { if (await confirmDialog('Apagar cargo', `Apagar "${role.name}"? Quem tinha o cargo perde as permissões dele.`, { ok: 'Apagar', danger: true })) rpc('role:delete', { serverId: srv.id, roleId: role.id }); };
}

function ssMembers(box, srv) {
  const q = srvSettings.memberFilter.toLowerCase();
  const all = Object.keys(srv.members).filter(u => !q || prof(u).displayName.toLowerCase().includes(q) || u.includes(q.replace('#', '')));
  const roles = srv.roles.filter(r => r.id !== 'role-everyone');
  const meu = posDoCargo(srv, S.me.id), mexo = new Set(roles.filter(r => podeMexerNoCargo(srv, r.id)).map(r => r.id));
  box.innerHTML = `<h2>Membros <span class="muted">${Object.keys(srv.members).length}</span></h2>
    <input id="mm-filter" placeholder="Buscar por nome ou #número" value="${esc(srvSettings.memberFilter)}" />
    <div class="mm-list">${all.map(u => {
      const timed = (srv.timeouts?.[u] || 0) > Date.now(), alcanco = u === S.me.id || meu > posDoCargo(srv, u);
      return `<div class="mm-row ${srvSettings.focusUid === u ? 'focus' : ''}">
        <div class="mm-who" data-user="${esc(u)}">${avatarHtml(u, 34, { status: true })}<div><b>${esc(prof(u).displayName)}</b><small class="muted">#${esc(u)}${srv.ownerId === u ? ' · dono' : ''}${timed ? ` · de castigo até ${fmtStamp(srv.timeouts[u])}` : ''}</small></div></div>
        <div class="mm-roles">${roles.map(r => { const has = srv.members[u].includes(r.id); return `<button class="role-chip toggle ${has ? 'on' : ''}" style="--rc:${esc(r.color)}" ${alcanco && mexo.has(r.id) ? `data-toggle-role="${esc(r.id)}" data-uid="${esc(u)}"` : 'disabled'}>${has ? icon('check', 12) : icon('plus', 12)}${esc(r.name)}</button>`; }).join('')}</div>
        ${u !== S.me.id && u !== srv.ownerId ? `<button class="ghost-icon" data-mm-more="${esc(u)}" title="Mais">${icon('ellipsis', 18)}</button>` : '<span></span>'}
      </div>`;
    }).join('')}</div>`;
  const f = $('#mm-filter', box);
  f.oninput = () => { srvSettings.memberFilter = f.value; drawServerSettings(); const nf = $('#mm-filter', box); nf.focus(); nf.selectionStart = nf.selectionEnd = nf.value.length; };
  box.querySelectorAll('[data-toggle-role]').forEach(b => b.onclick = () => rpc('member:toggle-role', { serverId: srv.id, targetId: b.dataset.uid, roleId: b.dataset.toggleRole }));
  box.querySelectorAll('[data-mm-more]').forEach(b => b.onclick = () => {
    const uid = b.dataset.mmMore, r = b.getBoundingClientRect(), manda = posDoCargo(srv, S.me.id) > posDoCargo(srv, uid);
    openMenu(r.left - 170, r.bottom + 4, [
      manda && canI('TIMEOUT_MEMBERS', srv) && { label: (srv.timeouts?.[uid] || 0) > Date.now() ? 'Tirar do castigo' : 'Castigo', icon: 'timer', fn: () => timeoutDialog(srv, uid) },
      manda && canI('KICK_MEMBERS', srv) && srv.id !== 'srv-geral' && { label: 'Expulsar', icon: 'door-open', danger: true, fn: () => kickMember(srv, uid) },
      manda && canI('BAN_MEMBERS', srv) && { label: 'Banir', icon: 'hammer', danger: true, fn: () => banMember(srv, uid) },
      { label: 'Copiar número', icon: 'copy', fn: () => copyText(`#${uid}`, 'Número copiado.') }
    ]);
  });
}

function ssInvites(box, srv) {
  box.innerHTML = `<h2>Convites</h2>
    <div class="row between"><p class="muted">Quem tem um destes links entra direto. Revogue o que não quiser mais.</p><button class="btn sm primary" id="iv-new">${icon('plus', 15)} Criar convite</button></div>
    <div class="table-list">${srv.invites.length ? srv.invites.map(i => `<div class="tl-row"><code>${esc(i.code)}</code><span class="muted small">por ${esc(prof(i.createdBy).displayName)} · ${i.uses === 1 ? '1 uso' : `${i.uses} usos`}</span><button class="ghost-icon" data-copy-inv="${esc(i.code)}" title="Copiar link">${icon('copy', 16)}</button><button class="ghost-icon" data-revoke-inv="${esc(i.code)}" title="Revogar">${icon('trash-2', 16)}</button></div>`).join('') : '<p class="muted small">Nenhum convite ainda.</p>'}</div>`;
  $('#iv-new', box).onclick = () => inviteDialog(srv);
  box.querySelectorAll('[data-copy-inv]').forEach(b => b.onclick = () => copyText(linkDoConvite(b.dataset.copyInv), 'Link copiado. Agora é só colar na conversa.'));
  box.querySelectorAll('[data-revoke-inv]').forEach(b => b.onclick = () => rpc('invite:revoke', { serverId: srv.id, code: b.dataset.revokeInv }));
}

function ssBans(box, srv) {
  box.innerHTML = `<h2>Banimentos</h2><div class="table-list">${srv.bans.length ? srv.bans.map(u => `<div class="tl-row">${avatarHtml(u, 30)}<span><b>${esc(prof(u).displayName)}</b> <small class="muted">#${esc(u)}</small></span><button class="btn sm" data-unban="${esc(u)}">Remover banimento</button></div>`).join('') : emptyState('hammer', 'Ninguém banido', 'Pessoas banidas aparecem aqui.')}</div>`;
  box.querySelectorAll('[data-unban]').forEach(b => b.onclick = () => rpc('member:unban', { serverId: srv.id, targetId: b.dataset.unban }));
}

function ssReports(box, srv) {
  const list = srv.reports || [];
  const castigo = (r) => ((srv.timeouts?.[r.targetId] || 0) > Date.now() ? srv.timeouts[r.targetId] : 0);
  const outras = (r) => { const n = list.filter(x => x.targetId === r.targetId).length - 1; return !n ? '' : n === 1 ? 'Tem mais 1 denúncia contra esta pessoa' : `Tem mais ${n} denúncias contra esta pessoa`; };
  box.innerHTML = `<h2>Denúncias</h2><div class="reports">${list.length ? list.map(r => `<article class="report">
      <header><span class="tag">${esc(r.category)}</span><span class="muted small">${esc(fmtStamp(r.createdAt))}</span></header>
      <p><b>${esc(prof(r.targetId).displayName)}</b> <small class="muted">#${esc(r.targetId)}</small> — denunciado por ${esc(prof(r.reporterId).displayName)}</p>
      ${r.messageContent ? `<blockquote class="quote-box">${esc(r.messageContent)}</blockquote>` : ''}${r.reason ? `<p class="muted">${esc(r.reason)}</p>` : ''}
      ${outras(r) ? `<p class="muted small">${outras(r)}</p>` : ''}${castigo(r) ? `<p class="muted small">De castigo até ${esc(fmtStamp(castigo(r)))}</p>` : ''}
      <div class="row gap wrap">${canI('TIMEOUT_MEMBERS', srv) && srv.members[r.targetId] ? `<button class="btn sm" data-rep-timeout="${esc(r.targetId)}" data-rep="${esc(r.id)}">${castigo(r) ? 'Mudar castigo' : 'Castigo'}</button>` : ''}${canI('BAN_MEMBERS', srv) && srv.members[r.targetId] ? `<button class="btn sm danger" data-rep-ban="${esc(r.targetId)}" data-rep="${esc(r.id)}">Banir</button>` : ''}<button class="btn sm" data-rep-done="${esc(r.id)}">${icon('check', 14)} Não precisa de nada</button></div>
    </article>`).join('') : emptyState('flag', 'Nenhuma denúncia', 'Quando alguém denunciar algo neste servidor, aparece aqui.')}</div>`;
  const encerrar = (reportId, resultado) => rpc('report:resolve', { reportId, resultado });
  box.querySelectorAll('[data-rep-done]').forEach(b => b.onclick = () => encerrar(b.dataset.repDone, 'nada'));
  box.querySelectorAll('[data-rep-ban]').forEach(b => b.onclick = async () => { if (await banMember(srv, b.dataset.repBan)) encerrar(b.dataset.rep, 'agiu'); });
  box.querySelectorAll('[data-rep-timeout]').forEach(b => b.onclick = () => timeoutDialog(srv, b.dataset.repTimeout, { mudar: true, depois: () => encerrar(b.dataset.rep, 'agiu') }));
}

function ssAudit(box, srv) {
  box.innerHTML = `<h2>Registro de ações</h2><div class="audit">${srv.auditLog.length ? srv.auditLog.map(a => `<div class="audit-row">${a.actorId && conhece(a.actorId) ? avatarHtml(a.actorId, 26) : `<div class="avatar" style="--s:26px">${icon('sparkle', 13)}</div>`}<span><b>${esc(a.actorId ? prof(a.actorId).displayName : a.actorName)}</b> ${esc(a.action.charAt(0).toLowerCase() + a.action.slice(1))}</span><small class="muted">${esc(fmtStamp(a.createdAt))}</small></div>`).join('') : '<p class="muted">Nada registrado ainda.</p>'}</div>`;
}
