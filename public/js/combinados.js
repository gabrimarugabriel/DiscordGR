// Combinados: marcar dia e hora com a turma. O cartão vem dentro da mensagem (msg.combinado).
const combinados = { proximos: [], jogos: [], em: 0, servidores: new Set() };
const MINUTO = 60000;
const fimDoCombinado = (c) => c.inicio + c.minutos * MINUTO;
const combinadoVivo = (c) => !c.cancelado && fimDoCombinado(c) > Date.now();
const ehCartao = (msg) => !!(msg.combinado || msg.jogo);

// ---------- datas no fuso e no idioma de quem lê ----------
const FMT_COMBINADO = {
  dia: new Intl.DateTimeFormat(LOCAL, { weekday: 'long', day: 'numeric', month: 'long' }),
  mes: new Intl.DateTimeFormat(LOCAL, { month: 'short' }),
  numero: new Intl.DateTimeFormat(LOCAL, { day: 'numeric' })
};
function diasAte(ts) {
  const zero = (t) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  return Math.round((zero(ts) - zero(Date.now())) / 86400000);
}
function diaDoCombinado(c) {
  const dias = diasAte(c.inicio), t = FMT_COMBINADO.dia.format(c.inicio);
  return `${dias === 0 || dias === 1 ? relativo(dias, 'day') : t[0].toLocaleUpperCase(LOCAL) + t.slice(1)}, ${fmtTime(c.inicio)}`;
}
const duracaoCurta = (min) => [min >= 60 && `${Math.floor(min / 60)} h`, min % 60 && `${min % 60} min`].filter(Boolean).join(' ');
// "Em 25 minutos", "Em 3 horas", "Em 2 dias"
function faltaPara(c) {
  if (c.cancelado) return 'Cancelado';
  const min = Math.ceil((c.inicio - Date.now()) / MINUTO), dias = diasAte(c.inicio);
  if (fimDoCombinado(c) <= Date.now()) return 'Já passou';
  if (min <= 0) return 'Acontecendo agora';
  return min < 60 ? relativo(min, 'minute') : min < 1440 || dias < 1 ? relativo(Math.round(min / 60), 'hour') : relativo(dias, 'day');
}
const folhinha = (c) => `<span class="comb-folha" data-nt aria-hidden="true"><small>${esc(FMT_COMBINADO.mes.format(c.inicio).replace('.', ''))}</small><b>${esc(FMT_COMBINADO.numero.format(c.inicio))}</b></span>`;

// ---------- cartão na conversa ----------
const RESPOSTAS_COMBINADO = [['vou', 'Vou', 'check'], ['talvez', 'Talvez', 'clock'], ['nao', 'Não vou', 'x']];
const quemRespondeu = (c, r) => Object.keys(c.respostas).filter(uid => c.respostas[uid] === r);
function combinadoHtml(msg) {
  const c = msg.combinado, vivo = combinadoVivo(c), sala = c.sala && findChannel(c.sala);
  const onde = sala?.ch.name || c.onde;
  const gente = [...quemRespondeu(c, 'vou'), ...quemRespondeu(c, 'talvez')];
  const naHora = vivo && Date.now() >= c.inicio - 10 * MINUTO;
  return `<div class="cartao comb ${vivo ? '' : 'encerrado'} ${c.cancelado ? 'cancelado' : ''}">
    <div class="comb-topo">${folhinha(c)}<div><strong data-nt>${esc(c.titulo)}</strong><span data-nt>${esc(diaDoCombinado(c))} · ${esc(duracaoCurta(c.minutos))}</span></div></div>
    ${onde || c.sala ? `<div class="comb-onde">${icon(c.sala ? 'volume-2' : 'compass', 16)}${onde ? `<span data-nt>${esc(onde)}</span>` : '<span>Sala de voz</span>'}</div>` : ''}
    ${vivo ? `<div class="comb-respostas" role="group" aria-label="Você vai?">${RESPOSTAS_COMBINADO.map(([r, nome, ic]) => {
      const n = quemRespondeu(c, r).length, minha = c.respostas[S.me.id] === r;
      return `<button data-mact="comb-responder" data-foco="${r}" class="${minha ? 'minha' : ''}" aria-pressed="${minha}">${icon(ic, 16)}<span>${nome}</span><b>${n}</b></button>`;
    }).join('')}</div>` : ''}
    <div class="comb-pe"><span class="comb-falta">${esc(faltaPara(c))}</span>
      ${gente.length ? `<button class="comb-gente" data-mact="comb-gente" data-foco="gente" aria-label="Ver quem respondeu" title="Ver quem respondeu">${gente.slice(0, 5).map(uid => avatarHtml(uid, 26)).join('')}${gente.length > 5 ? `<i>+${gente.length - 5}</i>` : ''}</button>` : ''}</div>
    ${vivo ? `<div class="comb-acoes">
      ${naHora && sala && voice.channelId !== c.sala ? `<button class="btn sm primary" data-mact="comb-sala" data-foco="sala">${icon('volume-2', 16)} Entrar na sala</button>` : ''}
      <a class="btn sm" href="${esc(enderecoDoCalendario(c))}" target="_blank" rel="noopener">${icon('calendar', 16)} Colocar no calendário</a></div>` : ''}
  </div>`;
}
const enderecoDoCalendario = (c) => `${S.serverUrl}/combinado/${c.chave}.ics`;

