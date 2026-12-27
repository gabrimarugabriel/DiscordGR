// Economia de memória no NiteGR.exe: minimizado por um minuto e sem nada em andamento, o programa fecha esta
// página inteira e deixa só a janela vazia avisando o que chega. Aqui a página diz se pode ser fechada,
// guarda onde a pessoa estava e volta para lá quando a janela acorda. No navegador nada disto existe.
const temEconomia = () => typeof window.niteShell?.podeDormir === 'function';
const economiaLigada = () => safeGet('dgr_economia') !== '0';
// sem "continuar conectado" a sessão some junto com a página: fechar seria sair da conta
const sessaoLembrada = () => { try { return !!S.token && !sessionStorage.getItem('dgr_token'); } catch { return false; } };

// Conta ao programa se ele pode tentar dormir e como avisar enquanto dorme. Os textos vão no idioma da pessoa.
function combinarSono() {
  if (!temEconomia()) return;
  const pode = economiaLigada() && S.ready && !S.authTerminated && sessaoLembrada();
  window.niteShell.podeDormir(pode && {
    avisos: notifyOn() && 'Notification' in window && Notification.permission === 'granted',
    som: !!audioEngine.ringOn,
    uma: traduzir('Você tem uma mensagem nova.'),
    varias: traduzir('Você tem {0} mensagens novas.')
  });
}

// O motivo para continuar aberta, ou '' quando dá para fechar sem a pessoa perder nada.
function motivoParaFicar() {
  const tem = (f) => { try { return !!f(); } catch { return false; } }; // uma parte do app que não carregou não prende o resto
  if (!economiaLigada() || !S.ready || S.authTerminated || !sessaoLembrada()) return 'desligada';
  if (!S.socket?.connected || S.pendingRpc) return 'conexão';
  if (tem(() => voice.channelId || voice.joining || voice.voltando || voice.entrando || voice.localStream || voice.screenStream || voice.telaIphone || chamada.atual)) return 'chamada';
  if (tem(() => camera.minha || camera.ligando || telasAssistidas.size || micTest)) return 'câmera, tela ou microfone';
  if (tem(() => window.niteMusica?.tocando) || $$('audio, video').some(m => !m.paused && !m.ended && !m.muted)) return 'som tocando';
  if (tem(() => chat.uploads.length || chat.recorder || chat.sending.size || myOutbox().length)) return 'envio';
  if (tem(() => atualizacao.feito !== null)) return 'atualização';
  // este computador está respondendo pelo Assistente
  if (tem(() => iaDoPcLigada() && iaDoPc.modelo)) return 'IA deste computador';
  // o texto da conversa fica guardado como rascunho; o de qualquer outro campo se perderia
  const escrevendo = $$('textarea, input:not([type]), input[type=text], input[type=password], input[type=search], input[type=number], input[type=url]')
    .some(c => c.id !== 'composer-input' && c.getClientRects().length && c.value !== c.defaultValue);
  if (escrevendo || $$('[contenteditable=true]').some(c => c.getClientRects().length && c.textContent.trim())) return 'texto';
  return '';
}

// O programa chama antes de fechar a página, com a janela já minimizada (a página não percebe: para ela a
// janela continua visível). Só responde se estiver tudo guardado.
window.niteVaiDormir = (vez) => {
  if (!temEconomia() || motivoParaFicar()) return;
  if (S.activeChannelId) saveDraft(S.activeChannelId, $('#composer-input').value);
  saveLastView();
  safeJsonSet('dgr_sono', { uid: S.me.id, view: S.view, servidor: S.activeServerId, canal: S.activeChannelId, aba: S.homeTab, resposta: chat.replyTo?.id || null });
  window.niteShell.dormir(vez);
};

// Janela acordou: volta para a mesma conversa assim que a conta entrar.
function voltarDoSono() {
  const antes = safeJson('dgr_sono', null);
  safeRemove('dgr_sono');
  if (!window.niteShell?.acordou || antes?.uid !== S.me.id) return;
  if (chamada.atual || modalStack.length) return; // uma ligação ou um aviso já tomou a tela
  if (antes.view === 'shop') return openShop();
  if (antes.view === 'gr') return openGR();
  if (antes.view === 'admin') return openAdmin();
  if (!antes.canal) return antes.view === 'home' ? goHome(antes.aba) : undefined;
  if (antes.canal === S.activeChannelId) return;
  if (antes.canal.startsWith('dm:')) return openDM(dmOther(antes.canal));
  if (S.groups.some(g => g.id === antes.canal)) { S.view = 'home'; S.activeServerId = null; return openChannel(antes.canal); }
  const onde = findChannel(antes.canal);
  if (onde && onde.ch.type !== 'voice') { S.view = 'server'; S.activeServerId = onde.srv.id; S.panel = defaultServerPanel(); openChannel(antes.canal); }
}

// ---------- opção em Configurações: opcaoDeEconomia() devolve o HTML e ligarOpcaoDeEconomia(caixa) cuida do clique ----------
const opcaoDeEconomia = () => (!temEconomia() ? '' : `<label class="switch-row"><span><b>Economizar memória quando minimizado</b><small class="muted">Depois de um minuto minimizado, o NiteGR quase para de usar memória e continua avisando quando chega mensagem ou ligação. Não vale durante chamadas, músicas e envios.</small></span><input type="checkbox" class="switch" id="op-economia" ${economiaLigada() ? 'checked' : ''} /></label>`);
function ligarOpcaoDeEconomia(caixa = document) {
  const chave = $('#op-economia', caixa);
  if (chave) chave.onchange = () => { safeSet('dgr_economia', chave.checked ? '1' : '0'); combinarSono(); };
}

if (temEconomia()) {
  const esperarConta = setInterval(() => {
    if (!S.ready) return;
    clearInterval(esperarConta);
    voltarDoSono();
    combinarSono();
  }, 60);
  // minimizou: as escolhas de aviso, som e idioma podem ter mudado desde a última vez
  window.addEventListener('blur', combinarSono);
}
