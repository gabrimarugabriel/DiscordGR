// Amigos (por ID), DMs, grupos, perfis e lista de membros.

function openDM(uid) {
  uid = String(uid);
  rpc('dm:open', { id: uid }, { silent: true }).then(res => {
    if (res.ok) return openChannel(res.channelId);
    if (res.precisaAmizade) return oferecerAmizade(uid);
    toast(res.error === 'timeout' ? 'O servidor não respondeu. Verifique a conexão.' : res.error || 'Não foi possível abrir a conversa.', 'error');
  });
}

// A pessoa só recebe mensagem de quem ela conhece: em vez de um erro, o próximo passo.
async function oferecerAmizade(uid) {
  await comPerfil(uid);
  const nome = prof(uid).displayName;
  if (S.me.outgoing.includes(uid)) return toast('Seu pedido de amizade ainda não foi respondido. Vocês conversam assim que a pessoa aceitar.');
  const jaPediu = S.me.incoming.includes(uid);
  const sim = jaPediu
    ? await confirmDialog('Aceitar o pedido?', `${nome} já te mandou um pedido de amizade. Aceite para vocês conversarem.`, { ok: 'Aceitar pedido' })
    : await confirmDialog('Vocês ainda não são amigos', `Quer mandar um pedido para ${nome}? Quando a pessoa aceitar, vocês já podem conversar.`, { ok: 'Mandar pedido' });
  if (sim) rpc('friends:request', { id: uid }); // se ela já tinha pedido, vira amizade
}

// ---------------- cartão de perfil ----------------
function profileCardHtml(p, { full = false, srv = null, preview = false, extra = '' } = {}) {
  const eq = p.equipped || {};
  const colors = p.profileColors ? `--pc1:${p.profileColors[0]};--pc2:${p.profileColors[1]};` : '';
  const bannerStyle = p.banner ? `background-image:url('${esc(asset(p.banner))}')` : '';
  const roles = srv ? srv.roles.filter(r => r.id !== 'role-everyone' && (srv.members[p.id] || []).includes(r.id)) : [];
  const since = p.createdAt ? new Date(p.createdAt).toLocaleDateString(LOCAL, { month: 'short', year: 'numeric' }) : '';
  const isMe = p.id === S.me?.id;
  const rp = p.richPresence ? `<div class="pc-activity">${icon('swords', 16)}<div><small>Jogando agora</small><b>${esc(p.richPresence.game)}</b></div></div>` : '';
  const note = !isMe && !preview && full && !p.apagada ? `<label class="pc-sec"><span>Nota (só você vê)</span><input class="pc-note" data-note-for="${esc(p.id)}" maxlength="200" placeholder="Clique para adicionar uma nota" value="${esc(S.me.notes?.[p.id] || '')}" /></label>` : '';
  return `<div class="pcard ${esc(eq.theme || '')} ${p.profileColors ? 'custom-colors' : ''}" style="${colors}">
    <div class="pc-banner ${p.banner ? 'has-img' : ''}" style="${bannerStyle}"><div class="fx ${esc(eq.effect || '')}"></div></div>
    <div class="pc-top">
      <div class="pc-av">${preview ? previewAvatar(p, 84) : avatarHtml(p.id, 84, { status: true })}</div>
      <div class="pc-badges">${preview ? '' : badgesHtml(p.id)}</div>
    </div>
    <div class="pc-body">
      <div class="pc-name"><span class="uname ${esc(eq.nameColor || '')}">${esc(p.displayName)}</span></div>
      <button class="id-chip" data-copy-id="${esc(p.id)}" title="Copiar número">#${esc(p.id)} ${icon('copy', 12)}</button>
      ${p.customStatus ? `<p class="pc-status">${esc(p.customStatus)}</p>` : ''}
      ${rp}
      ${p.about ? `<div class="pc-sec"><span>Sobre mim</span><p>${esc(p.about)}</p></div>` : ''}
      <div class="pc-stats"><div><small>Membro desde</small><b>${esc(since || '—')}</b></div><div><small>Nível</small><b>${esc(p.level || 1)}</b></div>${p.gr && p.gr !== 'none' ? `<div><small>Assinatura</small><b class="gr-text">${grLabel(p.gr)}</b></div>` : ''}</div>
      ${roles.length ? `<div class="pc-sec"><span>Cargos</span><div class="role-chips">${roles.map(r => `<span class="role-chip" style="--rc:${esc(r.color)}">${esc(r.name)}</span>`).join('')}</div></div>` : ''}
      ${note}
      ${extra}
      ${full && !preview ? profileActionsHtml(p) : ''}
    </div>
  </div>`;
}

