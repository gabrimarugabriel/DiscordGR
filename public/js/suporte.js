// Servidor de suporte: páginas de boas-vindas e regras, pedidos particulares para a equipe
// e a aba "Ajuda" do painel ADM.
const PEDIDO_TIPOS = {
  duvida: ['Dúvida', 'message-circle', 'Não sei como fazer algo'],
  ajuda: ['Problema no app', 'bug', 'Algo travou ou deu erro'],
  reclamacao: ['Reclamação', 'flag', 'Algo me incomodou'],
  ideia: ['Ideia', 'sparkles', 'Quero ver isto no app']
};
const PEDIDO_SITUACAO = { novo: 'Recebido', analisando: 'Em análise', feito: 'Resolvido', recusado: 'Não vai ser feito' };
const REGRAS = [
  ['Trate todo mundo com respeito', 'Discordar pode. Xingar, humilhar, ameaçar ou discriminar, não.'],
  ['Nada de conteúdo sexual ou violento', 'Vale para texto, imagem, áudio, nome e foto de perfil.'],
  ['Sem spam', 'Não repita mensagens, não divulgue links sem contexto e não marque todo mundo à toa.'],
  ['Proteja seus dados', 'Nunca poste senha, código de recuperação ou comprovante de Pix. A equipe jamais pede sua senha.'],
  ['Use o canal certo', 'Dúvida em dúvidas, erro em ajuda com erros. Ideia nova vai no Mural de ideias.'],
  ['Assunto particular vai para a equipe', 'Conta, pagamento ou denúncia: use Falar com a equipe, que ninguém mais vê.']
];

const faltaAceitarRegras = (srv) => srv?.id === 'srv-geral' && !S.me.regras && !S.me.isPlatformAdmin;

function introSuporte(info) {
  if (info.kind !== 'server' || info.srv.id !== 'srv-geral') return '';
  if (info.ch.id === 'ch-bem-vindo') {
    const cartao = ([kind, texto]) => `<button class="sup-cartao" data-act="support-kind" data-kind="${kind}">${icon(PEDIDO_TIPOS[kind][1], 24)}<b>${PEDIDO_TIPOS[kind][0]}</b><small>${texto}</small></button>`;
    return `<div class="sup-pagina">
      <h2>Este é o suporte do NiteGR</h2>
      <p class="sup-lide">Aqui você tira dúvidas, avisa quando algo dá errado e ajuda a escolher o que vem no próximo update. Para conversar com amigos, crie o seu próprio servidor.</p>
      ${faltaAceitarRegras(info.srv) ? `<div class="sup-passo"><p>Comece pelas regras. São seis, e depois de aceitar você já pode escrever.</p><button class="btn primary" data-act="read-rules">Ler as regras</button></div>` : ''}
      <h3>Falar só com a equipe</h3>
      <div class="sup-cartoes">${Object.entries(PEDIDO_TIPOS).filter(([k]) => k !== 'ideia').map(([k, t]) => cartao([k, t[2]])).join('')}</div>
      <p class="muted">Esses botões mandam um pedido particular: só você e a equipe veem.</p>
      <h3>Falar com todo mundo</h3>
      <div class="sup-canais">
        <button class="sup-canal" data-act="mural">${icon('sparkles', 20)}<span><b>Mural de ideias</b><small>Veja o que já pediram e vote no que você também quer</small></span></button>
        ${info.srv.channels.filter(c => !c.isPrivate && c.type !== 'voice' && !['ch-bem-vindo', 'ch-regras', 'ch-ideias'].includes(c.id)).map(c => `<button class="sup-canal" data-channel="${esc(c.id)}">${icon(channelIcon(c), 20)}<span><b data-nt>${esc(c.name)}</b><small>${esc(c.topic || '')}</small></span></button>`).join('')}
      </div>
      <div class="row gap wrap"><button class="btn" data-act="new-server">Criar meu servidor</button></div></div>`;
  }
  if (info.ch.id === 'ch-regras') {
    return `<div class="sup-pagina">
      <h2>Regras do servidor</h2>
      <p class="sup-lide">São poucas. Quem não segue pode ser silenciado ou banido pela equipe.</p>
      ${regrasHtml()}
      ${faltaAceitarRegras(info.srv) ? '<button class="btn primary" data-act="accept-rules">Li e aceito as regras</button>'
        : `<p class="sup-aceito">${icon('check', 18)}<span>${S.me.regras ? 'Você já aceitou as regras.' : 'Você é da equipe, então não precisa aceitar.'}</span></p>`}</div>`;
  }
  return '';
}

