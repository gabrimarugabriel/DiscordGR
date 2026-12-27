// O que chama a atenção: silenciar servidores e conversas, números de mensagem nova e o título da página.

// ---------------- silêncio (guardado na conta, vale em todos os aparelhos) ----------------
const silencioDe = (alvo) => { const ate = S.me?.silenciados?.[alvo]; return ate === 0 || ate > Date.now(); };
const canalSilenciado = (canal, serverId) => silencioDe(canal) || (!!serverId && silencioDe(serverId));

// O que pode virar número na tela. Num canal silenciado só sobra a menção direta (@você).
function novidades(canal, u = S.unread.get(canal)) {
  if (!u) return { count: 0, mention: 0 };
  return canalSilenciado(canal, u.serverId) ? { count: u.direta || 0, mention: u.direta || 0 } : u;
}

// Saiu do servidor, do grupo ou perdeu o canal: o que não dá mais para abrir não conta como não lido.
// "fechadas" são as conversas particulares que acabaram de sair da lista.
function limparOrfas(fechadas = []) {
  let mudou = false;
  for (const [canal, u] of S.unread) {
    const sumiu = u.serverId ? !S.servers.find(s => s.id === u.serverId)?.channels.some(c => c.id === canal)
      : canal.startsWith('gdm-') ? !S.groups.some(g => g.id === canal) : fechadas.includes(canal);
    if (sumiu) { S.unread.delete(canal); mudou = true; }
  }
  if (mudou) pintarTitulo();
}

// quando um silêncio vence, os números voltam sem precisar mexer em nada
let fimDoSilencio = null;
function agendarSilencio() {
  clearTimeout(fimDoSilencio);
  const prazos = Object.values(S.me.silenciados || {}).filter(ate => ate > Date.now());
  if (prazos.length) fimDoSilencio = setTimeout(() => { queueRender(); pintarTitulo(); agendarSilencio(); }, Math.min(...prazos) - Date.now() + 200);
}

const mudarSilencio = async (alvo, minutos, aviso) => { if ((await rpc('mute:set', { alvo, minutos })).ok) toast(aviso); };
// itens de menu para o que foi silenciado, ou para escolher por quanto tempo
function opcoesDeSilencio(alvo) {
  if (!silencioDe(alvo)) {
    return [['Por 1 hora', 60], ['Por 8 horas', 480], ['Até eu ligar de novo', 0]]
      .map(([label, minutos]) => ({ label, icon: minutos ? 'clock' : 'bell-off', fn: () => mudarSilencio(alvo, minutos, 'Silenciado. Só uma menção a você ainda aparece, sem som.') }));
  }
  const ate = S.me.silenciados[alvo];
  return [
    { html: ate ? `<p class="menu-aviso">Silenciado até ${esc(fmtTime(ate))}</p>` : '<p class="menu-aviso">Silenciado até você ligar de novo</p>' },
    { label: 'Voltar a avisar', icon: 'bell', fn: () => mudarSilencio(alvo, null, 'Os avisos voltaram.') }
  ];
}
const itemDeSilencio = (alvo, x = 0, y = 0) => (silencioDe(alvo)
  ? { label: 'Voltar a avisar', icon: 'bell', fn: () => mudarSilencio(alvo, null, 'Os avisos voltaram.') }
  : { label: 'Silenciar', icon: 'bell-off', fn: () => openMenu(x, y, opcoesDeSilencio(alvo)) });

// o sino da barra de cima; quando o silêncio vem do servidor inteiro, é ele que o botão liga de novo
function menuDoSino(el) {
  const canal = S.activeChannelId, serverId = findChannel(canal)?.srv.id, r = el.getBoundingClientRect();
  openMenu(r.right - 220, r.bottom + 6, opcoesDeSilencio(!silencioDe(canal) && serverId && silencioDe(serverId) ? serverId : canal));
}

// ---------------- menu de uma linha da lista: botão direito no PC, dedo parado no celular ----------------
function menuDaLinha(alvo, x, y) {
  const dm = alvo.closest('[data-open-dm]')?.dataset.openDm;
  const grupo = alvo.closest('[data-open-group]')?.dataset.openGroup;
  const canal = alvo.closest('[data-channel-open]')?.dataset.channelOpen;
  const id = dm ? dmChannelId(dm) : grupo || canal;
  if (!id) return false;
  const ehVoz = canal && findChannel(canal)?.ch.type === 'voice';
  const itens = [
    S.unread.has(id) && { label: 'Marcar como lida', icon: 'check', fn: () => { S.unread.delete(id); rpc('channel:read', { channelId: id }, { silent: true }); renderLists(); } },
    dm && { label: 'Ver perfil', icon: 'circle-user-round', fn: () => openProfilePopover(dm, { left: x, right: x, top: y, bottom: y }) },
    grupo && { label: 'Abrir', icon: 'messages-square', fn: () => { S.view = 'home'; S.activeServerId = null; openChannel(grupo); } },
    !ehVoz && itemDeSilencio(id, x, y),
    canal && canI('MANAGE_CHANNELS') && { label: 'Editar canal', icon: 'settings', fn: () => channelDialog(activeServer(), canal) },
    dm && { label: 'Fechar conversa', icon: 'x', fn: () => rpc('dm:close', { id: dm }) }
  ].filter(Boolean);
  if (itens.length) openMenu(x, y, itens);
  return itens.length > 0;
}

// ---------------- título da página: "(3) NiteGR" ----------------
let foraDaTela = 0; // menções na conversa aberta enquanto a janela estava em segundo plano
function pintarTitulo() {
  let n = foraDaTela;
  for (const canal of S.unread.keys()) n += novidades(canal).mention;
  document.title = n ? `(${n > 99 ? '99+' : n}) NiteGR` : 'NiteGR';
}
function contarForaDaTela() { foraDaTela++; pintarTitulo(); }
function voltouParaTela() { if (foraDaTela && lendoAgora()) { foraDaTela = 0; pintarTitulo(); } }
window.addEventListener('focus', voltouParaTela);
document.addEventListener('visibilitychange', voltouParaTela);