function previewAvatar(p, size) {
  const frame = p.equipped?.frame ? `frame ${p.equipped.frame}` : '';
  const inner = p.avatar ? `<img src="${esc(asset(p.avatar))}" alt="" />` : `<span>${esc(initials(p.displayName))}</span>`;
  return `<div class="avatar ${frame}" style="--s:${size}px;--tint:${tintFor(p.id)}">${inner}</div>`;
}

function profileActionsHtml(p) {
  if (p.id === S.me.id) return `<div class="pc-actions"><button class="btn sm" data-pc="edit">${icon('pencil', 15)} Editar perfil</button></div>`;
  if (p.isSystem || p.apagada) return '';
  const me = S.me;
  const friend = me.friends.includes(p.id);
  const out = me.outgoing.includes(p.id), inc = me.incoming.includes(p.id);
  const blocked = me.blocked.includes(p.id);
  let fbtn = '';
  if (blocked) fbtn = `<button class="btn sm" data-pc="unblock">${icon('ban', 15)} Desbloquear</button>`;
  else if (friend) fbtn = '';
  else if (inc) fbtn = `<button class="btn sm primary" data-pc="accept">${icon('user-check', 15)} Aceitar pedido</button>`;
  else if (out) fbtn = `<button class="btn sm" disabled>${icon('clock', 15)} Pedido enviado</button>`;
  else fbtn = `<button class="btn sm" data-pc="add">${icon('user-plus', 15)} Adicionar</button>`;
  return `<div class="pc-actions">${!blocked ? `<button class="btn sm primary" data-pc="dm">${icon('message-circle', 15)} Mensagem</button>` : ''}${friend ? `<button class="ghost-icon" data-act="call" data-uid="${esc(p.id)}" title="Ligar">${icon('phone', 18)}</button>` : ''}${fbtn}<button class="ghost-icon" data-pc="more" title="Mais">${icon('ellipsis', 18)}</button></div>`;
}

// Depois de adicionar, aceitar ou desbloquear, os botões do cartão aberto mudam junto.
function atualizarAcoesDoCartao(uid) {
  if (!popEl || popEl._perfil !== uid) return;
  const acoes = popEl.querySelector('.pc-actions');
  if (!acoes) return;
  acoes.outerHTML = profileActionsHtml(prof(uid));
  hydrateIcons(popEl);
  bindProfileCard(popEl, uid, closePop);
}

// volume de uma pessoa na chamada: no menu e no cartão de perfil
function volumeHtml(uid, titulo) {
  const vol = Math.round(audioEngine.peerVolume(uid) * 100);
  return `<div class="menu-slider"><span>${titulo}</span><b class="vol-val">${vol}%</b></div><input type="range" class="vol-range" min="0" max="200" value="${vol}" aria-label="${titulo}" title="Dois cliques voltam para 100%" />`;
}
function ligarVolume(raiz, uid) {
  const range = raiz.querySelector('.vol-range');
  if (!range) return;
  range.oninput = () => { raiz.querySelector('.vol-val').textContent = range.value + '%'; audioEngine.setPeerVolume(uid, range.value / 100); };
  range.ondblclick = () => { range.value = 100; range.oninput(); };
}
const rotuloSilenciar = (uid) => voice.localMutes.has(uid) ? 'Ouvir de novo' : 'Silenciar para mim';

function bindProfileCard(root, uid, onDone) {
  root.querySelectorAll('[data-copy-id]').forEach(b => b.onclick = (e) => { e.stopPropagation(); copyText(`#${b.dataset.copyId}`, 'Número copiado.'); });
  root.querySelectorAll('.pc-note').forEach(inp => inp.onchange = () => {
    (S.me.notes ||= {})[inp.dataset.noteFor] = inp.value; // um desenho antes da resposta já sai com a nota nova
    rpc('user:note', { targetId: inp.dataset.noteFor, note: inp.value });
  });
  root.querySelectorAll('[data-pc]').forEach(b => b.onclick = async () => {
    const a = b.dataset.pc;
    if (a === 'dm') { onDone?.(); openDM(uid); }
    if (a === 'edit') { onDone?.(); openSettings('profile'); }
    const evento = { add: 'friends:request', accept: 'friends:accept', unblock: 'user:block' }[a];
    if (evento) {
      b.disabled = true;
      await rpc(evento, { id: uid });
      b.disabled = false;
      atualizarAcoesDoCartao(uid);
    }
    if (a === 'more') { const r = b.getBoundingClientRect(); userContextMenu(uid, r.left, r.bottom + 4); }
  });
}

