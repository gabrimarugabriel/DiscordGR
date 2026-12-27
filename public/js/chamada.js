// Ligação privada entre dois amigos: tocar, atender, recusar, desligar e a tela da chamada.
// O som em si é o mesmo das salas (voice.js); aqui fica só o que acontece em volta dele.
const chamada = {
  atual: null,   // {id, uid, canal, fase: 'chamando' | 'tocando' | 'entrando' | 'ativa', aberta}
  toque: null,   // repetição do toque
  limite: null,  // segurança caso o aviso do servidor não chegue
  espera: null,  // ligação que chegou enquanto eu ainda abria o microfone para ligar: {l, ate}
  focoAntes: null // onde o teclado estava antes de a tela da ligação cobrir tudo
};

function pararToque() {
  clearInterval(chamada.toque);
  clearTimeout(chamada.limite);
  chamada.toque = chamada.limite = null;
  navigator.vibrate?.(0);
}
// o que fica atrás da ligação não recebe teclado nem leitor de tela
const prenderFundo = (sim) => { for (const id of ['#app', '#layer']) $(id).inert = sim; };
// trocar = só vai redesenhar: o fundo segue preso e o foco não volta ainda
function fecharTelaDaChamada(trocar = false) {
  const el = $('#chamada');
  if (!el) return;
  el.remove();
  if (trocar) return;
  prenderFundo(false);
  const antes = chamada.focoAntes;
  chamada.focoAntes = null;
  // no celular devolver o foco abriria o teclado
  if (!aparelhoDeToque() && antes?.isConnected && antes !== document.body) antes.focus({ preventScroll: true });
}

// Some com tudo da ligação neste aparelho. O microfone só fecha se não estiver em uso numa sala.
function fimDaChamada() {
  pararToque();
  chamada.atual = null;
  fecharTelaDaChamada();
  if (!voice.channelId && !voice.joining && !voice.voltando) stopLocalMic();
  // alguém ligou enquanto eu começava a minha: agora toca
  const e = chamada.espera;
  chamada.espera = null;
  if (e && e.ate > Date.now()) chegouLigacao({ ...e.l, restam: e.ate - Date.now() });
}

async function ligarPara(uid) {
  uid = String(uid);
  if (chamada.atual) {
    if (chamada.atual.uid !== uid) return toast('Você já está em uma ligação.', 'error');
    return abrirChamada();
  }
  audioEngine.ensureContext(); // precisa ser no toque do botão, senão o iPhone não libera o som
  const c = chamada.atual = { id: null, uid, canal: dmChannelId(uid), fase: 'chamando', aberta: true };
  desenharChamada();
  // pede o microfone já: descobrir que está bloqueado depois que a pessoa atendeu seria tarde
  await abrirMicrofone();
  if (chamada.atual !== c) { if (!chamada.atual) fimDaChamada(); return; }
  const res = await rpc('call:start', { id: uid });
  if (chamada.atual !== c) { if (res.ligacao) rpc('call:hangup', { id: res.ligacao.id }, { silent: true }); return; }
  if (!res.ok) return fimDaChamada();
  if (res.motivo) {
    fimDaChamada();
    return toast(res.motivo === 'ocupado' ? 'Essa pessoa está em outra ligação. Deixamos um aviso na conversa.' : 'Essa pessoa pediu para não ser perturbada. Deixamos um aviso na conversa.', 'error');
  }
  c.id = res.ligacao.id;
  chamada.espera = null;
  if (res.atendida) return entrarNaLigacao(c); // a pessoa estava me ligando na mesma hora
  audioEngine.playTone('chamando');
  chamada.toque = setInterval(() => audioEngine.playTone('chamando'), 4000);
  chamada.limite = setTimeout(() => { if (chamada.atual === c) desligarChamada(); }, res.ligacao.restam + 4000);
}

function chegouLigacao(l, tentativa = 0) {
  if (!S.ready) { if (tentativa < 12) setTimeout(() => chegouLigacao(l, tentativa + 1), 400); return; }
  if (chamada.atual) {
    if (!chamada.atual.id) chamada.espera = { l, ate: Date.now() + l.restam };
    return;
  }
  const c = chamada.atual = { id: l.id, uid: l.de, canal: l.canal, fase: 'tocando', aberta: true };
  desenharChamada();
  const toca = () => { audioEngine.playTone('ligacao'); navigator.vibrate?.([350, 150, 350]); };
  toca();
  chamada.toque = setInterval(toca, 2600);
  chamada.limite = setTimeout(() => { if (chamada.atual === c && c.fase === 'tocando') fimDaChamada(); }, l.restam + 4000);
  desktopNotify(prof(l.de).displayName, 'está te ligando…');
}

