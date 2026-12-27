// Telas próprias de celular, feitas primeiro para o iPhone (daí o nome) e usadas também no Android.
// Nada aqui roda em PC: boot-guard.js só marca <html class="iphone"> em celular.
if (document.documentElement.classList.contains('iphone')) (() => {
  const html = document.documentElement, app = $('#app'), principal = $('.main');
  // árabe, persa e urdu leem da direita: voltar e responder trocam de lado junto com a tela
  const lado = html.dir === 'rtl' ? -1 : 1;
  const TROCA = 280; // tempo da animação entre telas, igual ao do iphone.css
  const semMovimento = matchMedia('(prefers-reduced-motion: reduce)');
  let saindo = 0;

  // ---------- telas: lista de conversas, conversa e páginas (amigos, loja, planos) ----------
  const abas = document.createElement('nav');
  abas.className = 'abas';
  abas.setAttribute('aria-label', 'Principal');
  abas.innerHTML = [['conversas', 'messages-square', 'Conversas'], ['amigos', 'users', 'Amigos'], ['loja', 'shopping-bag', 'Loja'], ['planos', 'gem', 'Planos'], ['eu', 'circle-user-round', 'Eu']]
    .map(([id, ic, nome]) => `<button type="button" data-aba="${id}">${icon(ic, 24)}<span>${nome}</span></button>`).join('');
  app.appendChild(abas);

  function marcarAba() {
    const atual = html.dataset.tela === 'pagina' ? { home: 'amigos', shop: 'loja', gr: 'planos' }[S.view] : 'conversas';
    abas.querySelectorAll('[data-aba]').forEach(b => {
      b.classList.toggle('ativa', b.dataset.aba === atual);
      if (b.dataset.aba === atual) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      b.querySelector('.pill-badge')?.remove();
    });
    let novas = 0;
    for (const canal of S.unread.keys()) if (canal !== S.activeChannelId) novas += novidades(canal).count;
    const pedidos = (S.me?.incoming || []).length;
    const selo = (aba, n) => { if (n) abas.querySelector(`[data-aba="${aba}"]`).insertAdjacentHTML('beforeend', `<span class="pill-badge">${n > 99 ? '99+' : n}</span>`); };
    selo('conversas', novas);
    selo('amigos', pedidos);
    selo('eu', numeroAdm());
  }
  function irPara(tela) {
    clearTimeout(saindo);
    // só a conversa desliza: entre as abas a troca é seca, como nos apps do iPhone
    if (html.dataset.tela === 'pagina' && tela === 'lista') {
      principal.style.transition = 'none';
      requestAnimationFrame(() => requestAnimationFrame(() => { principal.style.transition = ''; }));
    }
    html.dataset.tela = tela;
    if (tela !== 'conversa') document.activeElement?.blur?.();
    marcarAba();
    pintarRelogio();
  }
  // Sair da conversa no meio de uma gravação solta o microfone e não envia nada. Se a pessoa já mandou enviar, segue.
  function largarGravacao() {
    const rec = chat.recorder;
    if (!rec || rec.state === 'inactive') return;
    rec.descartar = true;
    rec.stop();
    toast('Gravação descartada.');
  }
  const sairDaConversa = () => { if (html.dataset.tela === 'conversa') largarGravacao(); };
  // O canal é fechado na hora (senão mensagens novas dele contariam como lidas); a tela só é
  // redesenhada depois de sair de vista. Abrir outra conversa no meio cancela o redesenho.
  function voltar() {
    if (html.dataset.tela !== 'conversa') return;
    largarGravacao();
    saveDraft(S.activeChannelId, $('#composer-input').value);
    trimCache(S.channelCache.get(S.activeChannelId), CACHE_TAIL);
    irPara('lista');
    S.activeChannelId = null;
    S.panel = null;
    leaveChannelRoom();
    renderLists();
    saindo = setTimeout(renderAll, TROCA);
  }
  html.dataset.tela = 'lista';

  const abrirCanal = openChannel, inicio = goHome, desenhar = renderAll, trilho = renderRail, lateral = renderSidebar, topo = renderTopbar;
  openChannel = function (id, ...a) {
    if (id !== S.activeChannelId) largarGravacao();
    if (channelContextInfo(id)) { fecharCall(); irPara('conversa'); }
    return abrirCanal(id, ...a);
  };
  goHome = function (aba) { sairDaConversa(); irPara(typeof aba === 'string' ? 'pagina' : 'lista'); return inicio(aba); };
  ACTIONS.home = () => { goHome(); irPara('pagina'); };
  // Tocar num servidor mostra os canais dele; nenhum canal é aberto (nem dado como lido) sozinho.
  openServer = function (id) {
    if (!S.servers.some(s => s.id === id)) return goHome();
    sairDaConversa();
    fecharCall();
    irPara('lista');
    S.view = 'server';
    S.activeServerId = id;
    S.activeChannelId = null;
    S.panel = null;
    saveLastView();
    leaveChannelRoom();
    renderAll();
  };
  const pagina = (abrir) => function (...a) { sairDaConversa(); fecharCall(); irPara('pagina'); return abrir(...a); };
  openShop = pagina(openShop);
  openGR = pagina(openGR);
  openAdmin = pagina(openAdmin);
  renderAll = function (...a) {
    if (html.dataset.tela === 'conversa' && !S.activeChannelId) irPara('lista');
    return desenhar(...a);
  };
  renderRail = function (...a) { const r = trilho(...a); marcarAba(); return r; };
  ACTIONS['mobile-menu'] = voltar;

  renderSidebar = function (...a) {
    const r = lateral(...a), corpo = $('#side-body');
    if (S.view === 'server' && activeServer()) return r;
    // quem tem mensagem nova sobe para o começo da lista
    const secao = corpo.querySelector('.side-section');
    if (secao) secao.after(...corpo.querySelectorAll('.side-item.dm.unread'));
    const vazio = corpo.querySelector('.side-empty');
    if (vazio) vazio.outerHTML = emptyState('users', 'Nenhuma conversa ainda', 'Mande o seu link para alguém ou adicione um amigo pelo número.', `<button class="btn primary" data-act="${podeCompartilhar() ? 'share-friend-link' : 'copy-friend-link'}">${icon('link', 16)} Mandar meu link</button><button class="btn" data-act="add-friend">${icon('user-plus', 16)} Adicionar amigo</button>`);
    // esta é a primeira tela no iPhone: os primeiros passos só na aba Amigos passariam em branco
    corpo.querySelector('.passos')?.remove();
    if (vazio) secao?.insertAdjacentHTML('beforebegin', primeirosPassos()); else corpo.insertAdjacentHTML('beforeend', primeirosPassos()); // quem já conversa vê as conversas antes
    return r;
  };
  // No topo da conversa só cabem dois botões sem espremer o nome: o resto vai para uma folha.
  renderTopbar = function (...a) {
    const r = topo(...a), acoes = S.activeChannelId && $('#topbar .tb-actions');
    if (acoes && !acoes.querySelector('.mais-conversa')) acoes.insertAdjacentHTML('beforeend', `<button class="ghost-icon mais-conversa" data-act="chat-more" title="Mais opções" aria-label="Mais opções">${icon('ellipsis', 22)}</button>`);
    return r;
  };
  ACTIONS['chat-more'] = () => {
    const info = channelContextInfo();
    if (!info) return;
    const assunto = info.ch?.topic;
    openMenu(0, 0, [
      assunto && { html: `<p class="folha-assunto">${esc(assunto)}</p>` },
      info.kind === 'dm' ? { label: 'Ver perfil', icon: 'circle-user-round', fn: () => togglePanel('profile') } : !info.group?.ia && { label: 'Membros', icon: 'users', fn: () => togglePanel('members') },
      { label: 'Mensagens fixadas', icon: 'pin', fn: () => togglePanel('pins') },
      itemDeSilencio(S.activeChannelId),
      info.kind === 'server' && info.srv.id !== 'srv-geral' && { label: 'Convidar pessoas', icon: 'user-plus', fn: () => inviteDialog(info.srv) },
      ...(info.kind === 'group' ? opcoesDoGrupo(info.group) : [])
    ]);
  };
  $('#topbar').addEventListener('click', (e) => {
    if (html.dataset.tela !== 'conversa' || !e.target.closest('.tb-title') || e.target.closest('[data-user]')) return;
    togglePanel(channelContextInfo()?.kind === 'dm' ? 'profile' : 'members');
  });

  // as abas do painel ADM não cabem na tela: a escolhida vem para o meio
  const painelAdm = renderAdmin;
  renderAdmin = function (...a) {
    const r = painelAdm(...a), aba = $('.adm-tab.active'), faixa = aba?.parentElement;
    if (faixa) faixa.scrollLeft = aba.offsetLeft - (faixa.clientWidth - aba.offsetWidth) / 2;
    return r;
  };
  // a ficha da pessoa abre embaixo da lista, fora da tela: leva até ela
  const inspecionar = admInspect;
  admInspect = async function (id) {
    const antes = A.inspectId, r = await inspecionar(id);
    if (A.inspectId && A.inspectId !== antes) {
      // scrollIntoView empurraria o app inteiro para cima junto
      const pagina = $('#view-admin'), ficha = $('.adm-profile');
      if (ficha) pagina.scrollTo({ top: pagina.scrollTop + ficha.getBoundingClientRect().top - pagina.getBoundingClientRect().top - 8, behavior: semMovimento.matches ? 'auto' : 'smooth' });
    }
    return r;
  };

  // ---------- painéis (membros, busca, fixadas, tópico) ocupam a tela toda ----------
  const painel = renderSidePanel;
  let painelAberto = null;
  renderSidePanel = function (...a) {
    const el = $('#side-panel'), rolado = el.querySelector('.panel-scroll')?.scrollTop || 0;
    const r = painel(...a);
    const aberto = el.classList.contains('hidden') ? null : S.panel;
    if (aberto) {
      const volta = '<button type="button" class="painel-volta" aria-label="Voltar"></button>', cabeca = el.querySelector('.panel-head');
      if (cabeca) cabeca.insertAdjacentHTML('afterbegin', volta);
      else el.insertAdjacentHTML('afterbegin', `<header class="panel-head">${volta}<h3>${aberto === 'members' ? 'Membros' : 'Perfil'}</h3></header>`);
      el.querySelector('.painel-volta').onclick = fecharPainel;
      if (aberto === 'search') $('#search-input').enterKeyHint = 'search';
      // alguém mudar de status redesenha o painel: a lista não pode voltar para o começo
      const rolagem = el.querySelector('.panel-scroll');
      if (rolagem && aberto === painelAberto && aberto !== 'thread') rolagem.scrollTop = rolado;
      if (aberto === 'thread' && painelAberto !== 'thread') document.activeElement?.blur?.(); // abre para ler, sem teclado
    }
    if (aberto !== painelAberto) { painelAberto = aberto; pintarRelogio(); }
    return r;
  };
  function fecharPainel() {
    const el = $('#side-panel'), nome = S.panel;
    if (!nome) return;
    const fim = () => { el.classList.remove('indo'); el.style.transform = ''; if (S.panel === nome) togglePanel(nome); };
    if (semMovimento.matches) return fim();
    document.activeElement?.blur?.();
    el.classList.add('indo');
    el.style.transform = `translateX(${100 * lado}%)`;
    setTimeout(fim, 220);
  }
  // achar uma mensagem na busca ou nas fixadas leva até ela, então o painel sai da frente
  const irAteMensagem = scrollToMessage;
  scrollToMessage = function (id) { if (S.panel) fecharPainel(); return irAteMensagem(id); };

  function menuEu() {
    openMenu(0, 0, [
      { html: `<div class="folha-eu">${avatarHtml(S.me.id, 52, { status: true })}<div><b>${esc(S.me.displayName)}</b><small>#${esc(S.me.id)} · ${esc(STATUS_LABEL[S.me.status] || '')}</small></div></div>` },
      { label: 'Mudar status', icon: 'circle', fn: () => statusMenu({}) },
      { label: 'Editar perfil', icon: 'pencil', fn: () => openSettings('profile') },
      { label: 'Copiar meu número', icon: 'copy', fn: () => copyText(`#${S.me.id}`, 'Número copiado.') },
      { label: 'Falar com a equipe', icon: 'hand', fn: () => openSupport() },
      S.me.isPlatformAdmin && { label: 'Painel ADM', icon: 'diamond', hint: numeroAdm() || '', fn: () => openAdmin() },
      { label: 'Músicas', icon: 'music', fn: () => niteMusica.abrir() },
      { label: 'Configurações', icon: 'settings', fn: () => openSettings() }
    ]);
  }
  abas.addEventListener('click', (e) => {
    const aba = e.target.closest('[data-aba]')?.dataset.aba;
    if (!aba || !S.ready) return;
    // tocar de novo na aba aberta volta ao começo da lista; com pedido de amizade esperando, vai para ele
    if (e.target.closest('[data-aba]').classList.contains('ativa') && !(aba === 'amigos' && S.me.incoming?.length && S.homeTab !== 'pending')) {
      const rola = html.dataset.tela === 'lista' ? $('#side-body') : $('.view:not(.hidden)');
      if (rola?.scrollTop > 8) return rola.scrollTo({ top: 0, behavior: semMovimento.matches ? 'auto' : 'smooth' });
    }
    if (aba === 'conversas') goHome();
    if (aba === 'amigos') {
      // o número na aba é de pedidos: o primeiro toque já mostra onde aceitar
      if (S.me.incoming?.length && !(html.dataset.tela === 'pagina' && S.view === 'home')) S.homeTab = 'pending';
      ACTIONS.home();
    }
    if (aba === 'loja') openShop();
    if (aba === 'planos') openGR();
    if (aba === 'eu') menuEu();
  });

  // ---------- menus e cartões sobem de baixo, com fundo escuro que fecha ao tocar ----------
  let fundo = null;
  const despedir = (el, tempo) => { el.classList.add('saindo'); setTimeout(() => el.remove(), semMovimento.matches ? 0 : tempo); };
  const tirarFundo = () => { if (fundo && !openMenuEl && !popEl) { despedir(fundo, 180); fundo = null; pintarRelogio(); } };
  const porFundo = () => {
    if (fundo) return;
    setTimeout(pintarRelogio);
    fundo = document.createElement('div');
    fundo.className = 'fundo-folha';
    fundo.onclick = () => { closeMenu(); closePop(); };
    document.body.appendChild(fundo);
  };
  const abrirMenu = openMenu, abrirCartao = openPopover;
  closeMenu = function () { const el = openMenuEl; openMenuEl = null; if (el) despedir(el, 200); tirarFundo(); };
  closePop = function () { const el = popEl; popEl = null; if (el) despedir(el, 200); tirarFundo(); };
  const folha = (abrir, fechar) => function (...a) {
    fechar();
    document.activeElement?.blur?.();
    const el = abrir(...a);
    el.insertAdjacentHTML('afterbegin', '<div class="puxador"></div>');
    porFundo();
    return el;
  };
  openMenu = folha(abrirMenu, () => closePop());
  openPopover = folha(abrirCartao, () => closeMenu());
  // core.js guarda o closeMenu antigo para quando o app perde o foco: sem isto sobrava só o fundo escuro
  window.addEventListener('blur', () => { closeMenu(); });

  const PADRAO = ['👍', '😂', '❤️', '🔥', '👀', '🎉'];
  const menuDaMensagem = messageMenu;
  messageMenu = function (id, x, y) {
    menuDaMensagem(id, x, y);
    const msg = msgById(id);
    if (!openMenuEl || !msg) return;
    const linha = document.createElement('div');
    linha.className = 'reacoes-rapidas';
    linha.innerHTML = [...new Set([...safeArray('dgr_recent_emojis', []), ...PADRAO])].slice(0, 6)
      .map(em => `<button type="button" aria-label="Reagir com ${esc(em)}">${esc(em)}</button>`).join('');
    linha.onclick = (e) => { const b = e.target.closest('button'); if (b) { closeMenu(); reactTo(msg, b.textContent); } };
    openMenuEl.querySelector('.puxador').after(linha);
  };

  // ---------- janelas ----------
  // Configurações: primeiro a lista de assuntos, depois o assunto em tela cheia, com voltar.
  const ajustes = openSettings, ajustesServidor = openServerSettings;
  function emDuasTelas(modal, titulo, lista) {
    const caixa = modal?.el.querySelector('.settings-layout');
    if (!caixa) return;
    caixa.insertAdjacentHTML('afterbegin', `<header class="set-topo"><button type="button" class="painel-volta">Voltar</button><b>${esc(titulo)}</b></header>`);
    caixa.classList.toggle('so-lista', lista);
    caixa.querySelector('.set-topo .painel-volta').onclick = () => { document.activeElement?.blur?.(); caixa.classList.add('so-lista'); };
    caixa.querySelector('.settings-nav').addEventListener('click', (e) => {
      if (!e.target.closest('[data-stab], [data-sstab], [data-ajuste]')) return;
      caixa.classList.remove('so-lista');
      // o ajuste buscado foi procurado com a página ainda escondida: só agora dá para rolar até ele
      const conteudo = caixa.querySelector('.settings-content'), achado = conteudo.querySelector('.achado');
      if (achado) conteudo.scrollTop += achado.getBoundingClientRect().top - conteudo.getBoundingClientRect().top - 24;
    });
  }
  openSettings = function (aba) { ajustes(aba); emDuasTelas(settingsModal, 'Configurações', !aba); };
  openServerSettings = function (id, aba, uid) { ajustesServidor(id, aba, uid); if (srvSettings) emDuasTelas(srvSettings.modal, 'Configurações do servidor', !aba); };

  // tocar na foto ou abrir com dois dedos aumenta (aí ela rola); o resto do visor é o mesmo do PC
  const verFoto = lightbox;
  lightbox = function (fotos, atual) {
    verFoto(fotos, atual);
    const m = modalStack[modalStack.length - 1], palco = m.el.querySelector('.lb-palco'), img = palco.querySelector('img');
    let normal = 0, pinca = null, pincou = 0;
    // muda o tamanho sem tirar do lugar o ponto que está embaixo do dedo
    const tamanho = (largura, x, y) => {
      if (!m.el.classList.contains('zoom')) normal = img.offsetWidth;
      const a = img.getBoundingClientRect(), fx = (x - a.left) / a.width, fy = (y - a.top) / a.height;
      const perto = largura > normal * 1.05;
      m.el.classList.toggle('zoom', perto);
      img.style.width = perto ? `${Math.min(largura, normal * 5)}px` : '';
      if (!perto) return;
      const b = img.getBoundingClientRect();
      palco.scrollLeft += b.left + fx * b.width - x;
      palco.scrollTop += b.top + fy * b.height - y;
    };
    img.onclick = (e) => { if (Date.now() - pincou > 400) tamanho(m.el.classList.contains('zoom') ? 0 : img.offsetWidth * 2.6, e.clientX, e.clientY); };
    // outra foto começa inteira
    img.addEventListener('load', () => {
      m.el.classList.remove('zoom');
      img.style.width = '';
      if (!semMovimento.matches) img.animate([{ opacity: .3 }, { opacity: 1 }], 160);
    });
    const dois = (t) => ({ d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    palco.addEventListener('touchstart', (e) => { pinca = e.touches.length === 2 ? { d: dois(e.touches).d, largura: img.offsetWidth } : null; }, { passive: true });
    palco.addEventListener('touchmove', (e) => {
      if (!pinca || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const t = dois(e.touches);
      pincou = Date.now();
      tamanho(pinca.largura * t.d / pinca.d, t.x, t.y);
    }, { passive: false });
    palco.addEventListener('touchend', () => { pinca = null; });
  };
  // em celular a página não consegue mostrar avisos do sistema: no lugar da opção morta, uma explicação
  html.classList.add('sem-avisos');
  const ajustesDeAviso = settingsNotifications;
  settingsNotifications = function (box) {
    ajustesDeAviso(box);
    const linha = box.querySelector('.set-sec .switch-row');
    if (linha) linha.outerHTML = '<p class="muted small">No celular os avisos tocam enquanto o NiteGR está aberto. Com ele fechado, o que chegou aparece quando você voltar.</p>';
  };
  // fora da página o iPhone às vezes esquece de avisar que o arquivo foi escolhido
  pickFile = (accept = 'image/*') => new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.hidden = true;
    document.body.appendChild(inp);
    inp.onchange = () => { inp.remove(); resolve(inp.files[0] || null); };
    inp.oncancel = () => { inp.remove(); resolve(null); };
    inp.click();
  });

  // ---------- compositor: um botão "+" junta anexo, enquete e voz ----------
  const campo = $('#composer-input'), compositor = $('#composer');
  campo.enterKeyHint = 'send';
  const mais = document.createElement('button');
  mais.type = 'button';
  mais.className = 'tool mais';
  mais.setAttribute('aria-label', 'Anexar, enquete ou voz');
  mais.innerHTML = icon('plus', 23);
  compositor.prepend(mais);
  Object.assign($('#btn-record').dataset, { icon: 'mic', size: 21 }); // o desenho entra no hydrateIcons
  const escolher = (tipos) => { const f = $('#file-input'); f.accept = tipos; f.click(); };
  mais.onclick = () => openMenu(0, 0, [
    { label: 'Foto ou vídeo', icon: 'image', fn: () => escolher('image/*,video/*') },
    { label: 'Arquivo', icon: 'file', fn: () => escolher('') },
    { label: 'Enquete', icon: 'chart-column', fn: () => pollDialog() },
    ...opcoesDoCompositor(),
    { label: 'Mensagem de voz', icon: 'mic', fn: () => toggleVoiceRecording() }
  ]);
  // tocar nos botões do compositor não fecha o teclado
  compositor.addEventListener('mousedown', (e) => { if (e.target !== campo && e.target.closest('.tool')) e.preventDefault(); });

  const relogio = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600); return `${h ? h + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const gravar = toggleVoiceRecording;
  toggleVoiceRecording = async function () {
    const canal = S.activeChannelId, havia = chat.recorder;
    await gravar();
    if (!havia && chat.recorder && S.activeChannelId !== canal) return largarGravacao(); // saiu enquanto o aparelho pedia a permissão
    const rec = chat.recorder;
    if (!rec || $('.gravando')) return;
    const inicioGrav = Date.now(), el = document.createElement('div');
    el.className = 'gravando';
    el.innerHTML = `<button type="button" class="ghost-icon" data-cancelar aria-label="Descartar gravação">${icon('trash-2', 21)}</button>
      <i></i><b>0:00</b><span>Gravando</span><button type="button" class="tool send" data-enviar aria-label="Enviar gravação">${icon('send', 18)}</button>`;
    compositor.before(el);
    const tempo = setInterval(() => { el.querySelector('b').textContent = relogio(Date.now() - inicioGrav); }, 500);
    rec.addEventListener('stop', () => { clearInterval(tempo); el.remove(); }, { once: true });
    el.querySelector('[data-cancelar]').onclick = () => { rec.descartar = true; rec.stop(); };
    el.querySelector('[data-enviar]').onclick = () => rec.stop();
  };

  // ---------- call: barra presente em todas as telas e tela cheia com quem está nela ----------
  const call = document.createElement('section');
  call.className = 'tela-call';
  call.setAttribute('aria-label', 'Chamada de voz');
  call.innerHTML = `<header><button type="button" class="ghost-icon" data-call="fechar" aria-label="Minimizar">${icon('chevron-down', 26)}</button>
      <div><b class="call-sala"></b><small class="call-info"></small></div>
      <button type="button" class="ghost-icon" data-call="mais" aria-label="Opções da call">${icon('ellipsis', 24)}</button></header>
    <div class="call-corpo"><div class="call-gente"></div></div>
    <footer></footer>`;
  app.appendChild(call);
  call.querySelector('.call-corpo').prepend($('#stage')); // no iPhone a transmissão aparece aqui, não por cima da conversa
  const barras = ['fora', 'dentro'].map(lugar => {
    const b = document.createElement('div');
    b.className = `barra-call ${lugar} hidden`;
    return b;
  });
  app.appendChild(barras[0]);
  $('#topbar').after(barras[1]);
  new ResizeObserver(medirBarras).observe(barras[1]);
  // "Apertar para falar" depende de uma tecla que o iPhone não tem: ligado, o microfone nunca abriria
  voice.ptt = false;

  // ligação entre dois amigos tem tela própria (chamada.js); esta aqui é a das salas
  function abrirCall(video = false) {
    if (!voice.channelId) return;
    if (salaPrivada() && !video) return abrirChamada();
    document.activeElement?.blur?.();
    html.classList.add('call-aberta');
    pintarRelogio();
    // vídeo escondido fica parado no iPhone até alguém mandar tocar
    $$('#stage video').forEach(v => v.play?.()?.catch?.(() => {}));
  }
  function fecharCall() { if (html.classList.contains('call-aberta')) { html.classList.remove('call-aberta'); pintarRelogio(); } }
  const tempoCall = () => $$('.call-tempo').forEach(el => { el.textContent = tempoDeChamada(); });
  setInterval(() => { if (voice.channelId && !document.hidden) tempoCall(); }, 1000);

  function desenharCall() {
    const id = voice.channelId, entrando = !id && (voice.joining || voice.voltando);
    html.classList.toggle('em-call', !!id || !!entrando);
    const sit = situacaoDaVoz();
    barras.forEach(b => { b.classList.toggle('hidden', !id && !entrando); b.dataset.tipo = sit.tipo; });
    if (entrando) { barras.forEach(b => { b.innerHTML = `<span class="barra-abrir">${icon('loader-circle', 19, 'spin')}<span><b>${voice.voltando ? 'Reconectando…' : 'Entrando na call'}</b></span></span>${voice.voltando ? `<button type="button" class="barra-btn sair" data-call="sair" aria-label="Sair da call">${icon('phone-off', 20)}</button>` : ''}`; }); return; }
    if (!id) return fecharCall();
    const f = findChannel(id), gente = S.voiceStates[id] || [], mudo = semVoz(), surdo = voice.deafened;
    const aoVivo = gente.some(u => u.streaming);
    const conteudo = `<button type="button" class="barra-abrir" data-call="abrir">${icon('volume-2', 19)}<span><b>${esc(nomeDaSala(id))}</b><small>${sit.tipo === 'boa' ? '<span class="call-tempo"></span>' : esc(sit.titulo)}${gente.length > 1 && !salaPrivada() ? ` · <span>${gente.length} pessoas</span>` : ''}</small></span>${aoVivo ? '<span class="live">AO VIVO</span>' : ''}</button>
      <button type="button" class="barra-btn ${mudo ? 'desligado' : ''}" data-call="mudo" aria-pressed="${mudo}" aria-label="${mudo ? 'Ativar microfone' : 'Silenciar microfone'}">${icon(mudo ? 'mic-off' : 'mic', 20)}</button>
      <button type="button" class="barra-btn sair" data-call="sair" aria-label="Sair da call">${icon('phone-off', 20)}</button>`;
    barras.forEach(b => { b.innerHTML = conteudo; });
    call.querySelector('.call-sala').textContent = nomeDaSala(id);
    call.querySelector('.call-info').innerHTML = `<span>${esc(f?.srv.name || '')}</span> <span class="call-tempo"></span>`;
    const falando = new Set($$('.call-pessoa.speaking', call).map(e => e.dataset.voiceUser));
    const grade = call.querySelector('.call-gente');
    // quem está com a câmera aberta já aparece no vídeo, em cima
    const semCamera = gente.filter(u => !cameraDe(u.uid));
    grade.dataset.n = Math.min(semCamera.length, 9);
    grade.innerHTML = semCamera.map(u => `<div class="call-pessoa ${falando.has(u.uid) ? 'speaking' : ''}" data-user="${esc(u.uid)}" data-voice-user="${esc(u.uid)}">
        ${avatarHtml(u.uid, 76)}<span class="call-nome">${u.deafened ? icon('headphone-off', 15) : u.muted ? icon('mic-off', 15) : ''}<span>${esc(prof(u.uid).displayName)}</span></span>${u.streaming ? '<span class="live">AO VIVO</span>' : ''}</div>`).join('')
      + avisosDaVoz(sit)
      + (gente.length < 2 && !salaPrivada() ? '<p class="call-sozinho">Só você por aqui. Quem entrar na sala aparece nesta tela.</p>' : '');
    const botao = (acao, ic, nome, cls = '') => `<button type="button" class="${cls}" data-call="${acao}"><i>${icon(ic, 25)}</i><span>${nome}</span></button>`;
    call.querySelector('footer').innerHTML = botao('mudo', mudo ? 'mic-off' : 'mic', mudo ? 'Ativar mic' : 'Silenciar', mudo ? 'desligado' : '')
      + botao('surdo', surdo ? 'headphone-off' : 'headphones', surdo ? 'Ouvir' : 'Não ouvir', surdo ? 'desligado' : '')
      + botao('camera', camera.minha ? 'video-off' : 'video', 'Câmera', camera.minha ? 'ao-vivo' : '')
      + (podeTransmitir() ? botao('tela', transmitindo() ? 'monitor-off' : 'monitor-up', 'Tela', transmitindo() ? 'ao-vivo' : '') : '')
      + botao('sair', 'phone-off', 'Sair', 'sair');
    ligarAvisos(grade);
    tempoCall();
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-call]');
    if (!b) return;
    const acao = b.dataset.call;
    if (acao === 'abrir') abrirCall();
    if (acao === 'fechar') fecharCall();
    if (acao === 'mudo') toggleMute();
    if (acao === 'surdo') toggleDeafen();
    if (acao === 'sair') leaveVoice();
    if (acao === 'tela') alternarTela(b.getBoundingClientRect());
    if (acao === 'camera') alternarCamera();
    if (acao === 'mais') openMenu(0, 0, [
      { label: 'Sons', icon: 'sticker', fn: () => soundboardPopover(b.getBoundingClientRect()) },
      { label: 'Músicas', icon: 'music', fn: () => niteMusica.abrir() },
      { label: voice.noiseSuppression ? 'Desligar supressão de ruído' : 'Ligar supressão de ruído', icon: 'wand-sparkles', fn: () => $('#vp-ns')?.click() },
      { label: 'Áudio espacial', icon: 'orbit', fn: () => $('#vp-spatial')?.click() },
      { label: 'Configurações de voz', icon: 'settings', fn: () => openSettings('voice') }
    ]);
  });
  const painelDeVoz = renderVoicePanel, palco = renderStage, entrar = joinVoice;
  const camerasDaLigacao = camerasNaLigacao;
  camerasNaLigacao = function () { camerasDaLigacao(); desenharCall(); }; // abriu ou fechou uma câmera
  renderVoicePanel = function (...a) { const r = painelDeVoz(...a); desenharCall(); return r; };
  renderStage = function (...a) { const r = palco(...a); $('#stage').classList.toggle('hidden', !$('#stage-grid').children.length); return r; };
  joinVoice = async function (id, opcoes = {}) {
    if (voice.channelId === id) { abrirCall(); return false; }
    const indo = entrar(id, opcoes);
    desenharCall();
    let entrou = false;
    try { entrou = await indo; } finally { desenharCall(); }
    // voltando de uma queda ou numa ligação particular, a tela que está aberta continua
    if (entrou && !opcoes.volta && !salaPrivada()) abrirCall();
    return entrou;
  };
  const chamadaNaTela = desenharChamada, minimizar = minimizarChamada;
  desenharChamada = function (...a) {
    const estava = $('#chamada')?.classList.contains('ativa'), r = chamadaNaTela(...a);
    if (estava) $('#chamada')?.classList.add('sem-entrada'); // só redesenhou: não sobe de novo
    if ($('#chamada')) { closeMenu(); closePop(); document.activeElement?.blur?.(); }
    pintarRelogio();
    return r;
  };
  minimizarChamada = function (...a) {
    const el = $('#chamada'), copia = el && chamada.atual?.fase === 'ativa' && !semMovimento.matches ? el : null;
    const r = minimizar(...a);
    // a tela desce em vez de sumir
    if (copia) { copia.removeAttribute('id'); copia.classList.add('indo'); document.body.appendChild(copia); void copia.offsetWidth; copia.style.transform = 'translate3d(0, 100%, 0)'; setTimeout(() => copia.remove(), 260); }
    pintarRelogio();
    return r;
  };
  const fimDaTela = fecharTelaDaChamada;
  fecharTelaDaChamada = function (...a) { const r = fimDaTela(...a); pintarRelogio(); return r; };
  assistirTransmissao = function () { minimizarChamada(); abrirCall(true); };

  // ---------- gestos ----------
  // O iPhone não envia "botão direito": segurar o dedo faz esse papel no app inteiro.
  // Arrastar da beirada esquerda volta; arrastar a mensagem para a esquerda responde;
  // arrastar uma folha ou o topo de uma janela para baixo fecha.
  let g = null, rolouEm = 0;
  document.addEventListener('scroll', () => { rolouEm = performance.now(); }, { capture: true, passive: true });
  const fora = (el) => !el.isConnected;
  // algo que rola de lado entre o dedo e o limite: o gesto é dele
  const rolaDeLado = (el, ate) => {
    for (; el && el !== ate; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
    return false;
  };
  const noTopo = (el, ate) => { for (; el; el = el.parentElement) { if (el.scrollTop > 0) return false; if (el === ate) return true; } return true; };

  function limparAlvo(g) {
    clearTimeout(g.espera);
    if (g.alvo) { g.alvo.style.transform = ''; g.alvo.classList.remove('arrastando', 'vai-responder'); g.alvo.querySelector('.seta-responder')?.remove(); }
    for (const [nome, fn] of g.extras || []) g.el.removeEventListener(nome, fn);
  }
  function soltar() { if (g) { limparAlvo(g); g = null; } }

  const naBorda = (t) => (lado > 0 ? t.clientX : innerWidth - t.clientX) < 26;

  function comecar(e) {
    soltar();
    if (e.touches.length !== 1) return;
    const t = e.touches[0], el = e.target;
    const folhaAberta = openMenuEl || popEl, janela = modalStack[modalStack.length - 1];
    g = { x: t.clientX, y: t.clientY, dx: 0, dy: 0, el, quando: e.timeStamp, folga: 9 }; // hora do toque, não de quando o aparelho conseguiu atender
    // Se a lista for redesenhada com o dedo na tela, o elemento tocado sai da página e o aviso de
    // "soltou" não chega mais ao documento. Ouvindo no próprio elemento, chega.
    g.extras = [['touchend', acabar], ['touchcancel', acabar]].map(([nome, fn]) => [nome, (ev) => { if (fora(el)) fn(ev); }]);
    for (const [nome, fn] of g.extras) el.addEventListener(nome, fn, { passive: false });
    if (el.closest('input, textarea, select, [contenteditable]')) return;

    const ligacaoAtiva = el.closest('#chamada');
    if (ligacaoAtiva) {
      if (ligacaoAtiva.classList.contains('ativa')) { g.modo = 'fechar'; g.alvo = ligacaoAtiva; }
      return;
    }
    if (folhaAberta) {
      if (folhaAberta.contains(el) && noTopo(el, folhaAberta)) { g.modo = 'folha'; g.alvo = folhaAberta; g.folga = 5; }
      return;
    }
    if (janela) {
      if (!janela.el.contains(el)) return;
      const topo = el.closest('.modal-head, .set-topo');
      const caixa = janela.el.querySelector('.settings-layout:not(.so-lista)');
      if (caixa && naBorda(t)) { g.modo = 'voltar'; g.alvo = caixa.querySelector('.settings-content'); }
      else if (topo && janela.dismissable) { g.modo = 'fechar'; g.alvo = janela.el; }
      return;
    }
    if (!app.contains(el) || el.closest('.abas, .barra-call, .tocador')) return;
    if (html.classList.contains('call-aberta')) {
      if (noTopo(el, call)) { g.modo = 'fechar'; g.alvo = call; }
    } else if (html.dataset.tela === 'conversa') {
      if (naBorda(t)) { g.modo = 'voltar'; g.alvo = S.panel ? $('#side-panel') : principal; return; }
      const linha = el.closest('#messages .msg[data-mid]');
      if (linha && !linha.matches('.system, .blocked, .editing') && !el.closest('audio, video') && !rolaDeLado(el, linha)) { g.modo = 'responder'; g.alvo = linha; }
    }
    // Dedo que pousa numa lista em movimento só está parando a rolagem: não é um toque longo.
    if (el.closest('audio, video') || performance.now() - rolouEm < 90) return;
    const atual = g;
    g.espera = setTimeout(() => {
      if (g !== atual) return;
      // o que está debaixo do dedo agora; links dentro da mensagem também abrem o menu dela
      const alvo = document.elementFromPoint(atual.x, atual.y);
      const quem = alvo?.closest('.msg[data-mid]') || alvo;
      if (!quem || quem.closest('.editing')) return;
      const tratado = !quem.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: atual.x, clientY: atual.y }));
      if (tratado) { atual.segurou = true; atual.modo = null; }
    }, 420);
  }

  function mover(e) {
    if (!g) return;
    if (g.segurou) { if (e.cancelable) e.preventDefault(); return; }
    if (e.touches.length !== 1) return soltar();
    const t = e.touches[0], agora = e.timeStamp;
    const dx = (t.clientX - g.x) * lado;
    g.vx = (dx - g.dx) / Math.max(1, agora - (g.antes || g.quando));
    g.vy = (t.clientY - g.y - g.dy) / Math.max(1, agora - (g.antes || g.quando));
    g.antes = agora;
    g.dx = dx;
    g.dy = t.clientY - g.y;
    const andou = Math.hypot(g.dx, g.dy);
    if (andou > 9) clearTimeout(g.espera);
    // puxar a conversa para baixo guarda o teclado
    if (g.dy > 60 && html.classList.contains('teclado') && !g.preso && g.el.closest('#messages')) campo.blur();
    if (!g.modo) return;
    if (!g.preso) {
      if (andou < g.folga) return;
      const deitado = Math.abs(g.dx) > Math.abs(g.dy) * 1.4;
      const certo = g.modo === 'voltar' ? deitado && g.dx > 0 : g.modo === 'responder' ? deitado && g.dx < 0 : !deitado && g.dy > 0;
      // se a rolagem do sistema já começou, o movimento é dela
      if (!certo || !e.cancelable) { g.modo = null; g.alvo = null; return; }
      g.preso = true;
      g.alvo.classList.add('arrastando');
      if (g.modo === 'responder') g.alvo.insertAdjacentHTML('beforeend', `<span class="seta-responder">${icon('reply', 18)}</span>`);
    }
    if (e.cancelable) e.preventDefault(); // o gesto já é nosso: a tela não rola junto
    if (g.modo === 'voltar') g.alvo.style.transform = `translate3d(${Math.max(0, g.dx) * lado}px, 0, 0)`;
    if (g.modo === 'fechar' || g.modo === 'folha') g.alvo.style.transform = `translate3d(0, ${Math.max(0, g.dy)}px, 0)`;
    if (g.modo === 'responder') {
      g.alvo.style.transform = `translate3d(${Math.max(-76, Math.min(0, g.dx)) * lado}px, 0, 0)`;
      g.alvo.classList.toggle('vai-responder', g.dx < -56);
    }
  }

  function acabar(e) {
    if (!g) return;
    const { modo, preso, segurou, dx, dy, alvo, antes, quando } = g;
    // a média do gesto segura o caso em que o último movimento quase não andou
    const media = Math.max(1, (antes || quando) - quando), vx = Math.max(g.vx || 0, dx / media), vy = Math.max(g.vy || 0, dy / media);
    if ((segurou || preso) && e.cancelable) e.preventDefault(); // não vira um toque no que está embaixo do dedo
    const cancelado = e.type === 'touchcancel', parado = e.timeStamp - (antes || 0) > 80;
    const passou = (d, v) => !cancelado && (d > 90 || (d > 24 && v > .5 && !parado)); // longe, ou curto e rápido
    if (preso && modo === 'folha' && passou(dy, vy)) {
      // a folha continua de onde o dedo largou
      clearTimeout(g.espera);
      alvo.classList.remove('arrastando');
      for (const [nome, fn] of g.extras) g.el.removeEventListener(nome, fn);
      g = null;
      closeMenu();
      return closePop();
    }
    soltar();
    if (!preso) return;
    if (modo === 'voltar' && passou(dx, vx)) {
      if (alvo.matches('.settings-content')) alvo.closest('.settings-layout').querySelector('.painel-volta').click();
      else if (alvo.id === 'side-panel') { alvo.style.transform = `translateX(${dx * lado}px)`; void alvo.offsetWidth; fecharPainel(); }
      else voltar();
    }
    if (modo === 'fechar' && passou(dy, vy)) {
      if (alvo === call) fecharCall();
      else if (alvo.id === 'chamada') { alvo.style.transform = `translate3d(0, ${dy}px, 0)`; minimizarChamada(); }
      else modalStack.find(m => m.el === alvo)?.close();
    }
    if (modo === 'responder' && !cancelado && dx < -56) { const msg = msgById(alvo.dataset.mid); if (msg) startReply(msg); }
  }
  document.addEventListener('touchstart', comecar, { passive: true });
  document.addEventListener('touchmove', mover, { passive: false });
  document.addEventListener('touchend', acabar, { passive: false });
  document.addEventListener('touchcancel', acabar);

  // ---------- teclado: a tela encolhe junto e o campo de escrever fica sempre à vista ----------
  const vv = window.visualViewport, caixa = $('#messages');
  let noFim = true;
  caixa.addEventListener('scroll', () => { noFim = caixa.scrollHeight - caixa.scrollTop - caixa.clientHeight < 90; }, { passive: true });
  // teclado, resposta, anexo ou texto de várias linhas encolhem a conversa: quem lia o fim continua no fim
  new ResizeObserver(() => { if (noFim && !caixa.querySelector('.sup-pagina')) caixa.scrollTop = caixa.scrollHeight; }).observe(caixa);
  // No app do Android a página inteira encolhe com o teclado: a comparação é com a maior altura já vista nesta largura.
  const android = /Android/.test(navigator.userAgent), cheia = {};
  const digitando = () => !!document.activeElement?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, [contenteditable=true]');
  const medir = () => {
    if (vv.scale > 1.02) return;
    const larg = window.innerWidth, base = Math.max(html.clientHeight, window.innerHeight);
    cheia[larg] = Math.max(cheia[larg] || 0, base);
    const aberto = (android && digitando() ? cheia[larg] : base) - vv.height > 120;
    html.classList.toggle('teclado', aberto);
    // com o teclado fechado vale a tela toda: o iPhone às vezes demora a zerar estes números
    if (aberto) {
      html.style.setProperty('--alt', `${Math.round(vv.height)}px`);
      html.style.setProperty('--topo', `${Math.round(Math.max(0, vv.offsetTop))}px`);
    } else {
      html.style.removeProperty('--alt');
      html.style.removeProperty('--topo');
      if (window.scrollY) window.scrollTo(0, 0);
    }
  };
  if (vv) { vv.addEventListener('resize', medir); vv.addEventListener('scroll', medir); medir(); }
  if (vv && android) for (const nome of ['focusin', 'focusout']) document.addEventListener(nome, () => setTimeout(medir, 60));

  // ---------- relógio e bateria legíveis sobre o que estiver no topo da tela ----------
  let corDoRelogio = '';
  function pintarRelogio() {
    const auth = $('#auth');
    const topo = $('#chamada') || (!auth.classList.contains('hidden') ? $('.auth-art') : html.classList.contains('call-aberta') ? call
      : S.panel && !$('#side-panel').classList.contains('hidden') ? $('#side-panel') : html.dataset.tela === 'lista' ? $('.rail') : principal);
    const [r, gr, b] = (getComputedStyle(topo).backgroundColor.match(/[\d.]+/g) || [0, 0, 0]).map(Number);
    // folhas e janelas escurecem o que está atrás do relógio
    const estilo = !fundo && !modalStack.length && r * .299 + gr * .587 + b * .114 > 150 ? 'LIGHT' : 'DARK';
    html.dataset.relogio = estilo;
    if (estilo === corDoRelogio) return;
    corDoRelogio = estilo;
    try { window.Capacitor?.nativePromise?.('SystemBars', 'setStyle', { style: estilo })?.catch?.(() => {}); } catch { }
  }
  new MutationObserver(pintarRelogio).observe(html, { attributes: true, attributeFilter: ['data-theme', 'data-cor', 'data-claro'] });
  new MutationObserver(pintarRelogio).observe($('#layer'), { childList: true });
  new MutationObserver(pintarRelogio).observe($('#auth'), { attributes: true, attributeFilter: ['class'] });
  pintarRelogio();

  // ---------- botão (ou gesto) de voltar do Android: fecha o que está por cima, uma coisa por vez ----------
  if (/Android/.test(navigator.userAgent)) {
    const guardar = () => { if (!history.state?.nite) history.pushState({ nite: 1 }, ''); };
    const fecharUma = () => {
      if ($('#tela-cheia')) return fecharTelaCheia(), true;
      if ($('#menu, .menu, .popover')) return closeMenu(), closePop(), true;
      const janela = modalStack.at(-1);
      if (janela) {
        const volta = janela.el.querySelector('.settings-layout:not(.so-lista) .set-topo .painel-volta');
        if (volta?.getClientRects().length) volta.click(); // do assunto para a lista de ajustes
        else if (janela.dismissable) janela.close();
        else toast('Use os botões desta janela para continuar.');
        return true;
      }
      if ($('#chamada')) return minimizarChamada(), true;
      if (html.classList.contains('call-aberta')) return fecharCall(), true;
      if (S.panel) return fecharPainel(), true;
      if (html.dataset.tela === 'conversa') return voltar(), true;
      if (html.dataset.tela === 'pagina') return abas.querySelector('[data-aba="conversas"]').click(), true;
      return false;
    };
    window.addEventListener('popstate', () => { if (fecharUma()) return guardar(); if (S.ready) toast('Volte de novo para sair.'); });
    document.addEventListener('touchend', guardar, { passive: true });
  }

  // ---------- voltar ao app: reconecta e religa o som que uma ligação de telefone interrompeu ----------
  const acordar = () => {
    if (document.hidden) return;
    if (S.socket && !S.socket.connected && !S.authTerminated) S.socket.connect();
    const som = audioEngine.ctx;
    if (som && voice.channelId && som.state !== 'running') som.resume().catch(() => {});
  };
  document.addEventListener('visibilitychange', acordar);
  window.addEventListener('pageshow', acordar);
  // No Safari o som só pode começar a partir de um toque; o primeiro deixa os avisos prontos.
  // Dentro do app não precisa, e ligar o som à toa pararia a música que a pessoa estiver ouvindo.
  if (!window.Capacitor) document.addEventListener('touchend', () => audioEngine.ensureContext(), { once: true, passive: true });
  document.addEventListener('touchend', acordar, { passive: true });
  const ligacao = receberLigacao;
  receberLigacao = function (l) { closeMenu(); closePop(); document.activeElement?.blur?.(); return ligacao(l); };
})();