function openProfilePopover(uid, rect) {
  if (!conhece(uid)) return void comPerfil(uid).then(ok => ok && openProfilePopover(uid, rect));
  const srv = S.view === 'server' ? activeServer() : null;
  uid = String(uid);
  const naSala = uid !== S.me.id && voice.channelId && (S.voiceStates[voice.channelId] || []).some(v => v.uid === uid);
  const extra = naSala ? `<div class="menu-html" style="padding:0">${volumeHtml(uid, 'Volume na chamada')}<button class="btn sm" data-silenciar>${rotuloSilenciar(uid)}</button></div>` : '';
  const el = openPopover(rect, profileCardHtml(prof(uid), { full: true, srv, extra }), { cls: 'profile-pop', side: rect.left > innerWidth / 2 ? 'left' : 'right' });
  el._perfil = uid;
  bindProfileCard(el, uid, closePop);
  if (!naSala) return;
  ligarVolume(el, uid);
  el.querySelector('[data-silenciar]').onclick = (e) => { toggleLocalMute(uid); e.currentTarget.textContent = rotuloSilenciar(uid); };
}

function renderDmProfilePanel(panel, uid) {
  const nota = panel.querySelector('.pc-note');
  // escrevendo a nota: o painel espera (o iPhone põe o cabeçalho de novo depois desta função)
  if (nota && nota === document.activeElement && nota.dataset.noteFor === uid) { panel.querySelector('.panel-head')?.remove(); return; }
  panel.innerHTML = `<div class="panel-scroll no-pad">${profileCardHtml(prof(uid), { full: true })}
    ${mutualHtml(uid)}</div>`;
  bindProfileCard(panel, uid);
  // mostra o que mudou enquanto a pessoa escrevia; a folga não troca um botão no meio do clique
  panel.querySelector('.pc-note')?.addEventListener('blur', () => setTimeout(() => renderSidePanel(), 400));
}

function mutualHtml(uid) {
  const servers = S.servers.filter(s => s.id !== 'srv-geral' && s.members[uid]); // no de suporte está todo mundo
  const friends = S.me.friends.filter(f => f !== uid && S.profiles[f] && false); // a lista de amigos dos outros não é pública
  return servers.length ? `<div class="pc-mutual"><span>Servidores em comum · ${servers.length}</span>${servers.map(s => `<button class="mutual-item" data-server="${esc(s.id)}">${s.icon ? `<img src="${esc(asset(s.icon))}" alt="" />` : `<i>${esc(initials(s.name))}</i>`}${esc(s.name)}</button>`).join('')}</div>` : '';
}

function userContextMenu(uid, x, y, inVoice = false) {
  const p = prof(uid);
  if (p.isSystem || p.apagada) return;
  const me = S.me, isMe = uid === me.id;
  const srv = S.view === 'server' ? activeServer() : null;
  const items = [];
  let header = '';
  if (inVoice && !isMe) {
    header = `<div class="menu-html">${volumeHtml(uid, `Volume de ${esc(p.displayName)}`)}</div><div class="menu-sep"></div>`;
  }
  items.push({ label: 'Ver perfil', icon: 'user', fn: () => openProfilePopover(uid, { left: x, right: x, top: y, bottom: y }) });
  if (!isMe) {
    items.push({ label: 'Mensagem', icon: 'message-circle', fn: () => openDM(uid) });
    if (me.friends.includes(uid)) items.push({ label: 'Ligar', icon: 'phone', fn: () => ligarPara(uid) });
    if (inVoice) items.push({ label: rotuloSilenciar(uid), icon: 'volume-x', fn: () => toggleLocalMute(uid) });
    if (me.friends.includes(uid)) items.push({ label: 'Remover amizade', icon: 'user-x', danger: true, fn: async () => { if (await confirmDialog('Remover amizade', `Remover ${p.displayName} dos seus amigos?`, { ok: 'Remover', danger: true })) { await rpc('friends:remove', { id: uid }); atualizarAcoesDoCartao(uid); } } });
    else if (!me.outgoing.includes(uid) && !me.blocked.includes(uid)) items.push({ label: 'Adicionar amigo', icon: 'user-plus', fn: () => rpc('friends:request', { id: uid }).then(() => atualizarAcoesDoCartao(uid)) });
  }
  items.push({ label: 'Copiar número', icon: 'copy', fn: () => copyText(`#${uid}`, 'Número copiado.') });
  if (srv && !isMe) {
    const mods = [];
    if (canI('MANAGE_ROLES', srv)) mods.push({ label: 'Gerenciar cargos', icon: 'shield', fn: () => openServerSettings(srv.id, 'members', uid) });
    if (canI('TIMEOUT_MEMBERS', srv)) mods.push({ label: (srv.timeouts?.[uid] || 0) > Date.now() ? 'Tirar do castigo' : 'Castigo', icon: 'timer', fn: () => timeoutDialog(srv, uid) });
    if (canI('KICK_MEMBERS', srv) && srv.id !== 'srv-geral') mods.push({ label: 'Expulsar', icon: 'door-open', danger: true, fn: () => kickMember(srv, uid) });
    if (canI('BAN_MEMBERS', srv)) mods.push({ label: 'Banir', icon: 'hammer', danger: true, fn: () => banMember(srv, uid) });
    if (mods.length) items.push('-', ...mods);
  }
  if (!isMe) {
    items.push('-');
    items.push({ label: me.blocked.includes(uid) ? 'Desbloquear' : 'Bloquear', icon: 'ban', danger: !me.blocked.includes(uid), fn: async () => {
      if (!me.blocked.includes(uid) && !(await confirmDialog('Bloquear', `${p.displayName} não poderá te mandar mensagens nem pedidos, e a amizade será desfeita.`, { ok: 'Bloquear', danger: true }))) return;
      await rpc('user:block', { id: uid });
      atualizarAcoesDoCartao(uid);
    } });
    items.push({ label: 'Denunciar', icon: 'flag', danger: true, fn: () => reportDialog(uid) });
  }
  const el = openMenu(x, y, items, { header });
  ligarVolume(el, uid);
}