function acaoDoCombinado(act, btn, msg) {
  const c = msg.combinado, onde = { channelId: S.activeChannelId, messageId: msg.id };
  if (!c) return;
  if (act === 'comb-responder') return rpc('combinado:responder', { ...onde, resposta: btn.dataset.foco });
  if (act === 'comb-sala') return joinVoice(c.sala);
  if (act === 'comb-gente') {
    openModal({
      title: 'Quem respondeu', size: 'sm',
      body: RESPOSTAS_COMBINADO.map(([r, nome]) => {
        const uids = quemRespondeu(c, r);
        return uids.length ? `<h3 class="comb-grupo">${nome}</h3>${uids.map(uid => `<div class="comb-pessoa">${avatarHtml(uid, 32)}${nameHtml(uid, { withBadges: false })}</div>`).join('')}` : '';
      }).join(''),
      actions: [{ label: 'Fechar' }]
    });
  }
}
// o que o menu da mensagem ganha quando ela é um combinado
function menuDoCartao(msg) {
  const c = msg.combinado;
  if (!c || !combinadoVivo(c)) return [];
  const info = channelContextInfo(), posso = msg.authorId === S.me.id || (info?.kind === 'server' && canI('MANAGE_MESSAGES', info.srv));
  return [
    { label: 'Copiar endereço do calendário', icon: 'calendar', fn: () => copyText(enderecoDoCalendario(c), 'Endereço copiado.') },
    posso && { label: 'Cancelar combinado', icon: 'ban', danger: true, fn: async () => {
      const onde = { channelId: S.activeChannelId, messageId: msg.id };
      if (await confirmDialog('Cancelar combinado', 'A conversa recebe um aviso de que não vai mais acontecer.', { ok: 'Cancelar combinado', danger: true })) rpc('combinado:cancelar', onde);
    } }
  ];
}

