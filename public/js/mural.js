// Mural de ideias: a lista com votos, a ideia nova e o que já saiu do mural.
const IDEIA_SITUACAO = { aberta: 'Aberta', fazendo: 'Estamos fazendo', pronta: 'Pronta', nao: 'Não vamos fazer' };
const MURAL_FILTROS = {
  votos: ['Mais pedidas', { ordem: 'votos' }, 'Nenhuma ideia ainda', 'Escreva a primeira. Todo mundo vai poder votar nela.'],
  novas: ['Novas', { ordem: 'novas' }, 'Nenhuma ideia ainda', 'Escreva a primeira. Todo mundo vai poder votar nela.'],
  fazendo: ['Fazendo', { situacao: 'fazendo' }, 'Nada em andamento', 'Quando a equipe começar uma ideia, ela aparece aqui.'],
  prontas: ['Prontas', { situacao: 'pronta' }, 'Nenhuma ideia pronta ainda', 'As ideias que entrarem no app ficam guardadas aqui.'],
  recusadas: ['Recusadas', { situacao: 'nao', ordem: 'novas' }, 'Nenhuma ideia recusada', 'Quando a equipe não puder fazer uma ideia, o motivo fica escrito aqui.']
};
const mural = { modal: null, aba: 'ideias', filtro: 'votos', ideias: [], total: 0, vez: 0, naTela: '' };

const muralBotao = () => `<button class="side-equipe side-mural" data-act="mural">${icon('sparkles', 19)}<span><b>Mural de ideias</b><small>${S.muralNovo ? 'Tem novidade pronta' : 'Peça e vote no que vem'}</small></span>${S.muralNovo ? '<i class="ponto-novo"></i>' : ''}</button>`;

function openMural({ aba = 'ideias', escrever = false } = {}) {
  mural.modal?.close();
  mural.aba = aba;
  mural.filtro = 'votos';
  mural.ideias = [];
  const m = mural.modal = openModal({
    title: 'Mural de ideias', size: 'md', cls: 'mural',
    body: `<div class="mural-abas" role="tablist">
        <button type="button" role="tab" class="tab" data-mural-aba="ideias">Ideias</button>
        <button type="button" role="tab" class="tab" data-mural-aba="novidades">O que há de novo<i class="ponto-novo"></i></button>
      </div><div id="mural-corpo"></div>`,
    onClose: () => { if (mural.modal === m) mural.modal = null; }
  });
  m.el.querySelectorAll('[data-mural-aba]').forEach(b => b.onclick = () => { mural.aba = b.dataset.muralAba; desenharMural(); });
  m.el.addEventListener('click', cliqueNoMural);
  desenharMural();
  if (escrever) abrirIdeiaNova();
}

function desenharMural() {
  const el = mural.modal?.el, corpo = el?.querySelector('#mural-corpo');
  if (!corpo) return;
  el.querySelectorAll('[data-mural-aba]').forEach(b => {
    const on = b.dataset.muralAba === mural.aba;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.querySelector('.ponto-novo')?.classList.toggle('hidden', !S.muralNovo || on);
  });
  corpo.innerHTML = mural.aba === 'novidades' ? '<p class="muted">As últimas ideias que viraram parte do app.</p><div id="mural-lista"></div>'
    : `<div id="mural-nova"><button type="button" class="btn primary wide" data-mural="nova">${icon('plus', 17)} Tenho uma ideia</button></div>
      <div class="chips mural-filtros">${Object.entries(MURAL_FILTROS).map(([k, [nome]]) => `<button type="button" class="chip ${mural.filtro === k ? 'active' : ''}" aria-pressed="${mural.filtro === k}" data-mural-filtro="${k}">${nome}</button>`).join('')}</div>
      <div id="mural-lista"></div>`;
  carregarMural();
}

