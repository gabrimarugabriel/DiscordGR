// Primeira coisa que roda na página: aplica a aparência salva (antes de desenhar a tela)
// e nunca deixa uma exceção virar "tela morta" sem diagnóstico.
// Não depende de nada e é compatível com CSP 'self'.
(function () {
  'use strict';

  // Telas próprias do iPhone (iphone.js e iphone.css). dgr_iphone=1 liga em outro aparelho, para testar.
  try {
    if (/iPhone|iPod|Android.+Mobile/.test(navigator.userAgent) || localStorage.getItem('dgr_iphone') === '1') document.documentElement.classList.add('iphone');
  } catch { }

  // Quem já tem sessão guardada vê "abrindo" em vez de a tela de entrada piscar antes do app.
  try {
    var casca = window.niteShell || window.electronAPI;
    if (localStorage.getItem('dgr_token') || sessionStorage.getItem('dgr_token') || (casca && casca.savedSession && casca.savedSession.token)) document.documentElement.classList.add('abrindo');
  } catch { }

  // ---------- aparência ----------
  var OPCOES = {
    theme: ['nite', 'midnight', 'aurora', 'sunset', 'forest', 'ocean', 'rose', 'light', 'cristal', 'galaxia', 'neon', 'grafite', 'cafe', 'cereja', 'gelo', 'papel', 'lavanda', 'menta', 'meu'],
    layout: ['classico', 'doca', 'lateral', 'espelho', 'foco', 'ilhas'],
    vidro: ['liquido', 'suave', 'cheio'],
    font: ['inter', 'grotesk', 'system', 'rounded', 'mono', 'readable'],
    density: ['cozy', 'compact'],
    corners: ['soft', 'round', 'square'],
    bubbles: ['bubble', 'flat'],
    effects: ['full', 'lite', 'off'],
    wallpaper: ['none', 'stars', 'aurora', 'grid', 'dots']
  };
  var CLAROS = ['light', 'gelo', 'papel', 'lavanda', 'menta'];
  var CORES_DO_MEU = ['fundo', 'destaque', 'segunda', 'aviso'];
  function meuTema() {
    var t = null;
    try { t = JSON.parse(ler('meu_tema') || 'null'); } catch { }
    var out = { nome: String((t && t.nome) || 'Meu tema').slice(0, 30), claro: false, fundo: '#101426', destaque: '#7cc4ff', segunda: '#ff9ed2', aviso: '#ff5a5a' };
    CORES_DO_MEU.forEach(function (c) { if (t && typeof t[c] === 'string' && /^#[0-9a-f]{6}$/i.test(t[c])) out[c] = t[c].toLowerCase(); });
    // quem manda em claro ou escuro é o fundo; um tom do meio vai até onde o texto dá para ler
    var rgb = [1, 3, 5].map(function (i) { return parseInt(out.fundo.slice(i, i + 2), 16); });
    var brilho = rgb[0] * .3 + rgb[1] * .59 + rgb[2] * .11;
    out.claro = brilho >= 130;
    if (!out.claro && brilho > 90) rgb = rgb.map(function (v) { return v * 90 / brilho; });
    if (out.claro && brilho < 170) rgb = rgb.map(function (v) { return v + (255 - v) * (170 - brilho) / (255 - brilho); });
    out.fundo = '#' + rgb.map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join('');
    return out;
  }
  var menosMovimento = null;
  try { menosMovimento = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch { }

  function ler(chave) { try { return localStorage.getItem('dgr_' + chave); } catch { return null; } }
  function valor(nome) {
    var v = ler(nome);
    if (OPCOES[nome].indexOf(v) >= 0) return v;
    // sem escolha própria, quem pede menos movimento no sistema começa sem animação contínua
    if (nome === 'effects' && menosMovimento && menosMovimento.matches) return 'lite';
    return OPCOES[nome][0];
  }
  var aparencia = {
    OPCOES: OPCOES,
    meuTema: meuTema,
    atual: function () {
      var a = {};
      for (var nome in OPCOES) a[nome] = valor(nome);
      var escala = Number(ler('font_scale'));
      a.fontScale = escala >= 0.85 && escala <= 1.25 ? escala : 1;
      var cor = ler('accent');
      a.accent = /^#[0-9a-f]{6}$/i.test(cor || '') ? cor.toLowerCase() : '';
      return a;
    },
    aplicar: function () {
      var html = document.documentElement, a = aparencia.atual();
      for (var nome in OPCOES) if (html.dataset[nome] !== a[nome]) html.dataset[nome] = a[nome];
      var meu = a.theme === 'meu' ? meuTema() : null;
      CORES_DO_MEU.forEach(function (c) { if (meu) html.style.setProperty('--m-' + c, meu[c]); else html.style.removeProperty('--m-' + c); });
      html.toggleAttribute('data-claro', meu ? meu.claro : CLAROS.indexOf(a.theme) >= 0);
      html.style.setProperty('--font-scale', String(a.fontScale));
      if (a.accent) { html.style.setProperty('--accent', a.accent); html.dataset.cor = ''; }
      else { html.style.removeProperty('--accent'); delete html.dataset.cor; }
      return a;
    },
    // valor vazio ou nulo volta para o padrão daquela opção
    mudar: function (nome, v) {
      var chave = nome === 'fontScale' ? 'font_scale' : nome;
      try {
        if (v === null || v === undefined || v === '') localStorage.removeItem('dgr_' + chave);
        else localStorage.setItem('dgr_' + chave, String(v));
      } catch { }
      return aparencia.aplicar();
    },
    restaurar: function () {
      for (var nome in OPCOES) aparencia.mudar(nome, null);
      aparencia.mudar('accent', null);
      return aparencia.mudar('fontScale', null);
    }
  };
  window.niteAparencia = aparencia;
  aparencia.aplicar();
  if (menosMovimento && menosMovimento.addEventListener) menosMovimento.addEventListener('change', aparencia.aplicar);

  // ---------- rede de segurança ----------
  var shown = false;

  function failCount(delta) {
    try {
      var n = Math.max(0, Number(sessionStorage.getItem('dgr_boot_fail') || 0) + (delta || 0));
      sessionStorage.setItem('dgr_boot_fail', String(n));
      return n;
    } catch { return 0; }
  }

  function show(title, detail) {
    var msg = String(detail || '').split('\n').slice(0, 4).join(' · ').slice(0, 600);
    console.error('[NiteGR] ' + title + (msg ? ' — ' + msg : ''));
    if (shown) return;
    try { if (S.socket && S.socket.connected) S.socket.emit('app:erro', { texto: title + ': ' + msg }); } catch (e) {}
    shown = true;
    var n = failCount(1);
    var el = document.createElement('div');
    el.id = 'dgr-error';
    el.setAttribute('role', 'alert');
    el.innerHTML = '<div class="dgr-error-card">' +
      '<div class="dgr-error-mark">!</div>' +
      '<h2>' + (n > 2 ? 'O app não conseguiu iniciar' : 'Algo deu errado') + '</h2>' +
      '<p>Nada foi apagado. Sua conta e suas mensagens continuam no servidor.</p>' +
      '<pre></pre>' +
      '<div class="dgr-error-actions"><button type="button" data-reload>Recarregar</button>' +
      '<button type="button" data-dismiss class="ghost">Ver a tela mesmo assim</button></div>' +
      '</div>';
    el.querySelector('pre').textContent = title + (msg ? '\n' + msg : '');
    el.querySelector('[data-reload]').addEventListener('click', function () { location.reload(); });
    el.querySelector('[data-dismiss]').addEventListener('click', function () { shown = false; el.remove(); });
    (document.body || document.documentElement).appendChild(el);
  }

  window.dgrFatal = show;

  window.addEventListener('error', function (e) {
    // aviso inofensivo do navegador, não é defeito do app
    if (/ResizeObserver loop/.test(e.message || '')) return;
    show('Erro ao executar o aplicativo', (e.message || 'Erro desconhecido') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : ''));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    // a pessoa cancelou, negou uma permissão ou trocou de tela no meio: não é motivo para cobrir o app
    if (r && (r.name === 'AbortError' || r.name === 'NotAllowedError')) { console.warn('[NiteGR]', r); e.preventDefault(); return; }
    show('Uma operação falhou sem aviso', r && r.message ? r.message : String(r || 'Promessa rejeitada'));
  });

  // Se o bundle do Socket.IO não veio do servidor, a tela de login fica "morta".
  window.addEventListener('load', function () {
    if (typeof io !== 'function') show('Não foi possível carregar a conexão', 'O arquivo do Socket.IO não foi encontrado. Verifique se o servidor está atualizado e recarregue.');
    if (typeof window.audioEngine === 'undefined') show('Não foi possível carregar o áudio', 'A parte de áudio do app não veio do servidor. Envie a pasta public completa e recarregue.');
  });

  // Boot bem-sucedido zera a contagem de falhas da sessão.
  window.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () { if (!shown) failCount(-99); }, 1500);
  });
})();