// ---------- marcar ----------
const paraCampoDeData = (ts) => { const d = new Date(ts); return new Date(ts - d.getTimezoneOffset() * MINUTO).toISOString().slice(0, 16); };
function combinarDialog() {
  if (composerLockReason()) return toast(composerLockReason(), 'error');
  const info = channelContextInfo(), channelId = S.activeChannelId;
  if (!info) return;
  const salas = info.srv ? info.srv.channels.filter(x => x.type === 'voice') : [];
  const sugestao = new Date();
  if (sugestao.getHours() >= 20) sugestao.setDate(sugestao.getDate() + 1);
  sugestao.setHours(21, 0, 0, 0);
  openModal({
    title: 'Combinar dia e hora', size: 'sm',
    body: `<label class="field"><span>O que vai ser</span><input id="comb-titulo" maxlength="80" placeholder="Noite de jogos" autocomplete="off" /></label>
      <label class="field"><span>Dia e hora</span><input id="comb-inicio" type="datetime-local" value="${paraCampoDeData(sugestao.getTime())}" min="${paraCampoDeData(Date.now())}" max="${paraCampoDeData(Date.now() + 365 * 86400000)}" /></label>
      <label class="field"><span>Quanto tempo</span><select id="comb-minutos">${[30, 60, 90, 120, 180, 240, 360].map(m => `<option value="${m}" ${m === 60 ? 'selected' : ''}>${duracaoCurta(m)}</option>`).join('')}</select></label>
      ${salas.length ? `<label class="field"><span>Onde</span><select id="comb-sala"><option value="">Outro lugar</option>${salas.map(x => `<option data-nt value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field" id="comb-lugar"><span>${salas.length ? 'Qual lugar (opcional)' : 'Onde (opcional)'}</span><input id="comb-onde" maxlength="80" placeholder="Casa da Ana, Minecraft..." autocomplete="off" /></label>`,
    onMount: (m) => {
      const sala = m.el.querySelector('#comb-sala');
      if (sala) sala.onchange = () => m.el.querySelector('#comb-lugar').classList.toggle('hidden', !!sala.value);
    },
    actions: [{ label: 'Cancelar' }, {
      label: 'Marcar', kind: 'primary', fn: async (m) => {
        const v = (id) => m.el.querySelector(id)?.value || '';
        const inicio = new Date(v('#comb-inicio')).getTime();
        if (!Number.isFinite(inicio)) { toast('Escolha o dia e a hora.', 'error'); return false; }
        const res = await rpc('message:send', { channelId, content: '', combinado: { titulo: v('#comb-titulo'), inicio, minutos: Number(v('#comb-minutos')), sala: v('#comb-sala') || null, onde: v('#comb-onde') } });
        return res.ok;
      }
    }]
  });
}
// enquete, combinado e jogo ficam atrás de um botão só (no iPhone, atrás do "+" dele)
function maisDoCompositor(el) {
  const r = el.getBoundingClientRect();
  openMenu(r.left, r.top - 170, [
    { label: 'Enquete', icon: 'chart-column', fn: () => pollDialog() },
    ...opcoesDoCompositor()
  ]);
}
const opcoesDoCompositor = () => [
  { label: 'Combinar dia e hora', icon: 'calendar', fn: () => combinarDialog() },
  { label: 'Jogar Ligue Quatro', icon: 'gamepad-2', fn: () => desafiarDialog() }
];

// ---------- partidas em que é a vez da pessoa ----------
function linhasDeJogo() {
  return combinados.jogos.filter(j => !S.me.blocked.includes(j.contra) && channelContextInfo(j.channelId)).map(j => `<button data-msg="${esc(j.messageId)}" data-act="ver-combinado" data-canal="${esc(j.channelId)}">${avatarHtml(j.contra, 38)}<span class="prox-texto"><b>Ligue Quatro</b><small data-nt>${esc(prof(j.contra).displayName)}</small></span><span class="comb-falta">${j.desafio ? 'Te desafiou' : 'Sua vez'}</span></button>`);
}
function jogoMudou({ channelId, message }) {
  const j = message.jogo, eu = S.me?.id;
  if (!j || !eu) return;
  const antes = combinados.jogos.length;
  combinados.jogos = combinados.jogos.filter(x => x.messageId !== message.id);
  const minha = !j.fim && !jogoParado(j) && (j.b ? j[j.vez] : j.para) === eu;
  if (minha) combinados.jogos.push({ channelId, messageId: message.id, contra: j.a === eu ? j.b : j.a, desafio: !j.b });
  if (minha || combinados.jogos.length !== antes) queueRender(renderVoiceLists);
}
// o que está à espera da pessoa, na primeira tela: Amigos no PC, Conversas no iPhone
function esperandoHtml() {
  const linhas = [...linhasDeJogo().slice(0, 3), ...linhasDeCombinado()].slice(0, document.documentElement.classList.contains('iphone') ? 3 : 5); // no iPhone as conversas vêm logo abaixo
  return perguntaHtml() + (linhas.length ? `<section class="proximos"><h3>Jogos e combinados</h3>${linhas.join('')}</section>` : '');
}

// ---------- próximos combinados ----------
async function buscarProximos() {
  combinados.em = Date.now();
  combinados.servidores = new Set(S.servers.map(s => s.id));
  const res = await rpc('combinado:proximos', {}, { silent: true });
  if (!res.ok) return;
  combinados.proximos = res.proximos;
  combinados.jogos = res.jogos || [];
  queueRender(renderVoiceLists);
}
function linhasDeCombinado() {
  const lista = combinados.proximos.filter(p => combinadoVivo(p.combinado) && !S.me.blocked.includes(p.authorId) && channelContextInfo(p.channelId));
  const lugar = (id) => {
    const info = channelContextInfo(id);
    return info.kind === 'dm' ? prof(info.other).displayName : info.kind === 'group' ? info.group?.name || '' : `${info.srv.name} #${info.ch.name}`;
  };
  return lista.sort((a, b) => a.combinado.inicio - b.combinado.inicio).slice(0, 4).map(({ channelId, messageId, combinado: c }) =>
    `<button data-msg="${esc(messageId)}" data-act="ver-combinado" data-canal="${esc(channelId)}">${folhinha(c)}<span class="prox-texto"><b data-nt>${esc(c.titulo)}</b><small data-nt>${esc(diaDoCombinado(c))}</small><small data-nt>${esc(lugar(channelId))}</small></span><span class="comb-falta">${esc(faltaPara(c))}</span></button>`);
}
async function verCombinado(el) {
  const { canal, msg } = el.dataset;
  await openChannel(canal);
  if (S.activeChannelId === canal) scrollToMessage(msg);
}
function ouvirCombinados(sock) {
  const mudou = ({ channelId, message }) => {
    if (!message.combinado) return;
    combinados.proximos = combinados.proximos.filter(p => p.messageId !== message.id);
    if (combinadoVivo(message.combinado)) combinados.proximos.push({ channelId, messageId: message.id, authorId: message.authorId, combinado: message.combinado });
    queueRender(renderVoiceLists);
  };
  for (const ev of ['message:new', 'message:updated']) { sock.on(ev, mudou); sock.on(ev, jogoMudou); }
  sock.on('message:deleted', ({ messageId }) => {
    if (![...combinados.proximos, ...combinados.jogos].some(p => p.messageId === messageId)) return;
    for (const l of ['proximos', 'jogos']) combinados[l] = combinados[l].filter(p => p.messageId !== messageId);
    queueRender(renderVoiceLists);
  });
  sock.on('server:update', (srv) => { if (S.ready && !combinados.servidores.has(srv.id)) buscarProximos(); });
}
// "Em 25 minutos" anda sozinho, e o botão da sala aparece na hora
setInterval(() => {
  if (!S.ready || document.hidden) return;
  if (S.activeChannelId && currentList().some(m => m.combinado && fimDoCombinado(m.combinado) > Date.now() - 2 * MINUTO)) renderMessages();
  if (combinados.proximos.length) renderVoiceLists();
}, 30000);
