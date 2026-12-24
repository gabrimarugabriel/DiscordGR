// Jeito de usar próprio do iPhone. Nada aqui roda em PC ou Android:
// boot-guard.js só marca <html class="iphone"> quando o aparelho é um iPhone.
if (document.documentElement.classList.contains('iphone')) (() => {
  const html = document.documentElement;
  const TROCA = 280; // tempo da animação entre telas, igual ao do iphone.css
  let saindo = 0;

  // ---------- telas: lista de conversas, conversa e páginas (amigos, loja, planos) ----------
  const abas = document.createElement('nav');
  abas.className = 'abas';
  abas.setAttribute('aria-label', 'Principal');
  abas.innerHTML = [['conversas', 'messages-square', 'Conversas'], ['amigos', 'users', 'Amigos'], ['loja', 'shopping-bag', 'Loja'], ['planos', 'gem', 'Planos'], ['eu', 'circle-user-round', 'Eu']]
    .map(([id, ic, nome]) => `<button type="button" data-aba="${id}">${icon(ic, 24)}<span>${nome}</span></button>`).join('');
  $('#app').appendChild(abas);

  function marcarAba() {
    const atual = html.dataset.tela === 'pagina' ? { home: 'amigos', shop: 'loja', gr: 'planos' }[S.view] : 'conversas';
    abas.querySelectorAll('[data-aba]').forEach(b => {
      b.classList.toggle('ativa', b.dataset.aba === atual);
      if (b.dataset.aba === atual) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      b.querySelector('.pill-badge')?.remove();
    });
    let novas = 0;
    for (const [canal, u] of S.unread) if (canal !== S.activeChannelId) novas += Number(u?.count ?? u) || 0;
    const pedidos = (S.me?.incoming || []).length;
    const selo = (aba, n) => { if (n) abas.querySelector(`[data-aba="${aba}"]`).insertAdjacentHTML('beforeend', `<span class="pill-badge">${n > 99 ? '99+' : n}</span>`); };
    selo('conversas', novas);
    selo('amigos', pedidos);
  }
  function irPara(tela) {
    clearTimeout(saindo);
    html.dataset.tela = tela;
    if (tela !== 'conversa') document.activeElement?.blur?.();
    marcarAba();
  }
  // Sair da conversa de verdade: senão mensagens novas dela seriam dadas como lidas.
  function voltar() {
    irPara('lista');
    saindo = setTimeout(() => {
      S.activeChannelId = null;
      S.panel = null;
      leaveChannelRoom();
      renderAll();
    }, TROCA);
  }
  html.dataset.tela = 'lista';

  const abrirCanal = openChannel, inicio = goHome, desenhar = renderAll, trilho = renderRail;
  openChannel = function (...a) { irPara('conversa'); return abrirCanal(...a); };
  goHome = function (...a) { irPara('lista'); return inicio(...a); };
  // Tocar num servidor mostra os canais dele; nenhum canal é aberto (nem dado como lido) sozinho.
  openServer = function (id) {
    if (!S.servers.some(s => s.id === id)) return goHome();
    irPara('lista');
    S.view = 'server';
    S.activeServerId = id;
    S.activeChannelId = null;
    S.panel = null;
    saveLastView();
    leaveChannelRoom();
    renderAll();
  };
  const pagina = (abrir) => function (...a) { irPara('pagina'); return abrir(...a); };
  openShop = pagina(openShop);
  openGR = pagina(openGR);
  openAdmin = pagina(openAdmin);
  renderAll = function (...a) {
    if (html.dataset.tela === 'conversa' && !S.activeChannelId) irPara('lista');
    return desenhar(...a);
  };
  renderRail = function (...a) { const r = trilho(...a); marcarAba(); return r; };
  ACTIONS['mobile-menu'] = voltar;
  // o painel de membros, busca e fixadas ocupa a tela toda: precisa de um botão para sair
  const painel = renderSidePanel;
  renderSidePanel = function (...a) {
    const r = painel(...a), el = $('#side-panel');
    if (!el.classList.contains('hidden') && !el.querySelector('.painel-volta')) {
      el.insertAdjacentHTML('afterbegin', '<button type="button" class="painel-volta">Voltar</button>');
      el.firstElementChild.onclick = () => togglePanel(S.panel);
    }
    return r;
  };

  function menuEu() {
    openMenu(0, 0, [
      { html: `<div class="folha-eu">${avatarHtml(S.me.id, 52, { status: true })}<div><b>${esc(S.me.displayName)}</b><small>#${esc(S.me.id)} · ${esc(STATUS_LABEL[S.me.status] || '')}</small></div></div>` },
      { label: 'Mudar status', icon: 'circle', fn: () => statusMenu({}) },
      { label: 'Editar perfil', icon: 'pencil', fn: () => openSettings('profile') },
      { label: 'Copiar meu ID', icon: 'copy', fn: () => copyText(`#${S.me.id}`, 'ID copiado.') },
      { label: 'Falar com a equipe', icon: 'hand', fn: () => openSupport() },
      S.me.isPlatformAdmin && { label: 'Painel ADM', icon: 'diamond', fn: () => openAdmin() },
      { label: 'Configurações', icon: 'settings', fn: () => openSettings() }
    ]);
  }
  abas.addEventListener('click', (e) => {
    const aba = e.target.closest('[data-aba]')?.dataset.aba;
    if (!aba || !S.ready) return;
    if (aba === 'conversas') { if (html.dataset.tela === 'lista') goHome(); else voltar(); }
    if (aba === 'amigos') { goHome(); irPara('pagina'); }
    if (aba === 'loja') openShop();
    if (aba === 'planos') openGR();
    if (aba === 'eu') menuEu();
  });

  // ---------- menus e cartões sobem de baixo, com fundo escuro que fecha ao tocar ----------
  let fundo = null;
  const tirarFundo = () => { fundo?.remove(); fundo = null; };
  const porFundo = () => {
    tirarFundo();
    fundo = document.createElement('div');
    fundo.className = 'fundo-folha';
    fundo.onclick = () => { closeMenu(); closePop(); };
    document.body.appendChild(fundo);
  };
  const abrirMenu = openMenu, fecharMenu = closeMenu, abrirCartao = openPopover, fecharCartao = closePop;
  closeMenu = function () { fecharMenu(); if (!popEl) tirarFundo(); };
  closePop = function () { fecharCartao(); if (!openMenuEl) tirarFundo(); };
  openMenu = function (...a) { closePop(); document.activeElement?.blur?.(); const el = abrirMenu(...a); porFundo(); return el; };
  openPopover = function (...a) { closeMenu(); document.activeElement?.blur?.(); const el = abrirCartao(...a); porFundo(); return el; };

  const menuDaMensagem = messageMenu;
  messageMenu = function (id, x, y) {
    menuDaMensagem(id, x, y);
    const msg = msgById(id);
    if (!openMenuEl || !msg) return;
    const linha = document.createElement('div');
    linha.className = 'reacoes-rapidas';
    linha.innerHTML = safeJson('dgr_recent_emojis', ['👍', '😂', '❤️', '🔥', '👀', '🎉']).slice(0, 6)
      .map(em => `<button type="button" aria-label="Reagir com ${esc(em)}">${esc(em)}</button>`).join('');
    linha.onclick = (e) => { const b = e.target.closest('button'); if (b) { closeMenu(); reactTo(msg, b.textContent); } };
    openMenuEl.prepend(linha);
  };

  // ---------- gestos ----------
  // O iPhone não envia "botão direito": segurar o dedo faz esse papel no app inteiro.
  // Arrastar da beirada esquerda volta; arrastar a mensagem para a esquerda responde;
  // arrastar o topo de uma janela para baixo fecha.
  let g = null;
  const soltar = () => {
    if (!g) return;
    clearTimeout(g.espera);
    if (g.alvo) { g.alvo.style.transform = ''; g.alvo.classList.remove('arrastando', 'vai-responder'); }
    g = null;
  };
  document.addEventListener('touchstart', (e) => {
    soltar();
    if (e.touches.length !== 1) return;
    const t = e.touches[0], el = e.target;
    g = { x: t.clientX, y: t.clientY, el, dx: 0, dy: 0 };
    if (el.closest('input, textarea, select, [contenteditable]')) return;
    const janela = el.closest('.modal-head') && modalStack[modalStack.length - 1];
    if (janela) { if (janela.dismissable && !el.closest('button')) { g.modo = 'fechar'; g.alvo = janela.el; } return; }
    if (el.closest('.menu, .popover, .modal, .abas, .painel-volta')) return;
    if (html.dataset.tela === 'conversa' && t.clientX < 26) { g.modo = 'voltar'; g.alvo = S.panel ? $('#side-panel') : $('.main'); return; }
    const linha = el.closest('.msg[data-mid]');
    if (linha && !linha.matches('.system, .blocked, .editing') && !el.closest('audio, video, pre')) { g.modo = 'responder'; g.alvo = linha; }
    g.espera = setTimeout(() => {
      const tratado = !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: g.x, clientY: g.y }));
      if (tratado) g.segurou = true;
    }, 420);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!g || g.segurou) return;
    const t = e.touches[0];
    g.dx = t.clientX - g.x;
    g.dy = t.clientY - g.y;
    if (Math.hypot(g.dx, g.dy) > 9) clearTimeout(g.espera);
    if (!g.modo) return;
    if (!g.preso) {
      if (Math.hypot(g.dx, g.dy) < 9) return;
      const deitado = Math.abs(g.dx) > Math.abs(g.dy) * 1.4;
      const certo = g.modo === 'voltar' ? deitado && g.dx > 0 : g.modo === 'responder' ? deitado && g.dx < 0 : !deitado && g.dy > 0;
      if (!certo) { g.modo = null; g.alvo = null; return; }
      g.preso = true;
      g.alvo.classList.add('arrastando');
    }
    e.preventDefault(); // o gesto já é nosso: a tela não rola junto
    if (g.modo === 'voltar') g.alvo.style.transform = `translateX(${Math.max(0, g.dx)}px)`;
    if (g.modo === 'fechar') g.alvo.style.transform = `translateY(${Math.max(0, g.dy)}px)`;
    if (g.modo === 'responder') {
      g.alvo.style.transform = `translateX(${Math.max(-76, Math.min(0, g.dx))}px)`;
      g.alvo.classList.toggle('vai-responder', g.dx < -56);
    }
  }, { passive: false });
  document.addEventListener('touchend', (e) => {
    if (!g) return;
    const { modo, preso, segurou, dx, dy, alvo } = g;
    if (segurou || preso) e.preventDefault(); // não vira um toque no que está embaixo do dedo
    soltar();
    if (!preso) return;
    if (modo === 'voltar' && dx > 90) { if (S.panel) togglePanel(S.panel); else voltar(); }
    if (modo === 'fechar' && dy > 90) modalStack.find(m => m.el === alvo)?.close();
    if (modo === 'responder' && dx < -56) { const msg = msgById(alvo.dataset.mid); if (msg) startReply(msg); }
  }, { passive: false });
  document.addEventListener('touchcancel', soltar);

  // ---------- teclado: a conversa encolhe junto e o campo de escrever fica sempre à vista ----------
  const vv = window.visualViewport;
  const campo = $('#composer-input');
  campo.enterKeyHint = 'send';
  $('.composer .send').addEventListener('mousedown', (e) => e.preventDefault()); // enviar não fecha o teclado
  const medir = () => {
    const caixa = $('#messages');
    const noFim = caixa.scrollHeight - caixa.scrollTop - caixa.clientHeight < 90;
    html.style.setProperty('--alt', `${Math.round(vv.height)}px`);
    html.style.setProperty('--topo', `${Math.round(Math.max(0, vv.offsetTop))}px`);
    html.classList.toggle('teclado', window.innerHeight - vv.height > 120);
    if (noFim) caixa.scrollTop = caixa.scrollHeight;
  };
  if (vv) { vv.addEventListener('resize', medir); vv.addEventListener('scroll', medir); medir(); }

  // ---------- relógio e bateria legíveis em qualquer tema ----------
  const barraDoRelogio = () => {
    const [r, gr, b] = (getComputedStyle($('.app')).backgroundColor.match(/[\d.]+/g) || [0, 0, 0]).map(Number);
    const claro = r * .299 + gr * .587 + b * .114 > 150;
    try { window.Capacitor?.nativePromise?.('SystemBars', 'setStyle', { style: claro ? 'LIGHT' : 'DARK' })?.catch?.(() => {}); } catch { }
  };
  new MutationObserver(barraDoRelogio).observe(html, { attributes: true, attributeFilter: ['data-theme'] });
  barraDoRelogio();

  // ---------- voltar ao app reconecta na hora ----------
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.socket && !S.socket.connected && !S.authTerminated) S.socket.connect();
  });
})();