// os mesmos canais de canalDaIA, no server.js
const canalDaIA = (info) => info.srv?.id === 'srv-geral' && (['ch-duvidas', 'ch-ajuda'].includes(info.ch.id) || (info.ch.id === 'ch-geral' && semAcento(info.ch.name).includes('duvida')));
const avisoDaIA = (info) => !info.group?.ia && !canalDaIA(info) ? '' : `<div class="ia-aviso">${icon('sparkles', 20)}<div><b>${info.group?.ia ? 'Pode falar de qualquer assunto' : 'Escreva sua dúvida e o Assistente responde'}</b><small>Ele é uma IA e pode errar. Sem o seu nome, a pergunta pode ir para um computador da equipe, para a Wikipédia ou para a Anthropic. Nunca poste senha ou comprovante.</small></div></div>`;

const regrasHtml = () => `<ol class="sup-regras">${REGRAS.map(([t, d]) => `<li><div><b>${t}</b><span>${d}</span></div></li>`).join('')}</ol>`;

// Sem o canal de regras (a equipe pode ter apagado) elas abrem numa janela: senão ninguém novo conseguiria aceitar.
function lerRegras() {
  if (findChannel('ch-regras')) { S.view = 'server'; S.activeServerId = 'srv-geral'; return openChannel('ch-regras'); }
  const m = openModal({ title: 'Regras do servidor', size: 'md', body: `${regrasHtml()}${faltaAceitarRegras({ id: 'srv-geral' }) ? '<button class="btn primary" data-aceitar>Li e aceito as regras</button>' : ''}` });
  const b = m.el.querySelector('[data-aceitar]');
  if (b) b.onclick = async () => { await aceitarRegras(b); if (S.me.regras) m.close(); };
}

async function aceitarRegras(el) {
  el.disabled = true;
  const r = await rpc('rules:accept');
  el.disabled = false;
  if (!r.ok) return;
  S.me.regras = Date.now();
  toast('Tudo certo. Agora você pode escrever nos canais.');
  const canais = S.servers.find(s => s.id === 'srv-geral')?.channels || [];
  const primeiro = canais.find(c => c.id === 'ch-duvidas') || canais.find(c => c.id === 'ch-geral') || canais.find(c => c.type === 'text' && !c.isPrivate);
  if (primeiro && S.activeServerId === 'srv-geral') openChannel(primeiro.id);
}

function aparelhoAtual() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  return /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Outro';
}

const situacaoHtml = (s) => `<span class="ped-situacao s-${esc(s)}">${esc(PEDIDO_SITUACAO[s] || s)}</span>`;
const conversaHtml = (t, equipe) => `<div class="ped-fala">${esc(t.text)}</div>${t.replies.map(r => `<div class="ped-fala ${r.by}"><small>${r.by === 'equipe' ? 'Equipe NiteGR' : equipe ? esc(t.name || prof(t.uid).displayName) : 'Você'} · ${esc(fmtStamp(r.at))}</small>${esc(r.text)}</div>`).join('')}`;

// rascunhos: o que falta mandar em cada pedido; novo: o pedido que ainda está sendo escrito. Só na memória.
const suporte = { modal: null, tickets: [], aberto: null, rascunhos: {}, novo: null };

// A lista é refeita quando chega novidade: o texto e o cursor continuam onde estavam.
function manterResposta(box, lugar, desenhar) {
  const id = lugar.aberto || '', antes = box.querySelector('.ped-resposta textarea');
  const cursor = antes && antes === document.activeElement && box.dataset.pedAberto === id ? [antes.selectionStart, antes.selectionEnd] : null;
  desenhar();
  box.dataset.pedAberto = id;
  const campo = box.querySelector('.ped-resposta textarea');
  if (!campo) return;
  campo.value = lugar.rascunhos[id] || '';
  campo.oninput = () => { lugar.rascunhos[id] = campo.value; };
  if (cursor) { campo.focus({ preventScroll: true }); campo.setSelectionRange(...cursor); }
}
// O aviso do servidor redesenha a lista antes de a resposta chegar: o campo já sai limpo e o texto volta se falhar.
async function mandarResposta(caixa, lugar, evento, extra = {}) {
  const id = lugar.aberto, campo = caixa()?.querySelector('.ped-resposta textarea');
  if (!campo) return { ok: false };
  const texto = campo.value;
  if (!texto.trim()) { toast('Escreva a resposta.', 'error'); return { ok: false }; }
  delete lugar.rascunhos[id];
  campo.value = '';
  const r = await rpc(evento, { id, text: texto, ...extra });
  if (!r.ok && !lugar.rascunhos[id]) {
    lugar.rascunhos[id] = texto;
    const atual = lugar.aberto === id && caixa()?.querySelector('.ped-resposta textarea');
    if (atual && !atual.value) atual.value = texto;
  }
  return r;
}