// ---------------- página de amigos ----------------
function friendRow(uid, kind) {
  const p = prof(uid);
  const sub = kind === 'incoming' ? 'Pedido recebido' : kind === 'outgoing' ? 'Pedido enviado' : kind === 'blocked' ? 'Bloqueado' : (p.customStatus || (p.richPresence ? `Jogando ${p.richPresence.game}` : STATUS_LABEL[p.status] || 'Offline'));
  let actions = '';
  if (kind === 'friend') actions = `<button class="round-btn" data-f="dm" title="Mensagem">${icon('message-circle', 18)}</button><button class="round-btn" data-act="call" data-uid="${esc(uid)}" title="Ligar">${icon('phone', 18)}</button><button class="round-btn" data-f="more" title="Mais">${icon('ellipsis', 18)}</button>`;
  if (kind === 'incoming') actions = `<button class="round-btn ok" data-f="accept" title="Aceitar">${icon('check', 18)}</button><button class="round-btn no" data-f="decline" title="Recusar">${icon('x', 18)}</button>`;
  if (kind === 'outgoing') actions = `<button class="round-btn no" data-f="cancel" title="Cancelar pedido">${icon('x', 18)}</button>`;
  if (kind === 'blocked') actions = `<button class="btn sm" data-f="unblock">Desbloquear</button>`;
  return `<div class="friend-row" data-fid="${esc(uid)}">
    <span data-user="${esc(uid)}">${avatarHtml(uid, 38, { status: kind === 'friend' })}</span>
    <div class="fr-text"><div><b>${esc(p.displayName)}</b><span class="fr-id">#${esc(uid)}</span></div><small>${esc(sub)}</small></div>
    <div class="fr-actions">${actions}</div></div>`;
}

// Um botão só para o link: no celular abre a folha de compartilhar, no PC copia.
function botaoDoMeuLink(tipo) {
  const manda = podeCompartilhar() && matchMedia('(pointer: coarse)').matches;
  return `<button class="btn ${tipo}" data-act="${manda ? 'share' : 'copy'}-friend-link">${icon('link', 16)} ${manda ? 'Mandar meu link' : 'Copiar meu link'}</button>`;
}

// Quem ainda não tem amigos vê o que dá para fazer agora, em vez de uma lista vazia.
function inicioVazio() {
  return `<section class="comeco">
      <div class="comeco-desenho">${DESENHOS.gato}</div>
      <div><h2>Traga alguém para conversar</h2>
        <p>Mande o seu link. Quem abrir te adiciona com um clique, mesmo que ainda precise criar a conta.</p>
        <div class="row gap wrap">${botaoDoMeuLink('primary')}<button class="btn" data-act="add-friend">${icon('user-plus', 16)} Tenho o número de alguém</button></div></div>
    </section>
    <section class="comeco-servidor"><header><h2>Monte um lugar para a turma</h2><button class="link" data-act="join-server">${icon('link', 15)} Tenho um convite</button></header>
      <div class="modelos">${Object.entries(MODELOS_DE_SERVIDOR).filter(([k]) => k !== 'vazio').map(([k, [nome, ic, desc]]) => `<button class="modelo m-${k}" data-act="new-server" data-modelo="${k}">${icon(ic, 22)}<b>${nome}</b><small>${desc}</small></button>`).join('')}</div>
    </section>`;
}