async function atenderChamada() {
  const c = chamada.atual;
  if (c?.fase !== 'tocando') return;
  pararToque();
  c.fase = 'entrando';
  audioEngine.ensureContext();
  desenharChamada();
  await abrirMicrofone();
  if (chamada.atual !== c) { if (!chamada.atual) fimDaChamada(); return; } // acabou enquanto o microfone abria: fecha de novo
  const res = await rpc('call:accept', { id: c.id });
  if (chamada.atual !== c) return;
  if (!res.ok) return fimDaChamada();
  entrarNaLigacao(c);
}

async function entrarNaLigacao(c) {
  pararToque();
  c.fase = 'entrando';
  desenharChamada();
  const entrou = await joinVoice(c.canal);
  if (chamada.atual !== c) return;
  if (!entrou) { rpc('call:hangup', { id: c.id }, { silent: true }); return fimDaChamada(); }
  c.fase = 'ativa';
  // no PC a ligação fica no painel ao lado e a conversa abre; no celular ela ocupa a tela
  c.aberta = narrowScreen();
  if (!c.aberta && !modalStack.length) openDM(c.uid);
  desenharChamada();
}

function desligarChamada() {
  const c = chamada.atual;
  if (!c) return;
  if (c.id) rpc('call:hangup', { id: c.id }, { silent: true });
  const naChamada = voice.channelId === c.canal || voice.voltando?.id === c.canal;
  fimDaChamada();
  if (naChamada) leaveVoice();
}

function acabouLigacao({ id, motivo }) {
  if (chamada.espera?.l.id === id) chamada.espera = null;
  const c = chamada.atual;
  if (!c || c.id !== id) return;
  const euLiguei = c.fase === 'chamando';
  fimDaChamada();
  if (voice.channelId === c.canal) leaveVoiceLocalOnly();
  const texto = {
    recusada: euLiguei ? 'A pessoa não pode atender agora.' : '',
    'sem-resposta': euLiguei ? 'Ninguém atendeu. Deixamos um aviso na conversa.' : 'Você perdeu uma ligação. O aviso está na conversa.',
    cancelada: euLiguei ? '' : 'Você perdeu uma ligação. O aviso está na conversa.',
    'outro-aparelho': 'Você atendeu em outro aparelho.',
    caiu: 'A ligação caiu.',
    fim: 'Ligação encerrada.'
  }[motivo];
  if (texto) toast(texto);
}

function bindChamadaEvents(sock) {
  sock.on('call:incoming', (l) => chegouLigacao(l));
  sock.on('call:accepted', ({ id }) => { const c = chamada.atual; if (c?.id === id && c.fase === 'chamando') entrarNaLigacao(c); });
  sock.on('call:end', acabouLigacao);
  sock.on('disconnect', () => {
    chamada.espera = null;
    // tocando: se ainda estiver valendo, o servidor manda de novo quando a conexão voltar
    const c = chamada.atual;
    if (!c || c.fase === 'ativa') return;
    fimDaChamada();
    if (c.fase !== 'tocando') toast('A conexão caiu e a ligação foi cancelada.', 'error');
  });
}

// ---------------- tela da ligação ----------------
function abrirChamada() { if (chamada.atual) { chamada.atual.aberta = true; desenharChamada(); } }
function minimizarChamada() { if (chamada.atual?.fase === 'ativa') { chamada.atual.aberta = false; fecharTelaDaChamada(); } }