async function carregarMural({ mais = false } = {}) {
  const vez = ++mural.vez, novidades = mural.aba === 'novidades', lista = () => mural.modal?.el.querySelector('#mural-lista');
  // recarregar a mesma lista (depois de responder ou apagar) não a tira da tela
  const qual = novidades ? 'novidades' : mural.filtro, jaTem = mural.naTela === qual && !!lista()?.querySelector('[data-ideia]');
  const demora = mais || jaTem ? 0 : setTimeout(() => { if (vez === mural.vez && lista()) lista().innerHTML = `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`; }, 150);
  const r = novidades ? await rpc('ideias:novidades', {}, { silent: true })
    : await rpc('ideias:list', { ...MURAL_FILTROS[mural.filtro][1], pular: mais ? mural.ideias.length : 0 }, { silent: true });
  // os nomes de quem escreveu, antes de desenhar
  if (r.ok) await Promise.all([...new Set(r.ideias.map(i => i.autor).filter(Boolean))].map(comPerfil));
  clearTimeout(demora);
  const box = lista();
  if (!box || vez !== mural.vez) return; // trocou de filtro enquanto a resposta vinha
  if (!r.ok) {
    const erro = r.error === 'timeout' ? 'O servidor demorou para responder. Tente de novo.' : r.error;
    if (mais || jaTem) toast(erro, 'error'); else box.innerHTML = `<p class="muted">${esc(erro)}</p>`;
    return;
  }
  mural.naTela = qual;
  if (novidades && S.muralNovo) { S.muralNovo = false; renderSidebar(); }
  const antes = new Set(mais ? mural.ideias.map(i => i.id) : []); // alguém votou no meio: a página seguinte pode repetir uma
  mural.ideias = mais ? [...mural.ideias, ...r.ideias.filter(i => !antes.has(i.id))] : r.ideias;
  mural.total = r.total || 0;
  if (!mural.ideias.length) {
    const [, , titulo, texto] = novidades ? MURAL_FILTROS.prontas : MURAL_FILTROS[mural.filtro];
    box.innerHTML = emptyState('sparkles', titulo, texto);
    return;
  }
  box.innerHTML = mural.ideias.map(ideiaHtml).join('') + (!novidades && r.ideias.length && mural.total > mural.ideias.length ? '<button type="button" class="btn wide" data-mural="mais">Mostrar mais ideias</button>' : '');
}

const votoHtml = (i) => {
  const fechada = ['pronta', 'nao'].includes(i.situacao);
  return `<button type="button" class="ideia-voto ${i.votei ? 'on' : ''}" data-mural="votar" aria-pressed="${i.votei}" ${fechada ? 'disabled' : ''} title="${fechada ? 'Votação encerrada' : i.votei ? 'Tirar meu voto' : 'Também quero'}">${icon(i.votei ? 'check' : 'chevron-up', 20)}<b>${fmtNum(i.votos)}</b><small>${i.votos === 1 ? 'voto' : 'votos'}</small></button>`;
};
function ideiaHtml(i) {
  const quando = i.situacao === 'pronta' && i.prontaEm ? i.prontaEm : i.createdAt;
  return `<article class="ideia" data-ideia="${esc(i.id)}">${votoHtml(i)}
    <div class="ideia-corpo">
      <h3 data-nt>${esc(i.titulo)}</h3>
      ${i.texto ? `<p data-nt>${esc(i.texto)}</p>` : ''}
      <div class="ideia-pe">${i.situacao === 'aberta' ? '' : `<span class="ped-situacao s-${i.situacao === 'pronta' ? 'feito' : i.situacao}">${IDEIA_SITUACAO[i.situacao]}</span>`}
        ${i.autor ? `<button type="button" class="link small" data-user="${esc(i.autor)}" data-nt>${esc(prof(i.autor).displayName)}</button>` : ''}<small>${esc(fmtStamp(quando))}</small>
        ${S.me.isPlatformAdmin ? '<button type="button" class="link small" data-mural="responder">Responder</button>' : ''}
        ${i.podeApagar ? '<button type="button" class="link small" data-mural="apagar">Apagar</button>' : ''}</div>
      ${i.resposta ? `<div class="ped-fala equipe"><small>Equipe NiteGR</small>${esc(i.resposta)}</div>` : ''}
    </div></article>`;
}
// Só a ideia mexida é redesenhada: a lista não pula de lugar debaixo do dedo.
function trocarIdeia(ideia, foco) {
  const i = mural.ideias.findIndex(x => x.id === ideia.id);
  if (i >= 0) mural.ideias[i] = ideia;
  mural.modal?.el.querySelectorAll(`[data-ideia="${CSS.escape(ideia.id)}"]`).forEach(el => {
    if (el.classList.contains('parecida')) el.outerHTML = parecidaHtml(ideia); else el.outerHTML = ideiaHtml(ideia);
  });
  if (foco) mural.modal?.el.querySelector(`${foco}[data-ideia="${CSS.escape(ideia.id)}"] [data-mural="votar"]`)?.focus();
}