// Aparece até a pessoa terminar os quatro passos ou mandar esconder.
function primeirosPassos() {
  const passos = [
    ['edit-profile', 'image-up', 'Coloque sua foto', !!prof(S.me.id).avatar],
    ['add-friend', 'user-plus', 'Adicione um amigo', S.me.friends.length + S.me.outgoing.length > 0],
    ['new-server', 'house', 'Crie seu servidor', S.servers.some(s => s.ownerId === S.me.id && s.id !== 'srv-geral')],
    ['support-server', 'hand', 'Conheça o suporte', !faltaAceitarRegras({ id: 'srv-geral' })]
  ];
  const feitos = passos.filter(p => p[3]).length;
  if (feitos === passos.length || safeGet(`dgr_passos_${S.me.id}`)) return '';
  return `<section class="passos"><header><h3>Primeiros passos</h3><span>${feitos}/${passos.length}</span><button class="ghost-icon xs" data-act="hide-steps" title="Esconder">${icon('x', 16)}</button></header>
    <div class="passos-lista" role="list">${passos.map(([act, ic, nome, ok]) => `<button class="passo ${ok ? 'feito' : ''}" data-act="${act}">${icon(ok ? 'check' : ic, 20)}<span>${nome}</span></button>`).join('')}</div></section>`;
}

// Com muita gente, dá para achar pelo nome ou pelo número. O que não combina só fica escondido.
const MUITOS_AMIGOS = 8;
const buscaAmigo = { tab: '', texto: '' };
const campoDeBusca = (id) => `<input type="search" id="${id}" style="margin-bottom:8px" autocomplete="off" placeholder="Buscar por nome ou número" aria-label="Buscar por nome ou número" />`;
const NINGUEM = '<p class="muted small pad hidden" data-ninguem>Ninguém com esse nome ou número.</p>';
function filtrarLista(raiz, seletor, texto) {
  const alvo = semAcento(texto).trim();
  let achou = 0;
  raiz.querySelectorAll(seletor).forEach(el => {
    const id = el.dataset.fid || el.querySelector('input')?.value;
    const serve = !alvo || semAcento(prof(id).displayName).includes(alvo) || `#${id}`.includes(alvo);
    el.classList.toggle('hidden', !serve);
    achou += serve;
  });
  raiz.querySelector('[data-ninguem]')?.classList.toggle('hidden', !!achou);
}
// quem está online primeiro, cada parte em ordem alfabética
const ordemDosAmigos = (a, b) => (prof(a).status === 'offline') - (prof(b).status === 'offline') || ordemAlfabetica(prof(a).displayName, prof(b).displayName);