// Ideia vai direto para o mural, onde todo mundo vota; aqui fica o que é só entre a pessoa e a equipe.
async function openSupport({ kind = '', id = null } = {}) {
  suporte.modal?.close();
  suporte.aberto = id;
  const guardado = suporte.novo?.uid === S.me.id ? suporte.novo : null;
  kind ||= guardado?.kind || '';
  // quem veio pelo aviso de resposta quer ler a conversa: ela vem antes do pedido novo
  const lista = '<h3 class="sup-meus">Seus pedidos</h3><div id="sup-lista"></div>';
  const m = suporte.modal = openModal({
    title: 'Falar com a equipe', size: 'md', cls: 'suporte',
    body: `${id ? `${lista}<button type="button" class="btn" id="sup-abrir" style="margin-top:6px">${icon('plus', 16)} Novo pedido</button>` : ''}<div id="sup-novo" ${id ? 'class="hidden" style="margin-top:20px"' : ''}><div class="sup-tipos" role="radiogroup" aria-label="Tipo do pedido">${Object.entries(PEDIDO_TIPOS).map(([k, [nome, ic]]) =>
      `<button type="button" role="radio" aria-checked="${k === kind}" class="sup-tipo ${k === kind ? 'on' : ''}" data-tipo="${k}">${icon(ic, 18)}<span>${nome}</span></button>`).join('')}</div>
      <label class="field"><span>Título</span><input id="sup-titulo" maxlength="80" placeholder="Resuma em poucas palavras" /></label>
      <label class="field"><span>O que aconteceu ou o que você quer?</span><textarea id="sup-texto" rows="4" maxlength="1500"></textarea></label>
      <div class="sup-envio"><small class="muted">Só você e a equipe veem. O tipo do seu aparelho vai junto.</small><button class="btn primary" id="sup-enviar">Enviar pedido</button></div></div>${id ? '' : lista}`,
    onClose: () => { if (suporte.modal === m) suporte.modal = null; }
  });
  const $m = (s) => m.el.querySelector(s);
  const titulo = $m('#sup-titulo'), texto = $m('#sup-texto');
  titulo.value = guardado?.titulo || '';
  texto.value = guardado?.texto || '';
  const guardar = () => { suporte.novo = { uid: S.me.id, kind, titulo: titulo.value, texto: texto.value }; };
  titulo.oninput = texto.oninput = guardar;
  if (id) $m('#sup-abrir').onclick = (e) => {
    e.currentTarget.remove();
    const novo = $m('#sup-novo'), corpo = $m('.modal-body');
    novo.classList.remove('hidden');
    corpo.scrollTop += novo.getBoundingClientRect().top - corpo.getBoundingClientRect().top - 10;
    titulo.focus({ preventScroll: true });
  };
  m.el.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    if (b.dataset.tipo === 'ideia') { m.close(); return openMural({ escrever: true }); }
    kind = b.dataset.tipo;
    guardar();
    m.el.querySelectorAll('[data-tipo]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
  });
  $m('#sup-enviar').onclick = async (e) => {
    if (!kind) return toast('Escolha o tipo do pedido.', 'error');
    const botao = e.currentTarget;
    botao.disabled = true;
    const r = await rpc('support:send', { kind, title: titulo.value, text: texto.value, device: aparelhoAtual() });
    botao.disabled = false;
    if (!r.ok) return;
    titulo.value = texto.value = '';
    suporte.novo = null;
    trocarPedido(r.ticket);
    suporte.aberto = r.ticket.id;
    desenharMeusPedidos();
    mostrarUltimaFala();
  };
  desenharMeusPedidos();
  const r = await rpc('support:list', {}, { silent: true });
  if (r.ok) { suporte.tickets = r.tickets; desenharMeusPedidos(); }
  if (id && suporte.modal === m) mostrarUltimaFala();
}
// Só rola a janela: scrollIntoView empurraria o app inteiro no iPhone.
function mostrarUltimaFala() {
  const corpo = suporte.modal?.el.querySelector('.modal-body'), fala = [...(corpo?.querySelectorAll('.ped.aberto .ped-fala') || [])].at(-1);
  if (!fala) return;
  const c = corpo.getBoundingClientRect(), f = fala.getBoundingClientRect();
  if (f.top < c.top || f.bottom > c.bottom - 90) corpo.scrollTop += Math.min(f.bottom - c.bottom + 90, f.top - c.top - 10); // 90: o campo de resposta aparece junto
}