async function cliqueNoMural(e) {
  if (e.target.closest('[data-user]')) return mural.modal?.close(); // o perfil abre por baixo da janela
  const filtro = e.target.closest('[data-mural-filtro]');
  if (filtro) {
    mural.filtro = filtro.dataset.muralFiltro;
    mural.modal.el.querySelectorAll('[data-mural-filtro]').forEach(b => { b.classList.toggle('active', b === filtro); b.setAttribute('aria-pressed', String(b === filtro)); });
    return carregarMural();
  }
  const b = e.target.closest('[data-mural]');
  if (!b) return;
  const acao = b.dataset.mural, linha = b.closest('[data-ideia]'), id = linha?.dataset.ideia;
  if (acao === 'nova') return abrirIdeiaNova();
  if (acao === 'mais') { b.disabled = true; await carregarMural({ mais: true }); b.disabled = false; return; }
  if (acao === 'votar') {
    b.disabled = true;
    const r = await rpc('ideias:votar', { id, votar: b.getAttribute('aria-pressed') !== 'true' });
    b.disabled = false;
    if (r.ok) trocarIdeia(r.ideia, linha.classList.contains('parecida') ? '.parecida' : '.ideia');
    return;
  }
  const ideia = mural.ideias.find(i => i.id === id);
  if (!ideia) return;
  if (acao === 'responder') return responderIdeia(ideia);
  if (acao === 'apagar' && await confirmDialog('Apagar ideia', 'Ela sai do mural e os votos somem junto.', { ok: 'Apagar', danger: true })) {
    if ((await rpc('ideias:apagar', { id })).ok) carregarMural();
  }
}

// ---------------- ideia nova ----------------
const parecidaHtml = (i) => `<div class="parecida" data-ideia="${esc(i.id)}">${votoHtml(i)}<span><b data-nt>${esc(i.titulo)}</b>${i.situacao === 'aberta' ? '' : `<small>${IDEIA_SITUACAO[i.situacao]}</small>`}</span></div>`;
function abrirIdeiaNova() {
  const box = mural.modal?.el.querySelector('#mural-nova');
  if (!box) return;
  if (faltaAceitarRegras({ id: 'srv-geral' })) {
    box.innerHTML = `<div class="note">${icon('scroll-text', 18)}<div><p>Antes de publicar, leia e aceite as regras. Votar já pode.</p><button type="button" class="btn sm primary" data-regras>Ler as regras</button></div></div>`;
    box.querySelector('[data-regras]').onclick = () => { mural.modal?.close(); lerRegras(); };
    return;
  }
  box.innerHTML = `<form class="ideia-nova">
      <label class="field"><span>Sua ideia em uma frase</span><input id="ideia-titulo" maxlength="80" autocomplete="off" placeholder="Ex.: Poder mudar o som das mensagens" /></label>
      <div id="ideia-parecidas" aria-live="polite"></div>
      <label class="field"><span>Conte mais, se quiser</span><textarea id="ideia-texto" rows="3" maxlength="600"></textarea></label>
      <div class="sup-envio"><small class="muted">Todo mundo vê a ideia e o seu nome. Assunto particular vai em Falar com a equipe.</small><button class="btn primary" type="submit">Publicar</button></div>
    </form>`;
  const campo = box.querySelector('#ideia-titulo'), achadas = box.querySelector('#ideia-parecidas');
  let espera = 0, vez = 0;
  campo.oninput = () => {
    clearTimeout(espera);
    espera = setTimeout(async () => {
      const minha = ++vez, titulo = campo.value.trim();
      const r = titulo.length < 4 ? { ideias: [] } : await rpc('ideias:parecidas', { titulo }, { silent: true });
      if (minha !== vez || !achadas.isConnected || !r.ideias) return;
      achadas.innerHTML = r.ideias.length ? `<p class="muted small">Já pediram algo parecido. Vote nela?</p>${r.ideias.map(parecidaHtml).join('')}` : '';
    }, 450);
  };
  box.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const botao = box.querySelector('[type=submit]');
    botao.disabled = true;
    const r = await rpc('ideias:criar', { titulo: campo.value, texto: box.querySelector('#ideia-texto').value });
    botao.disabled = false;
    if (!r.ok || !mural.modal) return;
    clearTimeout(espera);
    mural.filtro = 'novas'; // é onde ela aparece primeiro
    desenharMural();
  };
  campo.focus();
}