function desenharChamada() {
  const c = chamada.atual, antiga = $('#chamada');
  const botaoFocado = antiga?.contains(document.activeElement) ? document.activeElement.dataset.ch : null;
  if (!antiga && c?.aberta) chamada.focoAntes = document.activeElement;
  fecharTelaDaChamada(!!c?.aberta);
  if (!c || !c.aberta) return;
  const nome = prof(c.uid).displayName;
  const ativa = c.fase === 'ativa';
  const el = document.createElement('div');
  el.id = 'chamada';
  el.className = `ligacao chamada ${c.fase === 'tocando' ? 'tocando' : ''} ${ativa ? 'ativa' : ''}`;
  el.setAttribute('role', ativa ? 'dialog' : 'alertdialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Ligação');
  el.setAttribute('aria-labelledby', 'chamada ch-nome');
  el.tabIndex = -1;
  el.style.outline = 'none';
  const botao = (acao, ic, titulo, cls = '') => `<div class="ch-botao"><button class="round-btn ${cls}" data-ch="${acao}" aria-label="${titulo}">${icon(ic, 24)}</button><small>${titulo}</small></div>`;
  let botoes = '';
  if (c.fase === 'tocando') botoes = botao('recusar', 'phone-off', 'Recusar', 'lig-nao') + botao('atender', 'phone', 'Atender', 'lig-sim');
  else if (!ativa) botoes = botao('desligar', 'phone-off', 'Cancelar', 'lig-nao');
  else botoes = botao('mudo', 'mic', 'Microfone') + botao('ouvir', 'headphones', 'Som') + botao('camera', 'video', 'Câmera')
    + (podeTransmitir() ? botao('tela', 'monitor-up', 'Tela') : '') + botao('desligar', 'phone-off', 'Desligar', 'lig-nao');
  const vol = Math.round(audioEngine.peerVolume(c.uid) * 100);
  el.innerHTML = `<div class="lig-card">
    ${ativa ? `<button class="ghost-icon ch-minimizar" data-ch="minimizar" title="Minimizar">${icon('chevron-down', 22)}</button>` : ''}
    <div class="lig-foto" data-voice-user="${esc(c.uid)}">${avatarHtml(c.uid, 112)}</div>
    <h2 id="ch-nome" data-nt>${esc(nome)}</h2>
    <p class="lig-estado">${c.fase === 'tocando' ? 'está te ligando…' : c.fase === 'chamando' ? 'Chamando…' : 'Conectando…'}</p>
    ${c.fase === 'chamando' && prof(c.uid).status === 'offline' ? '<p class="muted small ch-dica">Essa pessoa aparece offline. Se ela abrir o app agora, vai tocar.</p>' : ''}
    <div class="ch-avisos"></div>
    ${ativa ? `<label class="ch-volume">${icon('volume-2', 18)}<input type="range" min="0" max="200" value="${vol}" aria-label="Volume da pessoa" /><span>${vol}%</span></label>` : ''}
    <div class="lig-acoes">${botoes}</div></div>`;
  document.body.appendChild(el);
  prenderFundo(true);
  // o foco vai para a tela, nunca direto para Atender ou Recusar: quem estava digitando não age sem querer
  ((botaoFocado && el.querySelector(`[data-ch="${botaoFocado}"]`)) || el).focus({ preventScroll: true });
  const acoes = {
    recusar: desligarChamada, desligar: desligarChamada, atender: atenderChamada, minimizar: minimizarChamada,
    mudo: toggleMute, ouvir: toggleDeafen, camera: alternarCamera, tela: () => { const r = el.querySelector('[data-ch="tela"]').getBoundingClientRect(); if (!transmitindo()) minimizarChamada(); alternarTela(r); }
  };
  el.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => acoes[b.dataset.ch]());
  const range = el.querySelector('.ch-volume input');
  if (range) range.oninput = () => { range.nextElementSibling.textContent = range.value + '%'; audioEngine.setPeerVolume(c.uid, range.value / 100); };
  atualizarChamada();
  camerasNaLigacao();
}

// muda só o que mudou, para não atrapalhar quem está com o dedo no volume
function atualizarChamada() {
  const el = $('#chamada');
  if (!el || chamada.atual?.fase !== 'ativa') return;
  const sit = situacaoDaVoz();
  const estado = $('.lig-estado', el);
  if (sit.tipo === 'boa') { if (!estado.querySelector('[data-tempo]')) estado.innerHTML = `<i data-tempo>${tempoDeChamada()}</i>`; }
  else if (estado.textContent !== sit.titulo) estado.textContent = sit.titulo;
  const avisos = avisosDaVoz(sit) + (temTransmissao() ? `<button class="btn primary wide" data-assistir>${icon('monitor', 16)} Assistir transmissão</button>` : '');
  const caixa = $('.ch-avisos', el);
  if (caixa.dataset.html !== avisos) {
    caixa.dataset.html = avisos;
    caixa.innerHTML = avisos;
    ligarAvisos(caixa);
    const ver = caixa.querySelector('[data-assistir]');
    if (ver) ver.onclick = () => assistirTransmissao();
  }
  const marcar = (acao, ligado, ic, titulo) => {
    const b = el.querySelector(`[data-ch="${acao}"]`);
    if (!b || b.dataset.ic === ic) return;
    b.dataset.ic = ic;
    b.innerHTML = icon(ic, 24);
    b.classList.toggle('desligado', ligado);
    b.setAttribute('aria-label', titulo);
  };
  marcar('mudo', semVoz(), semVoz() ? 'mic-off' : 'mic', semVoz() ? 'Ativar microfone' : 'Silenciar microfone');
  marcar('ouvir', voice.deafened, voice.deafened ? 'headphone-off' : 'headphones', voice.deafened ? 'Voltar a ouvir' : 'Desativar áudio');
  marcar('camera', !!camera.minha, camera.minha ? 'video-off' : 'video', camera.minha ? 'Desligar câmera' : 'Ligar câmera');
  marcar('tela', transmitindo(), transmitindo() ? 'monitor-off' : 'monitor-up', transmitindo() ? 'Parar transmissão' : 'Transmitir tela');
}

// Esc com a ligação na tela só minimiza (se já atendida); nunca recusa nem fecha o que está atrás
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.cancelBubble || !$('#chamada') || $('#tela-cheia') || openMenuEl || popEl) return;
  e.stopPropagation();
  minimizarChamada();
}, true);
