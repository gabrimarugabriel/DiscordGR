// Rede de segurança do cliente: nunca deixar uma exceção virar "tela morta" sem diagnóstico.
// Carregado ANTES de todos os scripts. Não depende de nada e é compatível com CSP 'self'.
(function () {
  'use strict';
  var shown = false;

  function failCount(delta) {
    try {
      var n = Number(sessionStorage.getItem('dgr_boot_fail') || 0) + (delta || 0);
      sessionStorage.setItem('dgr_boot_fail', String(n));
      return n;
    } catch { return 0; }
  }

  function show(title, detail) {
    var msg = String(detail || '').split('\n').slice(0, 4).join(' · ').slice(0, 600);
    console.error('[Zênite GR] ' + title + (msg ? ' — ' + msg : ''));
    if (shown) return;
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
    show('Erro ao executar o aplicativo', (e.message || 'Erro desconhecido') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : ''));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    show('Uma operação falhou sem aviso', r && r.message ? r.message : String(r || 'Promessa rejeitada'));
  });

  // Se o bundle do Socket.IO não veio do servidor, a tela de login fica "morta".
  window.addEventListener('load', function () {
    if (typeof io !== 'function') show('Não foi possível carregar a conexão', 'O arquivo do Socket.IO não foi encontrado. Verifique se o servidor está atualizado e recarregue.');
    if (typeof window.audioEngine === 'undefined') show('Não foi possível carregar o áudio', 'Falta o arquivo /js/audio-engine.js no servidor. Envie a pasta public completa e recarregue.');
  });

  // Boot bem-sucedido zera a contagem de falhas da sessão.
  window.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () { if (!shown) failCount(-99); }, 1500);
  });
})();