// ---------------- equipe ----------------
function responderIdeia(ideia) {
  let situacao = ideia.situacao;
  const m = openModal({
    title: 'Responder ideia', size: 'sm',
    body: `<p data-nt><b>${esc(ideia.titulo)}</b></p>
      <div class="chips">${Object.entries(IDEIA_SITUACAO).map(([k, nome]) => `<button type="button" class="chip ${k === situacao ? 'active' : ''}" data-sit-ideia="${k}">${nome}</button>`).join('')}</div>
      <label class="field"><span>Resposta que todo mundo vai ver</span><textarea id="ideia-resposta" rows="3" maxlength="400">${esc(ideia.resposta)}</textarea></label>
      <p class="muted small">Ao marcar como pronta, sai uma mensagem em novidades e quem votou é avisado.</p>`,
    actions: [{ label: 'Cancelar' }, {
      label: 'Salvar', kind: 'primary',
      fn: async (x) => {
        const r = await rpc('admin:ideia-situacao', { id: ideia.id, situacao, resposta: x.el.querySelector('#ideia-resposta').value });
        if (r.ok) carregarMural();
        return r.ok;
      }
    }]
  });
  m.el.querySelectorAll('[data-sit-ideia]').forEach(b => b.onclick = () => {
    situacao = b.dataset.sitIdeia;
    m.el.querySelectorAll('[data-sit-ideia]').forEach(x => x.classList.toggle('active', x === b));
  });
}

// Pedido particular que vira ideia: a equipe confere o texto antes, porque ele foi escrito só para ela.
function pedidoParaMural(ticket) {
  openModal({
    title: 'Pôr no mural', size: 'sm',
    body: `<p class="muted">Este pedido era particular. Confira o texto e tire nomes e dados pessoais. A ideia sai sem o nome de quem pediu.</p>
      <label class="field"><span>Título</span><input id="pm-titulo" maxlength="80" value="${esc(ticket.title)}" /></label>
      <label class="field"><span>Texto</span><textarea id="pm-texto" rows="6" maxlength="600">${esc(ticket.text.slice(0, 600))}</textarea></label>`,
    actions: [{ label: 'Cancelar' }, {
      label: 'Publicar no mural', kind: 'primary',
      fn: async (x) => (await rpc('admin:ideia-de-pedido', { ticketId: ticket.id, titulo: x.el.querySelector('#pm-titulo').value, texto: x.el.querySelector('#pm-texto').value })).ok
    }]
  });
}

function onMuralNovidade() {
  S.muralNovo = true;
  renderSidebar();
  if (mural.modal && mural.aba === 'novidades') carregarMural();
  else mural.modal?.el.querySelector('[data-mural-aba="novidades"] .ponto-novo')?.classList.remove('hidden');
}
