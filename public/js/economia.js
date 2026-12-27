// Economia de memória no NiteGR.exe: minimizado por um minuto e sem nada em andamento, o programa fecha esta
// página inteira e deixa só a janela vazia avisando o que chega. Aqui a página diz se pode ser fechada,
// guarda onde a pessoa estava e volta para lá quando a janela acorda. No navegador só existe a volta ao mesmo
// lugar depois de uma atualização.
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

// Um campo com texto que se perderia se a página fechasse. O da conversa fica guardado como rascunho, e o
// número da conta e o endereço do servidor o próprio app preenche.
const textoAberto = () => $$('textarea, input:not([type]), input[type=text], input[type=password], input[type=search], input[type=number], input[type=url]')
  .some(c => !['composer-input', 'login-id', 'server-url'].includes(c.id) && c.getClientRects().length && c.value !== c.defaultValue)
  || $$('[contenteditable=true]').some(c => c.getClientRects().length && c.textContent.trim());

// O motivo para continuar aberta, ou '' quando dá para fechar sem a pessoa perder nada.
function motivoParaFicar() {
  const tem = (f) => { try { return !!f(); } catch { return false; } }; // uma parte do app que não carregou não prende o resto
  if (!economiaLigada() || !S.ready || S.authTerminated || !sessaoLembrada()) return 'desligada';
  if (!S.socket?.connected || S.pendingRpc) return 'conexão';
  if (tem(() => voice.channelId || voice.joining || voice.voltando || voice.entrando || voice.localStream || voice.screenStream || voice.telaIphone || chamada.atual)) return 'chamada';
  if (tem(() => camera.minha || camera.ligando || telasAssistidas.size || micTest)) return 'câmera, tela ou microfone';
  if (tem(() => window.niteMusica?.importando || $('.mus-andamento:not(.hidden)'))) return 'músicas entrando';
  if (tem(() => window.niteMusica?.tocando) || $$('audio, video').some(m => !m.paused && !m.ended && !m.muted)) return 'som tocando';
  if (tem(() => chat.uploads.length || chat.recorder || chat.sending.size || myOutbox().length)) return 'envio';
  if (tem(() => atualizacao.feito !== null)) return 'atualização';
  // este computador está respondendo pelo Assistente
  if (tem(() => iaDoPcLigada() && iaDoPc.modelo)) return 'IA deste computador';
  if (textoAberto()) return 'texto';
  // dormindo, o programa só avisa pela área de trabalho: quem escolheu ficar só com o som deixaria de ouvir
  if (audioEngine.ringOn && !notifyOn()) return 'só som';
  return '';
}

// Onde a pessoa estava, para a próxima abertura voltar ao mesmo ponto.
function guardarLugar(motivo) {
  if (S.activeChannelId) saveDraft(S.activeChannelId, $('#composer-input').value);
  saveLastView();
  safeJsonSet('dgr_sono', { uid: S.me.id, view: S.view, servidor: S.activeServerId, canal: S.activeChannelId, aba: S.homeTab, resposta: chat.replyTo?.id || null, motivo, quando: Date.now() });
}

// O programa chama antes de fechar a página, com a janela já minimizada (a página não percebe: para ela a
// janela continua visível). Só responde se estiver tudo guardado.
window.niteVaiDormir = (vez) => {
  if (!temEconomia() || motivoParaFicar()) return;
  guardarLugar('sono');
  window.niteShell.dormir(vez);
};

// A resposta que estava sendo escrita volta quando a mensagem dela chegar do servidor.
async function voltarResposta(canal, id) {
  for (let i = 0; id && i < 60; i++) {
    const m = S.activeChannelId === canal && S.channelCache.get(canal)?.list.find(x => x.id === id);
    if (m) { if (!chat.replyTo) { chat.replyTo = m; renderReplyBar(); } return; }
    await new Promise(r => setTimeout(r, 100));
  }
}

// Janela acordou ou o app se atualizou: volta para a mesma conversa assim que a conta entrar.
function voltarDoSono() {
  const antes = safeJson('dgr_sono', null);
  safeRemove('dgr_sono');
  const atualizou = antes?.motivo === 'atualizacao' && Date.now() - antes.quando < 120000;
  if ((!window.niteShell?.acordou && !atualizou) || antes?.uid !== S.me.id) return;
  if (S.veioPorLink || chamada.atual || modalStack.length) return; // um link, uma ligação ou um aviso já tomou a tela
  if (antes.view === 'shop') return openShop();
  if (antes.view === 'gr') return openGR();
  if (antes.view === 'admin') return openAdmin();
  if (!antes.canal) return antes.view === 'home' ? goHome(antes.aba) : undefined;
  voltarResposta(antes.canal, antes.resposta);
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

const esperarConta = setInterval(() => {
  if (!S.ready) return;
  clearInterval(esperarConta);
  voltarDoSono();
  combinarSono();
}, 60);
// minimizou: as escolhas de aviso, som e idioma podem ter mudado desde a última vez
if (temEconomia()) window.addEventListener('blur', combinarSono);