function renderHome() {
  const view = $('#view-home');
  const me = S.me;
  const tab = S.homeTab;
  let list = [], title = '', empty = null;
  if (tab === 'online') { list = me.friends.filter(f => prof(f).status !== 'offline').sort(ordemDosAmigos).map(f => friendRow(f, 'friend')); title = `Online agora: ${list.length}`; empty = ['users', 'Ninguém online agora', 'Quando seus amigos entrarem, eles aparecem aqui. Mandar mensagem dá do mesmo jeito.']; }
  if (tab === 'all') { list = [...me.friends].sort(ordemDosAmigos).map(f => friendRow(f, 'friend')); title = `Seus amigos: ${list.length}`; empty = ['user-plus', 'Nenhum amigo ainda', 'Peça o número de alguém ou mande o seu link.']; }
  if (tab === 'pending') { list = [...me.incoming.map(f => friendRow(f, 'incoming')), ...me.outgoing.map(f => friendRow(f, 'outgoing'))]; title = `Pedidos: ${list.length}`; empty = ['clock', 'Nenhum pedido pendente', 'Pedidos enviados e recebidos aparecem aqui.']; }
  if (tab === 'blocked') { list = me.blocked.map(f => friendRow(f, 'blocked')); title = `Bloqueados: ${list.length}`; empty = ['ban', 'Ninguém bloqueado', 'Pessoas bloqueadas não podem falar com você.']; }

  const sozinho = !me.friends.length && ['online', 'all'].includes(tab);
  const active = me.friends.filter(f => prof(f).richPresence && prof(f).status !== 'offline');
  const inVoice = [];
  for (const [cid, users] of Object.entries(S.voiceStates)) for (const u of users) if (me.friends.includes(u.uid)) inVoice.push({ uid: u.uid, cid });
  const iphone = document.documentElement.classList.contains('iphone'); // lá os combinados e os primeiros passos já estão em Conversas
  const today = new Date().toISOString().slice(0, 10);
  const claimed = me.daily?.last === today;
  if (buscaAmigo.tab !== tab) { buscaAmigo.tab = tab; buscaAmigo.texto = ''; }
  const comBusca = ['online', 'all'].includes(tab) && me.friends.length >= MUITOS_AMIGOS && list.length > 0;
  const buscaAntes = view.querySelector('#busca-amigo');
  const cursor = buscaAntes && buscaAntes === document.activeElement ? [buscaAntes.selectionStart, buscaAntes.selectionEnd] : null;

  pintar(view, `<div class="home-grid">
    <div class="home-main">
      ${iphone ? '' : esperandoHtml()}
      <div class="id-banner">
        <div><div class="id-number sm">#${esc(me.id)}</div></div>
        <p class="muted small">Esse número é só seu. Passa pra galera te adicionar.</p>
        <div class="row gap wrap"><button class="btn sm" data-copy-id="${esc(me.id)}">${icon('copy', 15)} Copiar</button>${sozinho ? '' : botaoDoMeuLink('sm')}</div>
      </div>
      ${sozinho ? inicioVazio() : `<div class="list-title">${esc(title)}</div>
      ${comBusca ? campoDeBusca('busca-amigo') : ''}
      <div class="friend-list">${list.join('') || emptyState(empty[0], empty[1], empty[2], tab === 'online' ? '<button class="btn" data-home-tab="all">Ver todos os amigos</button>' : tab !== 'blocked' ? `<button class="btn primary" data-act="add-friend">${icon('user-plus', 16)} Adicionar amigo</button>` : '')}</div>${comBusca ? NINGUEM : ''}`}
    </div>
    <aside class="home-aside">
      <div class="daily ${claimed ? 'done' : ''}">
        <div class="daily-top">${icon('gift', 22)}<div><b>Cristais do dia</b><small>${!me.daily?.streak ? 'Comece sua sequência hoje' : `${me.daily.streak} <span>${me.daily.streak === 1 ? 'dia seguido' : 'dias seguidos'}</span>`}</small></div></div>
        <div class="streak">${[1, 2, 3, 4, 5, 6, 7].map(d => `<i class="${(me.daily?.streak || 0) >= d && (claimed || d < (me.daily?.streak || 0) + 1) ? 'on' : ''}"></i>`).join('')}</div>
        <button class="btn ${claimed ? '' : 'primary'} wide" id="daily-btn" ${claimed ? 'disabled' : ''}>${claimed ? 'Volte amanhã' : 'Pegar cristais'}</button>
      </div>
      ${iphone ? '' : primeirosPassos()}
      ${sozinho ? '' : `<h3 class="aside-title">Ativo agora</h3>`}
      ${sozinho ? '' : active.length || inVoice.length ? [...inVoice.map(v => `<div class="activity-card" data-user="${esc(v.uid)}">${avatarHtml(v.uid, 32, { status: true })}<div><b>${esc(prof(v.uid).displayName)}</b><small>${icon('volume-2', 12)} em ${esc(findChannel(v.cid)?.ch.name || 'call')}</small></div></div>`),
        ...active.map(f => `<div class="activity-card" data-user="${esc(f)}">${avatarHtml(f, 32, { status: true })}<div><b>${esc(prof(f).displayName)}</b><small>${icon('swords', 12)} ${esc(prof(f).richPresence.game)}</small></div></div>`)].join('')
        : '<p class="muted small">Está tudo quieto. Quando amigos jogarem ou entrarem em call, aparece aqui.</p>'}
    </aside>
  </div>`);
  hydrateIcons(view);
  tornarTeclavel(view);
  const busca = view.querySelector('#busca-amigo');
  if (busca) {
    if (busca !== buscaAntes) {
      busca.value = buscaAmigo.texto;
      busca.oninput = () => { buscaAmigo.texto = busca.value; filtrarLista(view, '.friend-row', busca.value); };
      if (cursor) { busca.focus({ preventScroll: true }); busca.setSelectionRange(...cursor); }
    }
    filtrarLista(view, '.friend-row', buscaAmigo.texto);
  }
  view.querySelectorAll('[data-copy-id]').forEach(b => b.onclick = () => copyText(`#${b.dataset.copyId}`, 'Número copiado.'));
  const db = view.querySelector('#daily-btn');
  if (db) db.onclick = claimDaily;
  view.querySelectorAll('.friend-row').forEach(row => {
    const id = row.dataset.fid;
    row.querySelectorAll('[data-f]').forEach(b => b.onclick = (e) => {
      e.stopPropagation();
      const a = b.dataset.f;
      if (a === 'dm') openDM(id);
      if (a === 'accept') aceitarPedido(id);
      if (a === 'decline') rpc('friends:decline', { id });
      if (a === 'cancel') rpc('friends:cancel', { id });
      if (a === 'unblock') rpc('user:block', { id });
      if (a === 'more') { const r = b.getBoundingClientRect(); userContextMenu(id, r.left - 160, r.bottom + 4); }
    });
    if (S.me.friends.includes(id)) row.ondblclick = () => openDM(id);
  });
}