function desenharMeusPedidos() {
  const box = suporte.modal?.el.querySelector('#sup-lista');
  if (!box) return;
  manterResposta(box, suporte, () => { box.innerHTML = suporte.tickets.length ? suporte.tickets.map(t => `<article class="ped ${suporte.aberto === t.id ? 'aberto' : ''}">
      <button type="button" class="ped-topo" data-ped="${esc(t.id)}" aria-expanded="${suporte.aberto === t.id}">${icon(PEDIDO_TIPOS[t.kind]?.[1] || 'flag', 18)}<span class="ped-titulo">${esc(t.title)}</span>${situacaoHtml(t.status)}</button>
      ${suporte.aberto === t.id ? `<div class="ped-corpo">${conversaHtml(t, false)}<div class="ped-resposta"><textarea rows="2" maxlength="1500" placeholder="Escreva para a equipe"></textarea><button class="btn sm primary" data-responder>Enviar</button></div></div>` : ''}
    </article>`).join('') : '<p class="muted small">Você ainda não mandou nenhum pedido.</p>'; });
  box.querySelectorAll('[data-ped]').forEach(b => b.onclick = () => { suporte.aberto = suporte.aberto === b.dataset.ped ? null : b.dataset.ped; desenharMeusPedidos(); });
  const enviar = box.querySelector('[data-responder]');
  if (enviar) enviar.onclick = async () => {
    enviar.disabled = true;
    const r = await mandarResposta(() => suporte.modal?.el.querySelector('#sup-lista'), suporte, 'support:reply');
    enviar.disabled = false;
    if (r.ok) { trocarPedido(r.ticket); desenharMeusPedidos(); }
  };
}
function trocarPedido(t) {
  const i = suporte.tickets.findIndex(x => x.id === t.id);
  if (i >= 0) suporte.tickets[i] = t; else suporte.tickets.unshift(t);
}

function onSupportChanged({ ticket, novo, resposta, situacao }) {
  if (ticket.uid === S.me.id) {
    trocarPedido(ticket);
    desenharMeusPedidos();
    if (resposta) { toast('A equipe respondeu o seu pedido.'); desktopNotify('A equipe respondeu', ticket.title, () => openSupport({ id: ticket.id })); }
    else if (situacao) toast('Seu pedido mudou de situação.');
  }
  if (S.me.isPlatformAdmin) {
    if (novo && ticket.uid !== S.me.id) {
      if (ticket.uid) comPerfil(ticket.uid).then(() => toast(`Pedido novo de ${prof(ticket.uid).displayName}: ${ticket.title}`));
      else toast('Alguém que não consegue entrar pediu ajuda.');
      desktopNotify('Pedido novo no suporte', ticket.title, () => { A.tab = 'support'; openAdmin(); });
    }
    if (S.view === 'admin' && A.tab === 'support' && $('#adm-body')) admSupport($('#adm-body'));
  }
}

