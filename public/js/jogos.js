// Ligue Quatro na conversa. A partida vem dentro da mensagem (msg.jogo) e o servidor confere cada jogada.
const JOGO_PARADO = 86400000;
const jogoParado = (j) => !j.fim && Date.now() - j.em >= JOGO_PARADO;
const fichaHtml = (lado) => `<i class="ficha f-${lado}"></i>`;

function jogoHtml(msg) {
  const j = msg.jogo, eu = S.me.id, meu = j.a === eu ? 'a' : j.b === eu ? 'b' : null;
  const parado = jogoParado(j), jogando = !!j.b && !j.fim && !parado, minhaVez = jogando && j.vez === meu;
  const nome = (uid) => prof(uid).displayName;
  const botao = (act, texto, tipo = '') => `<button class="btn sm ${tipo}" data-mact="jogo-${act}" data-foco="${act}">${texto}</button>`;
  let situacao = '', botoes = '';
  if (parado) situacao = 'Encerrada: ninguém jogou por um dia';
  else if (j.fim === 'cancelado') situacao = 'Desafio cancelado';
  else if (!j.b) {
    situacao = j.a === eu ? (j.para ? `Esperando ${nome(j.para)} topar` : 'Esperando alguém topar') : !j.para ? 'Quem topa jogar?' : j.para === eu ? `${nome(j.a)} desafiou você` : `Desafio para ${nome(j.para)}`;
    if (j.a === eu) botoes = botao('sair', 'Cancelar desafio');
    else if (!j.para || j.para === eu) botoes = botao('aceitar', 'Topar', 'primary') + (j.para ? botao('sair', 'Agora não') : '');
  } else if (j.fim === 'empate') situacao = 'Deu empate';
  else if (j.fim) situacao = j.fim === meu ? 'Você venceu!' : j.desistiu ? `${nome(j[j.fim])} venceu por desistência` : `${nome(j[j.fim])} venceu`;
  else {
    situacao = minhaVez ? 'Sua vez' : `Vez de ${nome(j[j.vez])}`;
    if (meu) botoes = botao('sair', 'Desistir');
  }
  if (j.fim && j.b && meu && !j.revanche) botoes = botao('revanche', 'Revanche', 'primary');

  const lado = (l) => `<div class="q-lado ${jogando && j.vez === l ? 'vez' : ''}">${fichaHtml(l)}<span data-nt>${esc(nome(j[l]))}</span></div>`;
  let tabuleiro = '';
  if (j.b) {
    const nova = Date.now() - j.em < 1500 ? j.ultima : null; // só a ficha que acabou de ser jogada cai
    const colunas = Array.from({ length: 7 }, (_, c) => {
      const casas = Array.from({ length: 6 }, (_, l) => l * 7 + c), cheias = casas.filter(i => j.casas[i] !== '.').length;
      const dentro = casas.map(i => `<span class="q-casa ${j.linha.includes(i) ? 'ganhou' : ''} ${i === j.ultima ? 'ultima' : ''}">${j.casas[i] === '.' ? '' : `<i class="ficha f-${j.casas[i]} ${i === nova ? 'cai' : ''}" style="--de:${Math.floor(i / 7) + 1}"></i>`}</span>`).join('');
      if (!meu || !jogando) return `<div class="q-coluna">${dentro}</div>`;
      return `<button class="q-coluna" data-mact="jogo-coluna" data-foco="c${c}" tabindex="${c === 3 ? 0 : -1}" aria-disabled="${!minhaVez || cheias === 6}" aria-label="Coluna ${c + 1}, ${cheias} de 6 casas ocupadas">${dentro}</button>`;
    }).join('');
    tabuleiro = `<div class="q-tabuleiro ${minhaVez ? 'minha-vez' : ''} ${jogando ? '' : 'fim'}" role="group" aria-label="Tabuleiro">${colunas}</div>`;
  }
  return `<div class="cartao jogo">
    <div class="jogo-topo">${icon('gamepad-2', 20)}<strong>Ligue Quatro</strong></div>
    ${j.b ? `<div class="q-lados">${lado('a')}${lado('b')}</div>` : ''}${tabuleiro}
    <div class="jogo-pe"><span class="${minhaVez || (j.fim && j.fim === meu) ? 'destaque' : ''}" role="status">${esc(situacao)}</span>${botoes ? `<div>${botoes}</div>` : ''}</div>
  </div>`;
}

let jogandoAgora = false; // dois toques seguidos não viram duas jogadas
async function acaoDoJogo(act, btn, msg) {
  const onde = { channelId: S.activeChannelId, messageId: msg.id };
  if (act === 'jogo-coluna') {
    if (jogandoAgora || btn.getAttribute('aria-disabled') === 'true') return;
    jogandoAgora = true;
    await rpc('jogo:jogar', { ...onde, coluna: Number(btn.dataset.foco.slice(1)) });
    jogandoAgora = false;
    return;
  }
  if (act === 'jogo-aceitar') return rpc('jogo:aceitar', onde);
  if (act === 'jogo-revanche') {
    btn.disabled = true;
    const res = await rpc('message:send', { channelId: onde.channelId, content: '', jogo: { tipo: 'quatro', revancheDe: msg.id } });
    if (!res.ok) btn.disabled = false;
    return;
  }
  if (act === 'jogo-sair') {
    if (msg.jogo.b && !(await confirmDialog('Desistir da partida', 'A outra pessoa vence esta partida.', { ok: 'Desistir', danger: true }))) return;
    rpc('jogo:sair', onde);
  }
}
// setas andam entre as colunas; Enter ou Espaço solta a ficha
document.addEventListener('keydown', (e) => {
  const passo = { ArrowLeft: -1, ArrowRight: 1 }[e.key], col = passo && e.target.closest?.('button.q-coluna');
  if (!col) return;
  e.preventDefault();
  (passo < 0 ? col.previousElementSibling : col.nextElementSibling)?.focus();
});

function desafiarDialog() {
  if (composerLockReason()) return toast(composerLockReason(), 'error');
  const info = channelContextInfo(), channelId = S.activeChannelId;
  if (!info) return;
  openModal({
    title: 'Jogar Ligue Quatro', size: 'sm',
    body: `<p>Cada um solta uma ficha por vez. Vence quem juntar quatro em linha: deitada, em pé ou na diagonal.</p>
      <p class="muted" style="margin-top:10px">${info.kind === 'dm' ? 'O desafio aparece nesta conversa.' : 'O desafio aparece na conversa, e joga quem topar primeiro.'}</p>`,
    actions: [{ label: 'Cancelar' }, { label: 'Desafiar', kind: 'primary', fn: async () => (await rpc('message:send', { channelId, content: '', jogo: { tipo: 'quatro' } })).ok }]
  });
}

// o outro jogou enquanto a pessoa estava em outra conversa ou em outra janela
async function onJogoVez({ channelId, messageId, contra, fim }) {
  const vendo = S.activeChannelId === channelId;
  if (!S.ready || (vendo && document.hasFocus()) || canalSilenciado(channelId, findChannel(channelId)?.srv.id)) return;
  await comPerfil(contra);
  const texto = fim ? `A partida contra ${prof(contra).displayName} acabou.` : `É a sua vez no Ligue Quatro contra ${prof(contra).displayName}.`;
  if (!vendo) toast(texto);
  if (S.me.status !== 'dnd') audioEngine.playTone('mention');
  desktopNotify('Ligue Quatro', texto, async () => {
    if (!channelContextInfo(channelId)) return;
    await openChannel(channelId);
    if (S.activeChannelId === channelId) scrollToMessage(messageId);
  });
}