// aceito o último pedido, a lista passa para os amigos, onde já dá para mandar um oi
async function aceitarPedido(id) {
  const ultimo = S.me.incoming.length <= 1;
  if ((await rpc('friends:accept', { id })).ok && ultimo && S.homeTab === 'pending') { S.homeTab = 'all'; renderTopbar(); renderHome(); }
}

async function claimDaily() {
  const res = await rpc('daily:claim');
  if (res.ok) { toast(`+${fmtNum(res.added)} cristais! Sequência de ${res.streak} dia(s).`, 'gem'); audioEngine.playTone('sininho'); }
}

// Adicionar amigo pelo ID, com prévia de quem é antes de enviar
function addFriendDialog(id = '') {
  let found = null, timer = null;
  openModal({
    title: 'Adicionar amigo', size: 'sm',
    body: `<p class="muted">Digite o número da pessoa. Ela recebe o pedido na hora.</p>
      <div class="id-input big"><span>#</span><input id="af-id" inputmode="numeric" maxlength="9" placeholder="12" autocomplete="off" aria-label="Número da pessoa" value="${esc(id)}" /></div>
      <div id="af-preview" class="af-preview"></div>`,
    onMount: (m) => {
      const inp = m.el.querySelector('#af-id');
      const prev = m.el.querySelector('#af-preview');
      inp.oninput = () => {
        inp.value = inp.value.replace(/[^\d]/g, '');
        clearTimeout(timer);
        found = null;
        prev.innerHTML = '';
        if (!inp.value) return;
        timer = setTimeout(async () => {
          const res = await rpc('friends:lookup', { id: inp.value }, { silent: true });
          if (!res.ok) { prev.innerHTML = `<p class="muted small">${esc(res.error)}</p>`; return; }
          found = res.profile;
          S.profiles[found.id] = S.profiles[found.id] || found;
          const rel = S.me.friends.includes(found.id) ? 'Vocês já são amigos.' : S.me.outgoing.includes(found.id) ? 'Pedido já enviado.' : S.me.incoming.includes(found.id) ? 'Essa pessoa já te mandou um pedido: enviar vai aceitar.' : '';
          prev.innerHTML = `<div class="af-card">${previewAvatar(found, 44)}<div><b>${esc(found.displayName)}</b><small>#${esc(found.id)} · nível ${esc(found.level)}</small></div></div>${rel ? `<p class="muted small">${rel}</p>` : ''}`;
        }, 300);
      };
      inp.onkeydown = (e) => { if (e.key === 'Enter') m.el.querySelector('[data-modal-action="1"]').click(); };
      if (id) inp.oninput();
    },
    actions: [{ label: 'Cancelar' }, { label: 'Enviar pedido', kind: 'primary', fn: async (m) => {
      const res = await rpc('friends:request', { id: m.el.querySelector('#af-id').value });
      if (res.ok) pedirAvisos();
      return res.ok;
    } }]
  });
}

// ---------------- grupos ----------------
function createGroupDialog(preselect = []) {
  if (!S.me.friends.length) return toast('Adicione amigos antes de criar um grupo.', 'error');
  openModal({
    title: 'Novo grupo', size: 'sm',
    body: `<label class="field"><span>Nome do grupo</span><input id="g-name" maxlength="40" placeholder="Time de sexta" /></label>
      <div class="field"><span>Amigos (até 9)</span>${S.me.friends.length >= MUITOS_AMIGOS ? campoDeBusca('g-busca') : ''}<div class="pick-list checks">${S.me.friends.map(f => `<label class="pick-item">${avatarHtml(f, 26)}<span>${esc(prof(f).displayName)}</span><small>#${esc(f)}</small><input type="checkbox" value="${esc(f)}" ${preselect.includes(f) ? 'checked' : ''} /></label>`).join('')}</div>${NINGUEM}</div>`,
    onMount: (m) => {
      const busca = m.el.querySelector('#g-busca');
      if (busca) busca.oninput = () => filtrarLista(m.el, '.pick-item', busca.value);
    },
    actions: [{ label: 'Cancelar' }, {
      label: 'Criar grupo', kind: 'primary', fn: async (m) => {
        const members = $$('.pick-list input:checked', m.el).map(i => i.value);
        const res = await rpc('group:create', { name: m.el.querySelector('#g-name').value, members });
        if (res.ok) { S.view = 'home'; S.activeServerId = null; setTimeout(() => openChannel(res.groupId), 150); }
        return res.ok;
      }
    }]
  });
}