// ======================= PEDIDOS NO PAINEL ADM =======================
const pedAdm = { situacao: 'abertos', tipo: '', aberto: null, rascunhos: {}, vez: 0 };
// a mesma regra de pedidoEspera, em server/hoje.js
const esperaEquipe = (t) => t.status === 'novo' || (t.status === 'analisando' && t.replies.at(-1)?.by === 'pessoa');
const mexidoEm = (t) => t.updatedAt || t.createdAt;
// quem espera vem primeiro, começando por quem espera há mais tempo
const ordemDaFila = (a, b) => esperaEquipe(b) - esperaEquipe(a) || (esperaEquipe(a) ? mexidoEm(a) - mexidoEm(b) : mexidoEm(b) - mexidoEm(a));
const situacaoNaFila = (t) => t.status === 'analisando' ? `<span class="ped-situacao s-analisando">${esperaEquipe(t) ? 'Escreveu de novo' : 'Aguardando a pessoa'}</span>` : situacaoHtml(t.status);
async function admSupport(body) {
  const vez = ++pedAdm.vez;
  const antigo = () => vez !== pedAdm.vez || A.tab !== 'support' || !body.isConnected;
  const res = await rpc('admin:support-list', {}, { silent: true });
  if (antigo()) return;
  if (!res.ok) { body.innerHTML = `<p class="muted pad">${esc(res.error || 'Não foi possível carregar os pedidos.')}</p>`; return; }
  const abertos = (t) => ['novo', 'analisando'].includes(t.status);
  const filtros = { abertos: ['Para analisar', abertos], fechados: ['Encerrados', (t) => !abertos(t)] };
  const lista = res.tickets.filter(filtros[pedAdm.situacao][1]).filter(t => !pedAdm.tipo || t.kind === pedAdm.tipo || (pedAdm.tipo === 'visita' && t.visitante));
  if (pedAdm.situacao === 'abertos') lista.sort(ordemDaFila);
  await Promise.all([...new Set(lista.map(t => t.uid).filter(Boolean))].map(comPerfil)); // nomes e fotos, antes de desenhar
  if (antigo()) return;
  const chip = (attr, valor, nome, ligado) => `<button class="chip ${ligado ? 'active' : ''}" data-${attr}="${valor}">${nome}</button>`;
  manterResposta(body, pedAdm, () => { body.innerHTML = `<div class="adm-page ped-adm">
    <div class="ped-filtros">
      ${Object.entries(filtros).map(([k, [nome, f]]) => chip('fs', k, `${nome}: ${res.tickets.filter(f).length}`, pedAdm.situacao === k)).join('')}
      <i></i>${chip('ft', '', 'Todos', !pedAdm.tipo)}${Object.entries(PEDIDO_TIPOS).map(([k, [nome]]) => chip('ft', k, nome, pedAdm.tipo === k)).join('')}${chip('ft', 'visita', 'Sem login', pedAdm.tipo === 'visita')}
    </div>
    ${lista.length ? lista.map(t => `<article class="ped ${pedAdm.aberto === t.id ? 'aberto' : ''}">
      <button class="ped-topo" data-ped="${esc(t.id)}" aria-expanded="${pedAdm.aberto === t.id}">${t.uid ? avatarHtml(t.uid, 34) : `<span class="hoje-sem-login">${icon('key-round', 17)}</span>`}<span class="ped-titulo">${esc(t.title)}<small>${t.visitante ? 'Sem login' : `${PEDIDO_TIPOS[t.kind]?.[0] || ''} · ${esc(t.name)} #${esc(t.uid)}`} · ${esc(t.device || '')} · ${esc(fmtStamp(mexidoEm(t)))}</small></span>${situacaoNaFila(t)}</button>
      ${pedAdm.aberto === t.id ? `<div class="ped-corpo">${t.visitante ? sinaisDaVisita(t.visitante) : ''}${conversaHtml(t, true)}
        <div class="ped-resposta"><textarea rows="2" maxlength="1500" placeholder="${t.visitante ? 'A pessoa lê a resposta com o código dela' : `Responder para ${esc(t.name)}`}"></textarea><button class="btn sm primary" data-responder>Responder</button></div>
        <div class="row end"><button class="btn sm" data-responder-feito>${icon('check', 15)} Responder e resolver</button></div>
        <div class="ped-situacoes">${Object.entries(PEDIDO_SITUACAO).map(([k, nome]) => chip('sit', k, nome, t.status === k)).join('')}</div>
        ${t.kind === 'ideia' ? (t.ideiaId ? '<p class="muted small">Este pedido já foi para o Mural de ideias.</p>' : '<button class="btn sm" data-por-mural>Pôr no Mural de ideias</button>') : ''}</div>` : ''}
    </article>`).join('') : emptyState('clock', 'Nenhum pedido aqui', 'Quando alguém falar com a equipe, o pedido aparece nesta lista.')}</div>`; });
  const de = (sel, fn) => body.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
  de('[data-fs]', b => { pedAdm.situacao = b.dataset.fs; pedAdm.aberto = null; admSupport(body); });
  de('[data-ft]', b => { pedAdm.tipo = b.dataset.ft; pedAdm.aberto = null; admSupport(body); });
  de('[data-ped]', b => { pedAdm.aberto = pedAdm.aberto === b.dataset.ped ? null : b.dataset.ped; admSupport(body); });
  de('[data-ver-conta]', b => admInspect(b.dataset.verConta));
  // a lista se redesenha pelo aviso "support:changed" que o servidor manda de volta
  de('[data-sit]', b => rpc('admin:support-update', { id: pedAdm.aberto, status: b.dataset.sit }));
  de('[data-por-mural]', () => pedidoParaMural(lista.find(t => t.id === pedAdm.aberto)));
  const responder = async (b, extra) => {
    b.disabled = true;
    await mandarResposta(() => A.tab === 'support' && $('#adm-body'), pedAdm, 'admin:support-update', extra);
    b.disabled = false;
  };
  de('[data-responder]', b => responder(b));
  de('[data-responder-feito]', b => responder(b, { status: 'feito' }));
}