function groupMenu(el) {
  const g = S.groups.find(x => x.id === S.activeChannelId), r = el.getBoundingClientRect();
  if (g) openMenu(r.left - 180, r.bottom + 6, opcoesDoGrupo(g));
}
function opcoesDoGrupo(g) {
  if (g.ia) return opcoesDoAssistente(g);
  return [
    { label: 'Renomear grupo', icon: 'pencil', fn: async () => { const n = await promptDialog('Renomear grupo', { label: 'Nome', value: g.name, maxlength: 40 }); if (n) rpc('group:rename', { groupId: g.id, name: n }); } },
    { label: 'Adicionar amigo', icon: 'user-plus', fn: () => {
      const options = S.me.friends.filter(f => !g.members.includes(f));
      if (!options.length) return toast('Todos os seus amigos já estão no grupo.', 'error');
      openModal({ title: 'Adicionar ao grupo', size: 'sm', body: `<div class="pick-list">${options.map(f => `<button class="pick-item" data-id="${esc(f)}">${avatarHtml(f, 26)}<span>${esc(prof(f).displayName)}</span><small>#${esc(f)}</small></button>`).join('')}</div>`,
        onMount: (m) => m.el.querySelectorAll('[data-id]').forEach(b => b.onclick = async () => { if ((await rpc('group:add', { groupId: g.id, id: b.dataset.id })).ok) m.close(); }) });
    } },
    '-',
    { label: 'Sair do grupo', icon: 'log-out', danger: true, fn: async () => { if (await confirmDialog('Sair do grupo', `Sair de "${g.name}"?`, { ok: 'Sair', danger: true })) rpc('group:leave', { groupId: g.id }); } }
  ];
}

// ---------------- lista de membros ----------------
function renderMembersPanel(panel) {
  let ids = [], srv = null;
  if (S.view === 'server') { srv = activeServer(); if (!srv) return; ids = Object.keys(srv.members); }
  else if (S.activeChannelId?.startsWith('gdm-')) ids = S.groups.find(g => g.id === S.activeChannelId)?.members || [];
  const info = channelContextInfo();
  if (info?.kind === 'server' && info.ch.isPrivate) {
    ids = ids.filter(uid => uid === srv.ownerId || (srv.members[uid] || []).some(r => info.ch.allowedRoles.includes(r)) || srv.roles.some(r => (srv.members[uid] || []).includes(r.id) && r.permissions.includes('ADMINISTRATOR')));
  }
  const groups = new Map();
  const online = [], offline = [];
  for (const uid of ids) (prof(uid).status === 'offline' ? offline : online).push(uid);
  for (const uid of online) {
    const r = srv ? topRole(srv, uid) : null;
    const key = r?.separate ? r.id : '_online';
    if (!groups.has(key)) groups.set(key, { id: key, title: r?.separate ? r.name : 'Online', pos: r?.separate ? r.pos : -1, list: [] });
    groups.get(key).list.push(uid);
  }
  const ordered = Array.from(groups.values()).sort((a, b) => b.pos - a.pos);
  if (offline.length) ordered.push({ id: '_offline', title: 'Offline', list: offline, off: true });
  const row = (uid, off) => {
    const p = prof(uid);
    const r = srv ? topRole(srv, uid) : null;
    const timed = srv && (srv.timeouts?.[uid] || 0) > Date.now();
    const sub = p.richPresence ? `${icon('swords', 11)} ${esc(p.richPresence.game)}` : esc(p.customStatus || '');
    return `<div class="member ${off ? 'off' : ''} ${nameplateClass(uid)}" data-user="${esc(uid)}">
      ${avatarHtml(uid, 32, { status: !off })}
      <div class="member-text"><span class="member-name">${nameHtml(uid, { color: r?.color })}${srv?.ownerId === uid ? `<span class="owner" title="Dono do servidor">${icon('crown', 12)}</span>` : ''}${timed ? `<span title="De castigo">${icon('timer', 12, 'dim')}</span>` : ''}</span>${sub ? `<small>${sub}</small>` : ''}</div>
    </div>`;
  };
  // linha por linha: trocar a lista inteira a cada entrada e saída a fazia pular para o topo
  let box = panel.querySelector('.members-list');
  if (!box) { panel.innerHTML = '<div class="panel-scroll members-list"></div>'; box = panel.querySelector('.members-list'); }
  if (box._de !== S.activeChannelId) { box._de = S.activeChannelId; box.scrollTop = 0; }
  paintRows(box, ordered.flatMap(g => [[`grupo ${g.id}`, `<div class="members-title"><span>${esc(g.title)}</span><span>${g.list.length}</span></div>`],
    ...g.list.sort((a, b) => ordemAlfabetica(prof(a).displayName, prof(b).displayName)).map(u => [u, row(u, g.off)])]));
  tornarTeclavel(panel);
}
