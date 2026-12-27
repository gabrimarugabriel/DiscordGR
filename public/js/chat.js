// Chat: abrir canais, renderizar mensagens, compositor, anexos, enquetes e painéis.
function storedObject(key) {
  const v = safeJson(key, {});
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

const chat = {
  replyTo: null,
  uploads: [],          // {key, name, size, type, progress, id, isSpoiler, preview, xhr, error}
  drafts: storedObject('dgr_drafts'),
  outbox: storedObject('dgr_outbox'),
  sending: new Set(),   // nonces em voo (evita reenvio concorrente)
  loadingOlder: false,
  newMarkerId: null,    // primeira mensagem não lida: a faixa "Novas" fica acima dela
  marcaVista: false,    // a pessoa já viu essa faixa: a próxima mensagem não vista ganha outra
  novas: null,          // {id, count}: enquanto a primeira não lida está acima da tela
  subindo: false,       // direção da última rolagem
  abaixo: 0,            // chegaram enquanto a pessoa lia mais acima
  leitura: null,        // {channelId, ate, timer}: "li até aqui" esperando para ir ao servidor
  threadMsgId: null,
  searchResults: [],
  searchQuery: '',
  searchDe: '',
  searchTem: '',
  searchFeita: false,
  searchPedido: 0,
  pins: null,           // {channelId, list}: fixadas do canal aberto
  revealed: new Set(),  // mensagens de bloqueados que a pessoa pediu para ver
  quickEmojis: [],
  recorder: null,
  abrindoMic: false,    // esperando o microfone abrir: um segundo clique não grava outra vez
  aberta: null,         // {channelId, cache}: a conversa na tela, para a reconexão não perder o lugar
  marcas: new Map(),    // "@Nome" ou "#canal" do campo -> o código que vai na mensagem
  searchEstado: '',     // 'buscando' ou 'erro'
  colado: true,         // a pessoa está no fim: foto ou vídeo que carrega não a tira de lá
  fora: 0,              // chegaram com a conversa no fim, mas com o app fora da vista
  filaTimer: 0,
  barraTimer: 0
};

// Memória: só o canal aberto cresce. Os últimos visitados ficam com o final da conversa,
// para reabrir na hora enquanto a lista nova chega.
const CACHE_CHANNELS = 8, CACHE_TAIL = 50, OPEN_LIMIT = 200;
function trimCache(cache, keep) {
  if (!cache || cache.list.length <= keep) return;
  cache.list = cache.list.slice(-keep);
  cache.hasMore = true;
}
function cacheChannel(channelId, data) {
  if (channelId === S.activeChannelId) chat.aberta = { channelId, cache: data };
  S.channelCache.delete(channelId); // volta para o fim: o primeiro é sempre o mais antigo
  S.channelCache.set(channelId, data);
  for (const id of S.channelCache.keys()) {
    if (S.channelCache.size <= CACHE_CHANNELS) break;
    if (id !== S.activeChannelId) S.channelCache.delete(id);
  }
}

const poucoMovimento = () => document.documentElement.dataset.effects === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
const estaBloqueado = (uid) => (S.me?.blocked || []).includes(uid);
const escondida = (m) => estaBloqueado(m.authorId) && !m.isBot && !m.isSystem && !chat.revealed.has(m.id);

function currentList() { return S.channelCache.get(S.activeChannelId)?.list || []; }

// ---------- rascunho e fila de envio (sobrevivem a F5, queda e update) ----------
function saveDrafts() { safeJsonSet('dgr_drafts', chat.drafts); }
function saveDraft(channelId, text) {
  if (!channelId) return;
  if (text) chat.drafts[channelId] = comCodigos(text); else delete chat.drafts[channelId];
  saveDrafts();
}
// ---------- menções no campo de texto ----------
// O campo mostra @Nome e #canal; o rascunho, a fila e o servidor usam o código (<@1>, <#ch-1>).
function marcar(sinal, nome, id) {
  const codigo = `<${sinal}${id}>`;
  let rotulo = sinal + nome;
  const outro = chat.marcas.get(rotulo);
  if ((outro && outro !== codigo) || /^@(everyone|here)$/.test(rotulo)) rotulo += '#' + id;
  chat.marcas.set(rotulo, codigo);
  return rotulo;
}
function comCodigos(texto) {
  if (!texto || !chat.marcas.size) return texto;
  const rotulos = [...chat.marcas.keys()].sort((a, b) => b.length - a.length)
    .map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (x[0] === '#' ? '(?![\\p{L}\\p{N}_-])' : '(?![\\p{L}\\p{N}_])'));
  return texto.replace(new RegExp(rotulos.join('|'), 'gu'), (x) => chat.marcas.get(x));
}
function comNomes(texto) {
  if (!texto) return '';
  const canais = channelContextInfo()?.srv?.channels || [];
  const pronto = texto.replace(/<@(\d{1,9})>(?![\p{L}\p{N}_])/gu, (x, id) => (conhece(id) ? marcar('@', prof(id).displayName, id) : x))
    .replace(/<#([a-z0-9-]{3,60})>(?![\p{L}\p{N}_-])/giu, (x, id) => { const c = canais.find(y => y.id === id); return c ? marcar('#', c.name, id) : x; });
  return comCodigos(pronto) === texto ? pronto : texto; // se a volta não der o mesmo texto, fica o código
}

function saveOutbox() { safeJsonSet('dgr_outbox', chat.outbox); }

function newNonce() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch {}
  return `dgr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

// a fila fica no aparelho: outra conta no mesmo computador não pode enviar o que não escreveu
const myOutbox = () => Object.values(chat.outbox).filter(i => i && (!i.uid || i.uid === S.me?.id));
// sem resposta ou sem conexão: vale tentar de novo. Qualquer outro erro é uma recusa do servidor.
const isTransient = (error) => !S.socket?.connected || /^timeout$|sem conexão|resposta vazia|erro interno|entre na sua conta/i.test(String(error || ''));

const ATRASO = 1500;
// modo lento e limite de velocidade passam sozinhos: quanto esperar, em ms, ou 0 quando é outra recusa
const esperaDe = (erro) => /rápido demais/i.test(erro) ? 11000 : (Number(/^Modo lento: espere (\d+)s/.exec(erro)?.[1]) || 0) * 1000;
function agendarFila(ms) { clearTimeout(chat.filaTimer); chat.filaTimer = setTimeout(flushOutbox, ms + 1000); }

function renderOutboxBar() {
  const el = $('#outbox-bar');
  if (!el) return;
  clearTimeout(chat.barraTimer);
  const agora = Date.now(), todos = myOutbox();
  if (!todos.length) $$('#toasts .toast').filter(t => t._chave?.startsWith('error|Sem resposta do servidor. A mensagem ficou')).forEach(t => t.remove()); // já saiu
  if (todos.some(i => i.channelId === S.activeChannelId) || $('#messages .pendente')) renderMessages(); // a mensagem que ainda está saindo aparece na conversa
  // o envio normal leva um instante: a barra só aparece quando algo está atrasado
  const recentes = !S.socket?.connected ? [] : todos.filter(i => i.status === 'sending' && agora - (i.tentadoEm || 0) <= ATRASO);
  if (recentes.length) chat.barraTimer = setTimeout(renderOutboxBar, Math.max(100, ATRASO + 50 - (agora - Math.min(...recentes.map(i => i.tentadoEm)))));
  const items = todos.filter(i => !recentes.includes(i));
  if (!items.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const failed = items.filter(i => i.status === 'failed').length, aosPoucos = !failed && items.some(i => i.status === 'waiting');
  el.classList.remove('hidden');
  el.innerHTML = `${icon(failed ? 'triangle-alert' : 'loader-circle', 14, failed ? '' : 'spin')}
    <span><b>${items.length}</b> <span>${items.length === 1 ? 'mensagem na fila' : 'mensagens na fila'}</span>${failed ? ` · <span>${failed} ${failed === 1 ? 'falhou' : 'falharam'}</span>` : aosPoucos ? ' · <span>enviando aos poucos</span>' : ''}</span>
    <button type="button" data-outbox-retry>Reenviar agora</button>
    <button type="button" data-outbox-clear class="ghost">Limpar</button>`;
  el.querySelector('[data-outbox-retry]').onclick = () => flushOutbox({ manual: true });
  el.querySelector('[data-outbox-clear]').onclick = async () => {
    const parados = () => myOutbox().filter(i => !chat.sending.has(i.nonce));
    const n = parados().length;
    if (!n) return toast('As mensagens estão saindo agora.');
    if (!await confirmDialog('Limpar a fila', n === 1 ? '1 mensagem não será enviada e vai ser apagada.' : `${n} mensagens não serão enviadas e vão ser apagadas.`, { ok: 'Limpar', danger: true })) return;
    for (const i of parados()) delete chat.outbox[i.nonce];
    saveOutbox(); renderOutboxBar(); toast('Fila de envio limpa.');
  };
}

// Chamada depois de um auth:resume bem-sucedido. Nunca envia com sessão morta.
async function flushOutbox({ manual = false } = {}) {
  if (!S.ready || !S.token || !S.socket?.connected) { renderOutboxBar(); return; }
  const parados = new Set(); // canais em modo lento: o resto da fila deles espera junto
  let menor = 0;
  for (const item of myOutbox().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))) {
    // pode ter saído da fila enquanto as anteriores eram enviadas
    if (!item.nonce || chat.outbox[item.nonce] !== item || chat.sending.has(item.nonce) || (item.refused && !manual)) continue;
    if (parados.has(item.channelId)) { item.status = 'waiting'; item.refused = false; continue; }
    chat.sending.add(item.nonce);
    item.status = 'sending'; item.refused = false; item.tentadoEm = Date.now(); saveOutbox(); renderOutboxBar();
    const payload = {
      channelId: item.channelId, content: item.content, attachments: item.attachments || [],
      replyToId: item.replyToId || null, clientNonce: item.nonce
    };
    let res;
    try { res = await rpc('message:send', payload, { silent: true, timeout: 20000 }); }
    catch (e) { res = { ok: false, error: String(e?.message || e) }; }
    chat.sending.delete(item.nonce);
    if (res.ok) {
      delete chat.outbox[item.nonce]; saveOutbox(); renderOutboxBar();
      continue;
    }
    item.error = res.error || 'Falha no envio';
    const espera = esperaDe(item.error);
    if (espera) {
      item.status = 'waiting';
      parados.add(item.channelId);
      menor = Math.min(menor || espera, espera);
      if (/rápido demais/i.test(item.error)) break; // este limite vale para todos os canais
      continue;
    }
    item.status = 'failed';
    item.refused = !isTransient(res.error);
    saveOutbox(); renderOutboxBar();
    toast(`Mensagem guardada na fila: ${item.error}`, 'error');
    if (!S.socket?.connected) break; // a reconexão chama de novo
  }
  if (menor) agendarFila(menor);
  saveOutbox(); renderOutboxBar();
}

// Envia sem passar pelo campo de texto (figurinha e voz). "guardar": recusada, continua na fila para tentar de novo.
async function enviarPelaFila({ channelId, content = '', attachments = [], replyToId = null }, { guardar = false } = {}) {
  const nonce = newNonce(), agora = Date.now();
  const item = { nonce, uid: S.me.id, channelId, content, attachments, replyToId, status: 'sending', createdAt: agora, tentadoEm: agora };
  chat.outbox[nonce] = item; chat.sending.add(nonce);
  saveOutbox(); renderOutboxBar();
  if (channelId === S.activeChannelId) renderMessages({ toBottom: true });
  const res = await rpc('message:send', { channelId, content, attachments, replyToId, clientNonce: nonce }, { silent: true });
  chat.sending.delete(nonce);
  const semResposta = !res.ok && isTransient(res.error), espera = res.ok || !guardar ? 0 : esperaDe(res.error);
  if (semResposta) { item.status = 'failed'; item.error = 'sem resposta do servidor'; }
  else if (espera) { item.status = 'waiting'; item.error = res.error; agendarFila(espera); }
  else if (!res.ok && guardar) { item.status = 'failed'; item.refused = true; item.error = res.error || 'Falha no envio'; }
  else delete chat.outbox[nonce];
  saveOutbox(); renderOutboxBar();
  if (res.precisaAmizade) return oferecerAmizade(dmOther(channelId));
  if (!res.ok) toast(semResposta ? 'Sem resposta do servidor. A mensagem ficou na fila e será enviada quando a conexão voltar.' : res.error || 'A mensagem não foi enviada.', 'error');
}

// A mensagem que ainda está saindo, na própria conversa. Sem data-mid: os menus e ações normais não valem para ela.
function pendenteHtml(item) {
  const saindo = item.status === 'sending', recente = saindo && Date.now() - (item.tentadoEm || 0) <= ATRASO, n = item.attachments?.length || 0;
  const estado = item.refused ? `Não foi enviada: ${item.error}` : item.status === 'waiting' ? 'Esperando a vez' : !S.socket?.connected || !saindo ? 'Esperando a conexão' : recente ? '' : 'Enviando…';
  const anexo = !n ? '' : item.attachments.some(a => a.isVoice) ? `${icon('mic', 15)} <span>Mensagem de voz</span>` : `${icon('paperclip', 15)} <span>${n === 1 ? '1 anexo' : `${n} anexos`}</span>`;
  return `<div class="msg own pendente" data-fila-item="${esc(item.nonce)}" style="opacity:.65"><div class="msg-gutter">${avatarHtml(S.me.id, 40)}</div>
    <div class="msg-body"><div class="msg-head">${nameHtml(S.me.id)}<span class="msg-time">${esc(fmtStamp(item.createdAt))}</span></div>
      ${item.content ? `<div class="msg-content">${renderMarkdown(item.content, mdCtx())}</div>` : ''}${anexo ? `<div class="row gap">${anexo}</div>` : ''}
      ${estado ? `<div class="small">${esc(estado)}</div>` : ''}
      ${saindo || !estado ? '' : `<div class="row gap wrap"><button type="button" class="btn xs" data-fila="reenviar">Reenviar</button>${item.content ? '<button type="button" class="btn xs" data-fila="copiar">Copiar</button>' : ''}<button type="button" class="btn xs" data-fila="apagar">Apagar</button></div>`}
    </div></div>`;
}
function acaoDaFila(btn) {
  const nonce = btn.closest('[data-fila-item]').dataset.filaItem, item = chat.outbox[nonce];
  if (!item || chat.sending.has(nonce)) return;
  if (btn.dataset.fila === 'copiar') return copyText(comNomes(item.content), 'Texto copiado.');
  if (btn.dataset.fila === 'apagar') { delete chat.outbox[nonce]; saveOutbox(); return renderOutboxBar(); }
  if (!S.socket?.connected) return toast('Sem conexão.', 'error');
  item.refused = false;
  flushOutbox();
}

function channelContextInfo(channelId = S.activeChannelId) {
  if (!channelId) return null;
  if (channelId.startsWith('dm:')) return { kind: 'dm', other: dmOther(channelId) };
  if (channelId.startsWith('gdm-')) return { kind: 'group', group: S.groups.find(g => g.id === channelId) };
  const f = findChannel(channelId);
  return f ? { kind: 'server', srv: f.srv, ch: f.ch } : null;
}

const abrindo = new Set(); // canais esperando a resposta do servidor
async function openChannel(channelId, { force = false } = {}) {
  const info = channelContextInfo(channelId);
  if (!info) return toast('Canal não encontrado.', 'error');
  const changed = S.activeChannelId !== channelId, volta = force && !changed; // volta: a conexão caiu e voltou com a conversa aberta
  if (volta && !S.channelCache.has(channelId) && chat.aberta?.channelId === channelId) S.channelCache.set(channelId, chat.aberta.cache);
  if (changed && S.activeChannelId) {
    saveDraft(S.activeChannelId, $('#composer-input').value);
    trimCache(S.channelCache.get(S.activeChannelId), CACHE_TAIL);
    enviarLeitura();
  }
  S.activeChannelId = channelId;
  if (info.kind === 'server') {
    S.view = 'server';
    S.activeServerId = info.srv.id;
    S.lastChannelByServer[info.srv.id] = channelId;
    saveLastView();
    if (changed && S.panel !== 'members') S.panel = defaultServerPanel();
  } else {
    S.view = 'home';
    S.activeServerId = null;
    if (changed) S.panel = info.kind === 'dm' ? (narrowScreen() ? null : 'profile') : null;
  }
  S.unread.delete(channelId);
  if (volta) {
    chat.pins = null;
    clearTyping();
    if (!S.channelCache.has(channelId)) $('#messages').innerHTML = '<div class="msg-loading">' + icon('loader-circle', 22, 'spin') + '</div>';
  }
  if (changed) {
    chat.fora = 0;
    chat.newMarkerId = null;
    chat.novas = null;
    chat.abaixo = 0;
    chat.replyTo = null;
    chat.threadMsgId = null;
    chat.pins = null;
    chat.searchResults = [];
    chat.searchQuery = chat.searchDe = chat.searchTem = chat.searchEstado = '';
    chat.searchFeita = false;
    chat.revealed.clear();
    chat.quickEmojis = safeArray('dgr_recent_emojis', ['👍', '😂', '❤️']).slice(0, 3);
    clearTyping();
    chat.marcas.clear();
    $('#composer-input').value = comNomes(chat.drafts[channelId]);
    autoGrow();
    renderReplyBar();
    renderAttachBar();
    if (S.channelCache.has(channelId)) { renderMessages({ toBottom: true }); entrarConversa(); }
    else $('#messages').innerHTML = '<div class="msg-loading">' + icon('loader-circle', 22, 'spin') + '</div>';
  }
  renderAll();
  renderOutboxBar();
  // já aberto, ou abrindo: um segundo pedido voltaria como "tudo lido" e apagaria a marca de novas
  if (!changed && !force && (S.channelCache.has(channelId) || [...abrindo].some(a => a.channelId === channelId))) return;
  // o que chegar antes da resposta não está nela nem na tela: guarda e junta depois
  const cache = S.channelCache.get(channelId), ultimoAntigo = cache?.list.at(-1), antigos = new Set(cache?.list.map(m => m.id));
  const vieram = { channelId, list: [] };
  abrindo.add(vieram);
  const res = await rpc('channel:open', { channelId, lendo: lendoAgora() });
  abrindo.delete(vieram);
  if (S.activeChannelId !== channelId) return;
  if (!res.ok) {
    const offline = isTransient(res.error);
    if (offline && S.channelCache.has(channelId)) return; // fica com o que já tinha; a reconexão recarrega
    S.channelCache.delete(channelId);
    $('#messages').innerHTML = offline ? emptyState('refresh-cw', 'Não carregou', 'O servidor não respondeu. A conversa volta quando a conexão voltar.') : emptyState('lock', 'Sem acesso', res.error || '');
    return;
  }
  res.messages.push(...vieram.list.filter(m => !res.messages.some(x => x.id === m.id)));
  if (volta && chat.replyTo && chat.replyTo.createdAt >= (res.messages[0]?.createdAt || 0) && !res.messages.some(m => m.id === chat.replyTo.id)) { chat.replyTo = null; renderReplyBar(); }
  const box = $('#messages'), noFim = box.scrollHeight - box.scrollTop - box.clientHeight < 200;
  if (volta && cache && (!noFim || $('#messages .msg.editing'))) {
    // lendo mais acima ou editando: junta o que chegou sem tirar a pessoa do lugar
    if (!res.hasMore) { cache.list = []; cache.hasMore = false; cache.lacunas = new Set(); }
    else {
      const vieramIds = new Set(res.messages.map(m => m.id));
      cache.list = cache.list.filter(m => m.createdAt < res.messages[0].createdAt || vieramIds.has(m.id));
      if (!res.messages.some(m => antigos.has(m.id)) && cache.list.includes(ultimoAntigo)) (cache.lacunas ||= new Set()).add(ultimoAntigo.id);
    }
    juntarTrecho(cache, res.messages, false);
    // as de "vieram" já foram contadas quando chegaram
    if (!noFim) chat.abaixo += res.messages.filter(m => m.createdAt > (ultimoAntigo?.createdAt || 0) && !antigos.has(m.id) && !vieram.list.some(x => x.id === m.id) && (m.authorId !== S.me.id || m.isBot || m.isSystem) && !escondida(m)).length;
    if (res.novas) { chat.newMarkerId = res.novas.id; chat.marcaVista = false; }
    cacheChannel(channelId, cache);
    renderMessages();
  } else {
    cacheChannel(channelId, { list: res.messages, hasMore: res.hasMore });
    chat.novas = res.novas || null;
    chat.newMarkerId = res.novas?.id || null;
    chat.marcaVista = lendoAgora();
    renderMessages({ toBottom: true });
    if (changed && !cache) entrarConversa();
  }
  if (volta) { // sem mexer no foco: a pessoa pode estar editando
    if (S.panel === 'thread') renderSidePanel();
    return;
  }
  // no celular o foco abriria o teclado por cima da conversa
  if (document.activeElement?.tagName !== 'INPUT' && !matchMedia('(pointer: coarse)').matches) $('#composer-input').focus();
}

// no PC a conversa entra suave ao trocar de canal; no iPhone a tela inteira já desliza
function entrarConversa() {
  const box = $('#messages');
  if (poucoMovimento() || document.documentElement.classList.contains('iphone')) return;
  box.getAnimations().filter(a => a.id === 'troca').forEach(a => a.cancel());
  box.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'ease-out', id: 'troca' });
}

function leaveChannelRoom() { clearTyping(); }

// ---------------- renderização de mensagens ----------------
function authorDisplay(msg) {
  if (msg.isBot) return { name: msg.botName || 'Bot', bot: true };
  return null;
}

// os formatos que o servidor deixa abrir na tela; SVG, HEIC e TIFF viram cartão para baixar
const ehFoto = (a) => /^image\/(png|jpeg|gif|webp)$/.test(a.type);
// Várias fotos na mesma mensagem viram um mosaico. "sobra" diz como a primeira linha se divide (3 por linha).
function attachmentsHtml(atts) {
  const fotos = atts.filter(ehFoto);
  if (fotos.length < 2) return `<div class="atts">${atts.map(attachmentHtml).join('')}</div>`;
  const outros = atts.filter(a => !ehFoto(a));
  return `<div class="fotos ${fotos.length === 4 ? 'quatro' : 'sobra' + fotos.length % 3}">${fotos.map(attachmentHtml).join('')}</div>${outros.length ? `<div class="atts">${outros.map(attachmentHtml).join('')}</div>` : ''}`;
}

function attachmentHtml(a) {
  const url = uploadUrl(a.id);
  const sp = a.isSpoiler ? 'spoiler-media' : '';
  if (ehFoto(a)) return `<div class="att-media ${sp}" ${a.isSpoiler ? 'data-spoiler' : ''}><img src="${esc(url)}" alt="${esc(a.name)}" loading="lazy" decoding="async" data-zoom /></div>`;
  if (a.type.startsWith('video/')) return `<div class="att-media ${sp}" ${a.isSpoiler ? 'data-spoiler' : ''}><video src="${esc(url)}" controls preload="metadata"></video></div>`;
  if (a.type.startsWith('audio/')) return `<div class="att-audio ${a.isVoice ? 'voice' : ''}">${icon(a.isVoice ? 'mic' : 'audio-lines', 16)}<audio src="${esc(url)}" controls preload="metadata"></audio></div>`;
  return `<a class="att-file" href="${esc(url)}" download="${esc(a.name)}" target="_blank" rel="noopener">${icon('file', 26)}<span><strong>${esc(a.name)}</strong><small>${fmtSize(a.size)}</small></span>${icon('download', 18)}</a>`;
}

function pollHtml(msg) {
  const p = msg.poll;
  const total = p.options.reduce((a, o) => a + o.votes.length, 0);
  const voters = new Set(p.options.flatMap(o => o.votes)).size;
  return `<div class="poll"><div class="poll-q">${icon('chart-column', 16)}<strong>${esc(p.question)}</strong></div>
    ${p.options.map(o => {
      const pct = total ? Math.round(o.votes.length * 100 / total) : 0;
      const mine = o.votes.includes(S.me.id);
      return `<button class="poll-opt ${mine ? 'mine' : ''}" data-mact="vote" data-opt="${esc(o.id)}"><i style="width:${pct}%"></i><span>${mine ? icon('check', 14) : ''}${esc(o.text)}</span><b>${pct}%</b></button>`;
    }).join('')}
    <div class="poll-foot muted small">${voters} voto${voters === 1 ? '' : 's'}${p.multi ? ' · várias respostas' : ''}</div></div>`;
}

function mentionsMe(msg) {
  if (!msg.content || msg.authorId === S.me.id) return false;
  return msg.content.includes(`<@${S.me.id}>`) || /(^|[^\w])@(everyone|here)\b/.test(msg.content) || (msg.replyTo && msg.replyTo.authorId === S.me.id);
}

function messageHtml(msg, prev, info) {
  if (msg.isSystem) {
    return `<div class="msg system" data-mid="${esc(msg.id)}"><div class="msg-gutter">${icon('sparkle', 16)}</div><div class="msg-body"><div class="msg-content">${renderMarkdown(msg.content, mdCtx())}</div><span class="msg-time">${fmtTime(msg.createdAt)}</span></div></div>`;
  }
  if (escondida(msg)) return `<div class="msg blocked" data-mid="${esc(msg.id)}"><div class="msg-gutter">${icon('ban', 16)}</div><div class="msg-body muted small">Mensagem de alguém que você bloqueou. <button class="link" data-mact="unhide">Mostrar</button></div></div>`;
  const grouped = prev && !prev.isSystem && prev.authorId === msg.authorId && prev.botName === msg.botName && !msg.replyTo && !msg.forwardedFrom &&
    msg.createdAt - prev.createdAt < 7 * 60000 && new Date(prev.createdAt).toDateString() === new Date(msg.createdAt).toDateString();
  const bot = authorDisplay(msg);
  const role = info?.kind === 'server' && !bot ? topRole(info.srv, msg.authorId) : null;
  const bubble = !bot && prof(msg.authorId).equipped?.bubble ? prof(msg.authorId).equipped.bubble : '';
  let ref = '';
  if (msg.replyTo) {
    const rName = msg.replyTo.botName || prof(msg.replyTo.authorId).displayName;
    // o servidor corta a citação em 120 letras: o spoiler pode ter ficado sem o fim
    const citada = semSpoiler(msg.replyTo.content), trecho = (msg.replyTo.content || '').length >= 120 ? citada.replace(/\|\|[\s\S]*$/, '▒▒▒▒') : citada;
    ref = `<div class="msg-ref" data-jump="${esc(msg.replyTo.id)}">${icon('reply', 13)}<b>${esc(rName)}</b><span>${esc(trecho || 'anexo')}</span></div>`;
  }
  if (msg.forwardedFrom) ref = `<div class="msg-ref fwd">${icon('forward', 13)}<span>Encaminhada · ${esc(msg.forwardedFrom.authorName)}</span></div>`;
  const head = grouped ? '' : `<div class="msg-head">
      ${bot ? `<span class="uname">${esc(bot.name)}</span><span class="bot-tag">${msg.isIA ? 'IA' : 'BOT'}</span>` : nameHtml(msg.authorId, { color: role?.color })}
      <span class="msg-time" title="${esc(FMT.completo.format(msg.createdAt))}">${esc(fmtStamp(msg.createdAt))}</span>
    </div>`;
  const reactions = Object.entries(msg.reactions || {}).map(([em, users]) =>
    `<button class="react ${users.includes(S.me.id) ? 'mine' : ''}" data-mact="react" data-emoji="${esc(em)}" title="${esc(users.slice(0, 5).map(u => prof(u).displayName).join(', ') + (users.length > 5 ? ` e mais ${users.length - 5}` : ''))}">${esc(em)}<b>${users.length}</b></button>`).join('');
  const thread = msg.thread?.length ? `<button class="thread-pill" data-mact="thread">${icon('messages-square', 14)}${msg.thread.length} resposta${msg.thread.length > 1 ? 's' : ''}<span class="muted">· ${esc(fmtStamp(msg.thread[msg.thread.length - 1].createdAt))}</span></button>` : '';
  const cartao = msg.combinado ? combinadoHtml(msg) : msg.jogo ? jogoHtml(msg) : ''; // o texto da mensagem é para apps que não conhecem o cartão
  const content = msg.content && !cartao ? `<div class="msg-content ${isEmojiOnly(msg.content) ? 'emoji-only' : ''}">${renderMarkdown(msg.content, mdCtx())}${msg.editedAt ? '<span class="edited">(editada)</span>' : ''}</div>` : '';
  const own = msg.authorId === S.me.id && !msg.isBot;
  const figurinha = figurinhaDe(msg.content);
  return `<div class="msg ${grouped ? 'grouped' : ''} ${figurinha ? 'com-figurinha' : ''} ${own ? 'own' : ''} ${msg.isIA ? 'ia' : ''} ${mentionsMe(msg) ? 'mentioned' : ''} ${msg.pinned ? 'pinned' : ''} ${bubble}" data-mid="${esc(msg.id)}">
    <div class="msg-gutter">${grouped ? `<span class="msg-time mini">${fmtTime(msg.createdAt)}</span>` : bot ? `<div class="avatar bot" style="--s:40px">${icon(Object.hasOwn(ICON_PATHS, msg.botIcon || '') ? msg.botIcon : 'sparkles', msg.botIcon ? 21 : 18)}</div>` : `<span data-user="${esc(msg.authorId)}">${avatarHtml(msg.authorId, 40)}</span>`}</div>
    <div class="msg-body">${ref}${head}${content}${msg.isIA ? botoesDaIA(msg.content) : ''}
      ${(msg.attachments || []).length ? attachmentsHtml(msg.attachments) : ''}
      ${msg.poll ? pollHtml(msg) : ''}${cartao}${msg.content && !cartao ? extractEmbeds(msg.content) : ''}
      ${reactions ? `<div class="reactions">${reactions}<button class="react add" data-mact="react-pick" title="Reagir">${icon('smile-plus', 15)}</button></div>` : ''}${thread}
    </div>
    <div class="msg-tools">
      ${chat.quickEmojis.map(em => `<button data-mact="react" data-emoji="${esc(em)}">${esc(em)}</button>`).join('')}
      <button data-mact="react-pick" title="Reagir">${icon('smile-plus', 17)}</button>
      <button data-mact="reply" title="Responder">${icon('reply', 17)}</button>
      ${own && !figurinha && !cartao ? `<button data-mact="edit" title="Editar">${icon('pencil', 16)}</button>` : ''}
      <button data-mact="more" title="Mais">${icon('ellipsis', 17)}</button>
    </div>
  </div>`;
}

// O Assistente cita "**Configurações > Aba > Ajuste**": vira botão que abre essa tela.
function botoesDaIA(texto) {
  const alvos = new Map();
  for (const [, aba, ajuste] of String(texto || '').matchAll(/\*\*Configurações > ([^*>]+?)(?: > ([^*>]+?))?\*\*/g)) {
    const tela = SETTINGS_TABS.find(([, nome]) => nome === aba.trim());
    if (!tela) continue;
    const item = ajuste && AJUSTES.find(([id, nome]) => id === tela[0] && nome === ajuste.trim());
    alvos.set(tela[0] + (item?.[1] || ''), `<button type="button" class="btn sm" data-intro="abrir" data-aba="${esc(tela[0])}" ${item ? `data-ajuste="${esc(item[1])}"` : ''}>Abrir ${esc(item ? item[1] : tela[1])}</button>`);
  }
  return alvos.size ? `<div class="row gap wrap" style="margin-top:8px">${[...alvos.values()].slice(0, 2).join('')}</div>` : '';
}

function mdCtx() {
  const info = channelContextInfo();
  return { profiles: S.profiles, pedir: pedirPerfil, channels: info?.srv?.channels || [], myId: S.me.id };
}

// Reação, tópico e fixar mudam a linha, mas não a mídia: refaz só o resto, para o áudio ou o vídeo não parar.
function atualizarNoLugar(node, made) {
  const t = document.createElement('template');
  t.innerHTML = node._html;
  const corpos = [t.content.firstElementChild, made, node].map(el => el?.querySelector(':scope > .msg-body'));
  if (corpos.includes(null) || corpos.includes(undefined)) return false;
  const [antes, novos, vivos] = corpos.map(c => [...c.querySelectorAll(':scope > .atts, :scope > .fotos, :scope > .embed')]);
  if (!vivos.length || vivos.length !== novos.length || antes.length !== novos.length || antes.some((x, i) => x.outerHTML !== novos[i].outerHTML)) return false;
  const passageiras = ['flash', 'chegou'].filter(c => node.classList.contains(c));
  node.className = made.className;
  node.classList.add(...passageiras);
  for (const sel of [':scope > .msg-gutter', ':scope > .msg-tools']) node.querySelector(sel)?.replaceWith(made.querySelector(sel));
  // mover um áudio na página já o faz parar: os blocos vivos ficam onde estão e o resto entra em volta deles
  const corpo = corpos[2];
  for (const c of [...corpo.childNodes]) if (!vivos.includes(c)) c.remove();
  let i = 0;
  for (const c of [...corpos[1].childNodes]) if (novos.includes(c)) i++; else corpo.insertBefore(c, vivos[i] || null);
  return true;
}

// Troca só o que mudou. Recriar a conversa inteira a cada mensagem ou mudança de status
// pesava em canais longos e parava áudio, vídeo e edição que estivessem abertos.
function paintRows(box, rows) {
  const old = new Map();
  for (const node of Array.from(box.children)) {
    if (node._key && !old.has(node._key)) old.set(node._key, node); else node.remove();
  }
  const foco = document.activeElement?.closest?.('[data-foco]'), linha = foco && box.contains(foco) && foco.closest('[data-mid]')?.dataset.mid;
  const fresh = [], nodes = rows.map(([key, html]) => {
    const node = old.get(key);
    if (node && (node._html === html || node.classList.contains('editing'))) { old.delete(key); return node; }
    const t = document.createElement('template');
    t.innerHTML = html;
    const made = t.content.firstElementChild;
    if (node?._html && atualizarNoLugar(node, made)) { node._html = html; old.delete(key); return node; }
    made._key = key;
    made._html = html;
    fresh.push(made);
    return made;
  });
  for (const node of old.values()) node.remove();
  let at = box.firstElementChild;
  for (const node of nodes) {
    if (node === at) at = at.nextElementSibling;
    else box.insertBefore(node, at);
  }
  // o cartão foi redesenhado com o teclado nele: o foco continua no mesmo botão
  if (linha && !foco.isConnected) box.querySelector(`[data-mid="${CSS.escape(linha)}"] [data-foco="${foco.dataset.foco}"]`)?.focus({ preventScroll: true });
  return fresh;
}

function renderMessages({ toBottom = false, keepAnchor = null } = {}) {
  const box = $('#messages');
  if (!S.activeChannelId) return;
  const cache = S.channelCache.get(S.activeChannelId);
  if (!cache) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const info = channelContextInfo();
  const rows = [!cache.hasMore ? ['intro', channelIntroHtml(info) || '<div></div>'] : ['older', `<div class="load-older">${icon('loader-circle', 18, 'spin')}</div>`]];
  let prev = null, prevDay = '';
  for (const m of cache.list) {
    const day = new Date(m.createdAt).toDateString();
    if (day !== prevDay) rows.push(['day ' + day, `<div class="day-sep"><span>${esc(fmtDay(m.createdAt))}</span></div>`]);
    if (m.id === chat.newMarkerId) rows.push(['novas', '<div class="new-sep"><span>Novas</span></div>']);
    rows.push([m.id, messageHtml(m, m.id === chat.newMarkerId ? null : prev, info)]);
    prev = escondida(m) ? null : m;
    if (cache.lacunas?.has(m.id) && m !== cache.list[cache.list.length - 1]) { rows.push(['lacuna ' + m.id, `<div class="load-older lacuna" data-depois="${esc(m.id)}">${icon('loader-circle', 18, 'spin')}</div>`]); prev = null; }
    prevDay = day;
  }
  for (const item of myOutbox().filter(i => i.channelId === S.activeChannelId && !i.chegou).sort((a, b) => a.createdAt - b.createdAt)) rows.push(['fila ' + item.nonce, pendenteHtml(item)]);
  const anchorTop = keepAnchor ? box.scrollHeight - box.scrollTop : null;
  const fresh = paintRows(box, rows);
  const ultima = cache.list.at(-1); // só a mensagem que acabou de chegar se anima, e uma vez só
  if (ultima && chat.animada !== ultima.id) {
    if (chat.animada && Date.now() - ultima.createdAt < 5000) { const linha = fresh.find(l => l.dataset?.mid === ultima.id); if (linha) { linha.classList.add('chegou'); setTimeout(() => linha.classList.remove('chegou'), 1000); } }
    chat.animada = ultima.id;
  }
  if (keepAnchor) { box.scrollTop = box.scrollHeight - anchorTop; chat.colado = false; }
  else if (toBottom && box.querySelector('.sup-pagina')) { box.scrollTop = 0; chat.colado = false; } // boas-vindas e regras se leem do começo
  else if (toBottom || nearBottom) { box.scrollTop = box.scrollHeight; chat.colado = true; } // o que carregar depois é com o ouvinte de "load"
  updateJumpButton();
}

const PERGUNTAS_DA_IA = ['Ninguém me ouve', 'Como mudo o tema?', 'Como mudo a minha foto?', 'Como crio um cargo?', 'Me conta uma piada'];
// servidor recém-criado, ainda sem mais ninguém: o que fazer agora
function passosDoServidor(srv) {
  if (srv.id === 'srv-geral' || srv.ownerId !== S.me.id || Object.keys(srv.members).length !== 1) return '';
  const passo = (acao, ic, titulo, texto) => `<button type="button" class="escolha" data-intro="${acao}">${icon(ic, 22)}<span><b>${titulo}</b><small>${texto}</small></span></button>`;
  return `<div class="escolhas" style="margin-top:12px">${passo('convidar', 'user-plus', 'Convidar pessoas', 'Mande o link para a sua turma')}
    ${srv.icon ? '' : passo('foto', 'image', 'Colocar uma foto', 'Ela aparece na lista de servidores')}
    ${currentList().length ? '' : passo('escrever', 'message-circle', 'Mandar a primeira mensagem', 'Quem entrar já encontra um recado')}</div>`;
}
function acaoDaIntro(btn) {
  const acao = btn.dataset.intro, campo = $('#composer-input'), info = channelContextInfo();
  if (acao === 'abrir') { openSettings(btn.dataset.aba); if (btn.dataset.ajuste) irParaAjuste(btn.dataset.aba, btn.dataset.ajuste); return; }
  if (acao === 'convidar') return inviteDialog(info.srv);
  if (acao === 'foto') return openServerSettings(info.srv.id);
  if (acao === 'escrever') return campo.focus();
  if (campo.value.trim() || composerLockReason()) return campo.focus();
  campo.value = acao === 'oi' ? traduzir('Oi! Tudo bem?') : btn.textContent.trim();
  if (acao === 'perguntar') return sendComposer();
  campo.dispatchEvent(new Event('input'));
  campo.focus();
}

function channelIntroHtml(info) {
  if (!info) return '';
  if (info.kind === 'dm') {
    const p = prof(info.other);
    return `<div class="chan-intro">${avatarHtml(info.other, 72)}<h2>${esc(p.displayName)}</h2><p class="muted">Início da sua conversa com ${esc(p.displayName)} <span class="id-chip">#${esc(info.other)}</span></p>${!currentList().length && S.me.friends.includes(info.other) && !composerLockReason() ? '<div><button type="button" class="btn" data-intro="oi">Mandar um oi</button></div>' : ''}</div>`;
  }
  const suporte = introSuporte(info);
  if (suporte) return suporte;
  if (info.group?.ia) return `<div class="chan-intro"><div class="intro-ico">${icon('sparkles', 30)}</div><h2>Assistente</h2>${avisoDaIA(info)}<div class="chips">${PERGUNTAS_DA_IA.map(p => `<button type="button" class="chip" data-intro="perguntar">${p}</button>`).join('')}</div></div>`;
  if (info.kind === 'group') return `<div class="chan-intro"><div class="intro-ico">${icon('users', 30)}</div><h2>${esc(info.group?.name || 'Grupo')}</h2><p class="muted">Começo do grupo.</p></div>`;
  return `<div class="chan-intro"><div class="intro-ico">${icon(channelIcon(info.ch), 30)}</div><h2>${esc(info.ch.name)}</h2><p class="muted">${esc(info.ch.topic || 'O canal começa aqui. Puxa uma cadeira.')}</p>${avisoDaIA(info)}${passosDoServidor(info.srv)}</div>`;
}

function updateJumpButton() {
  const box = $('#messages'), btn = $('#jump-latest');
  const falta = box.scrollHeight - box.scrollTop - box.clientHeight;
  if (falta < 60 && chat.abaixo) { chat.abaixo = 0; marcarLeitura(); }
  btn.classList.toggle('hidden', falta < 300 && !chat.abaixo);
  if (btn._abaixo !== chat.abaixo) {
    btn._abaixo = chat.abaixo;
    btn.classList.toggle('tem-novas', chat.abaixo > 0);
    btn.innerHTML = icon('arrow-down', 14) + (!chat.abaixo ? '<span>Ir para o fim</span>' : chat.abaixo === 1 ? '<span>1 mensagem nova</span>' : `<span>${chat.abaixo} mensagens novas</span>`);
  }
  // o aviso do topo some quando a faixa "Novas" aparece na tela
  if (chat.novas) {
    const faixa = box.querySelector('.new-sep');
    if (faixa && faixa.getBoundingClientRect().bottom > box.getBoundingClientRect().top) chat.novas = null;
  }
  const topo = $('#jump-unread'), novas = chat.novas;
  topo.classList.toggle('hidden', !novas);
  if (topo._novas === novas) return;
  topo._novas = novas;
  topo.innerHTML = !novas ? '' : `<button type="button" data-ir>${icon('arrow-up', 14)}<b>${novas.count === 1 ? '1 mensagem nova' : `${novas.count > 499 ? '500+' : novas.count} mensagens novas`}</b><span>Ir para a primeira</span></button><button type="button" data-dispensar title="Dispensar">${icon('x', 15)}</button>`;
  if (!novas) return;
  topo.querySelector('[data-ir]').onclick = () => { chat.novas = null; updateJumpButton(); scrollToMessage(novas.id); };
  topo.querySelector('[data-dispensar]').onclick = () => { chat.novas = null; updateJumpButton(); };
}

// ---------- até onde a pessoa leu (o servidor guarda, e vale para todos os aparelhos) ----------
// no celular a tela visível já basta: dentro do app o iPhone nem sempre diz que a página tem foco
const lendoAgora = () => !document.hidden && (document.hasFocus() || matchMedia('(pointer: coarse)').matches);
function marcarLeitura() {
  const ultima = currentList().at(-1);
  if (!ultima || !lendoAgora()) return;
  const channelId = S.activeChannelId;
  if (chat.leitura && chat.leitura.channelId !== channelId) enviarLeitura();
  chat.leitura ||= { channelId, timer: setTimeout(enviarLeitura, 1500) }; // numa conversa rápida vai um aviso só
  chat.leitura.ate = ultima.id;
  chat.marcaVista = true;
}
function enviarLeitura() {
  const l = chat.leitura;
  if (!l) return;
  clearTimeout(l.timer);
  chat.leitura = null;
  rpc('channel:read', { channelId: l.channelId, ate: l.ate }, { silent: true });
}
function onChannelRead({ channelIds }) { // leu em outro aparelho
  for (const id of channelIds) S.unread.delete(id);
  if (channelIds.includes(S.activeChannelId)) foraDaTela = 0;
  pintarTitulo();
  queueRender(renderLists);
}
function aoVoltarParaTela() {
  const box = $('#messages');
  if (S.ready && chat.fora && lendoAgora()) {
    if (chat.newMarkerId && !chat.novas) chat.novas = { id: chat.newMarkerId, count: chat.fora };
    chat.fora = 0;
    updateJumpButton(); // se a faixa "Novas" já está à vista, o aviso nem aparece
  }
  if (S.ready && S.activeChannelId && box.scrollHeight - box.scrollTop - box.clientHeight < 200) marcarLeitura();
}
window.addEventListener('focus', aoVoltarParaTela);
document.addEventListener('visibilitychange', aoVoltarParaTela);

async function loadOlder() {
  const cache = S.channelCache.get(S.activeChannelId);
  if (!cache || !cache.hasMore || chat.loadingOlder || !cache.list.length) return;
  chat.loadingOlder = true;
  const channelId = S.activeChannelId;
  const res = await rpc('channel:history', { channelId, before: cache.list[0].id }, { silent: true });
  chat.loadingOlder = false;
  if (S.activeChannelId !== channelId) return;
  if (!res.ok) return void setTimeout(() => { if ($('#messages').scrollTop < 120) loadOlder(); }, 2000); // parado no topo não há outra rolagem para tentar de novo
  cache.list = [...res.messages, ...cache.list];
  cache.hasMore = res.hasMore;
  renderMessages({ keepAnchor: true });
}

// Junta no canal um trecho vindo do servidor. "lacunas" guarda depois de quais mensagens ainda falta
// um pedaço da conversa (acontece ao pular para uma mensagem antiga).
function juntarTrecho(cache, trecho, temDepois) {
  if (!trecho.length) return;
  const byId = new Map(cache.list.map(m => [m.id, m]));
  const ultima = trecho[trecho.length - 1].id, falta = temDepois && !byId.has(ultima);
  for (const m of trecho) byId.set(m.id, m);
  cache.list = [...byId.values()].sort((a, b) =>
    (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id)));
  cache.lacunas ||= new Set();
  for (const m of trecho) if (m.id !== ultima) cache.lacunas.delete(m.id);
  if (falta) cache.lacunas.add(ultima);
}
// Chegando perto de uma lacuna, busca o que falta pelo lado de onde a pessoa vem.
async function preencherLacunas() {
  const channelId = S.activeChannelId, cache = S.channelCache.get(channelId);
  if (!cache?.lacunas?.size || chat.enchendo) return;
  const caixa = $('#messages').getBoundingClientRect();
  const el = $$('#messages .lacuna').find(x => { const r = x.getBoundingClientRect(); return r.bottom > caixa.top - 150 && r.top < caixa.bottom + 150; });
  if (!el) return;
  const depois = el.dataset.depois, deBaixo = chat.subindo;
  const proxima = cache.list[cache.list.findIndex(m => m.id === depois) + 1];
  if (!proxima) return;
  chat.enchendo = true;
  const res = await rpc('channel:history', deBaixo ? { channelId, before: proxima.id } : { channelId, after: depois }, { silent: true });
  chat.enchendo = false;
  if (S.activeChannelId !== channelId) return;
  if (!res.ok) return void setTimeout(preencherLacunas, 2000); // rolou rápido demais ou caiu a conexão
  if (!deBaixo || !res.messages.length) cache.lacunas.delete(depois);
  juntarTrecho(cache, res.messages, !deBaixo && res.hasMore);
  if (deBaixo && res.messages.some(m => m.id === depois)) cache.lacunas.delete(depois); // os dois lados se encontraram
  // segura a posição só se a lacuna ainda está acima do que a pessoa vê (ela pode ter passado enquanto carregava)
  renderMessages({ keepAnchor: deBaixo && el.isConnected && el.getBoundingClientRect().top < caixa.bottom });
}

async function scrollToMessage(id) {
  const channelId = S.activeChannelId;
  let el = $(`#messages [data-mid="${CSS.escape(id)}"]`);
  if (!el) {
    // A busca agora alcança mensagens antigas: traz uma janela ao redor dela e mistura
    // no cache do canal, mantendo a ordem por data/ID.
    const res = await rpc('message:context', { channelId, id }, { silent: true });
    if (res.ok) {
      const cache = S.channelCache.get(channelId);
      if (cache) {
        const primeira = cache.list[0]?.id;
        juntarTrecho(cache, res.messages, res.hasAfter);
        if (cache.list[0]?.id !== primeira) cache.hasMore = !!res.hasBefore;
      }
      renderMessages();
      el = $(`#messages [data-mid="${CSS.escape(id)}"]`);
    }
  }
  if (!el) return toast('Não foi possível abrir essa mensagem.', 'error');
  // longe demais a rolagem suave erra o lugar: as mensagens do caminho ainda não têm altura medida
  const box = $('#messages');
  const longe = Math.abs(el.getBoundingClientRect().top - box.getBoundingClientRect().top) > box.clientHeight * 2;
  chat.colado = false;
  el.scrollIntoView({ behavior: longe || poucoMovimento() ? 'auto' : 'smooth', block: 'center' });
  if (longe) requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1800);
}

// ---------------- eventos em tempo real ----------------
function onMessageNew({ channelId, serverId, message }) {
  const mine = message.authorId === S.me?.id && !message.isBot && !message.isSystem;
  const isActive = channelId === S.activeChannelId;
  for (const a of abrindo) if (a.channelId === channelId) a.list.push(message);
  if (isActive) {
    const cache = S.channelCache.get(channelId);
    if (cache && !cache.list.some(m => m.id === message.id)) {
      cache.list.push(message);
      const box = $('#messages');
      const near = box.scrollHeight - box.scrollTop - box.clientHeight < 200;
      if (mine) {
        chat.newMarkerId = null; chat.novas = null; chat.abaixo = chat.fora = 0;
        // a que estava saindo acabou de chegar: some da fila visível antes da resposta do envio
        const saiu = myOutbox().filter(i => i.channelId === channelId && !i.chegou && chat.sending.has(i.nonce) && i.content === String(message.content || '').replace(/@\u200b/g, '@') && (i.attachments?.length || 0) === (message.attachments?.length || 0))
          .sort((a, b) => a.createdAt - b.createdAt)[0];
        if (saiu) saiu.chegou = true;
      } else if (!escondida(message)) {
        const vendo = near && lendoAgora();
        if (!vendo && !chat.novas && (!chat.newMarkerId || chat.marcaVista)) { chat.newMarkerId = message.id; chat.marcaVista = false; chat.fora = 0; }
        if (!near) chat.abaixo++;
        else if (!vendo) chat.fora++;
      }
      // lendo o final, o começo da lista não precisa continuar na tela: ele volta ao rolar para cima
      if ((mine || near) && cache.list.length > OPEN_LIMIT) trimCache(cache, OPEN_LIMIT - 50);
      renderMessages({ toBottom: mine || near });
      if (mine || near) marcarLeitura();
    }
    // remove o "digitando" de quem acabou de mandar
    stopTypingOf(message.authorId);
  }
  if (mine) return;
  if (estaBloqueado(message.authorId)) return;
  const isDM = channelId.startsWith('dm:') || channelId.startsWith('gdm-');
  const mudo = canalSilenciado(channelId, serverId), direta = !!message.content?.includes(`<@${S.me.id}>`);
  const mention = mentionsMe(message) || channelId.startsWith('dm:');
  if (!isActive || !document.hasFocus()) {
    if (!isActive) {
      const u = S.unread.get(channelId) || { count: 0, mention: 0, direta: 0, serverId: serverId || null };
      u.count++;
      if (mention) u.mention++;
      if (direta) u.direta = (u.direta || 0) + 1;
      S.unread.set(channelId, u);
      queueRender(renderLists);
      pintarTitulo(); // com a janela escondida o redesenho espera, o título não
    } else if ((mudo ? direta : mention) && !lendoAgora()) contarForaDaTela();
    if (!mudo && (mention || isDM) && S.me.status !== 'dnd' && !message.isSystem) {
      audioEngine.playTone('mention');
      comPerfil(message.authorId).then(() => {
        const name = message.isBot ? message.botName : prof(message.authorId).displayName;
        desktopNotify(name, textoDoAviso(message), () => (channelId.startsWith('dm:') || channelId.startsWith('gdm-') || findChannel(channelId)) && openChannel(channelId));
      });
    }
  }
}

// aviso do sistema: sem spoiler, sem código de menção e sem os sinais de formatação
function textoDoAviso(message) {
  if (!message.content) return message.poll ? `Enquete: ${message.poll.question}`.slice(0, 140) : (message.attachments || []).some(a => a.isVoice) ? 'Enviou uma mensagem de voz' : 'Enviou um anexo';
  return semSpoiler(message.content).replace(/\*\*|__|~~|`+/g, '').replace(/<@(\d{1,9})>/g, (_, id) => '@' + prof(id).displayName).slice(0, 140);
}

function onMessageUpdated({ channelId, message }) {
  const achado = chat.searchResults.findIndex(m => m.id === message.id);
  if (achado >= 0) { chat.searchResults[achado] = message; desenharBusca(); }
  const cache = S.channelCache.get(channelId);
  if (!cache) return;
  const i = cache.list.findIndex(m => m.id === message.id);
  if (i < 0) return;
  const pinChanged = !!cache.list[i].pinned !== !!message.pinned;
  cache.list[i] = message;
  if (channelId !== S.activeChannelId) return;
  renderMessages();
  if (S.panel === 'thread' && chat.threadMsgId === message.id) renderSidePanel();
  if (pinChanged || message.pinned) { chat.pins = null; if (S.panel === 'pins') renderSidePanel(); }
}

function onMessageDeleted({ channelId, messageId }) {
  if (chat.searchResults.some(m => m.id === messageId)) { chat.searchResults = chat.searchResults.filter(m => m.id !== messageId); desenharBusca(); }
  const cache = S.channelCache.get(channelId);
  if (!cache) return;
  if (cache.lacunas?.delete(messageId)) { // a marca de "falta um pedaço" passa para a mensagem de cima
    const i = cache.list.findIndex(m => m.id === messageId);
    if (i > 0) cache.lacunas.add(cache.list[i - 1].id); else if (i === 0) cache.hasMore = true;
  }
  cache.list = cache.list.filter(m => m.id !== messageId);
  if (channelId === S.activeChannelId) {
    renderMessages();
    if (chat.pins?.list.some(m => m.id === messageId)) { chat.pins = null; if (S.panel === 'pins') renderSidePanel(); }
    if (chat.replyTo?.id === messageId) { chat.replyTo = null; renderReplyBar(); }
    if (chat.threadMsgId === messageId && S.panel === 'thread') { S.panel = null; renderSidePanel(); }
  }
}

// ---------------- digitando ----------------
function onTyping({ channelId, uid, on }) {
  if (channelId !== S.activeChannelId || uid === S.me.id || estaBloqueado(uid)) return;
  clearTimeout(S.typing.get(uid));
  if (on) S.typing.set(uid, setTimeout(() => { S.typing.delete(uid); renderTyping(); }, 6000));
  else S.typing.delete(uid);
  renderTyping();
}
function stopTypingOf(uid) { if (S.typing.has(uid)) { clearTimeout(S.typing.get(uid)); S.typing.delete(uid); renderTyping(); } }
function clearTyping() { for (const t of S.typing.values()) clearTimeout(t); S.typing.clear(); renderTyping(); }
function renderTyping() {
  const names = Array.from(S.typing.keys()).filter(u => !estaBloqueado(u)).map(u => `<b>${esc(u === '0' ? traduzir('Assistente') : prof(u).displayName)}</b>`); // só a IA digita como sistema
  $('#typing').innerHTML = !names.length ? '' : `<span class="dots"><i></i><i></i><i></i></span>${names.length > 3 ? 'Várias pessoas estão digitando…' : names.join(', ') + (names.length > 1 ? ' estão digitando…' : ' está digitando…')}`;
}

// ---------------- compositor ----------------
function composerLockReason() {
  const info = channelContextInfo();
  if (!info) return '';
  if (info.kind === 'server') {
    const srv = info.srv;
    if ((srv.timeouts?.[S.me.id] || 0) > Date.now()) return `Você está de castigo até ${fmtTime(srv.timeouts[S.me.id])}.`;
    if (!canI('SEND_MESSAGES', srv)) return 'Você não tem permissão para enviar mensagens neste canal.';
    if (faltaAceitarRegras(srv) && info.ch.type !== 'announcement') return 'Leia e aceite as regras para escrever aqui.';
    if (info.ch.type === 'announcement' && !canI('MANAGE_CHANNELS', srv)) return 'Só a moderação publica neste canal de anúncios.';
  }
  if (info.kind === 'dm' && prof(info.other).apagada) return 'Esta conta foi apagada. Você ainda pode ler a conversa.';
  if (info.kind === 'dm' && (S.me.blocked || []).includes(info.other)) return 'Você bloqueou esta pessoa.';
  return '';
}

function renderComposerState() {
  const info = channelContextInfo();
  const inp = $('#composer-input');
  if (!info) return;
  inp.placeholder = info.kind === 'dm' ? `Mensagem para ${prof(info.other).displayName}` : info.group?.ia ? 'Escreva para o Assistente' : info.kind === 'group' ? `Mensagem em ${info.group?.name || 'grupo'}` : `Mensagem em #${info.ch.name}`;
  const lock = composerLockReason();
  $('#composer').classList.toggle('hidden', !!lock);
  $('#composer-lock').classList.toggle('hidden', !lock);
  const podeDesbloquear = info.kind === 'dm' && !prof(info.other).apagada && estaBloqueado(info.other);
  $('#composer-lock').innerHTML = lock ? `${icon('lock', 16)}<span>${esc(lock)}</span>${info.kind === 'server' && info.ch.type !== 'announcement' && faltaAceitarRegras(info.srv) ? '<button type="button" class="btn primary sm" data-act="read-rules">Ler as regras</button>' : ''}${podeDesbloquear ? '<button type="button" class="btn sm" data-desbloquear>Desbloquear</button>' : ''}` : '';
  const btn = $('#composer-lock [data-desbloquear]');
  if (btn) btn.onclick = async () => {
    if (!estaBloqueado(info.other)) return; // o mesmo pedido bloqueia de novo
    btn.disabled = true;
    const r = await rpc('user:block', { id: info.other });
    if (r.ok) { toast('Desbloqueado.'); renderMessages(); } else btn.disabled = false;
  };
}

function autoGrow() {
  const t = $('#composer-input');
  if (!t.offsetParent) { t.style.height = ''; return; }
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 220) + 'px';
  t.style.overflowY = t.scrollHeight > 220 ? 'auto' : 'hidden';
}

function renderReplyBar() {
  const bar = $('#reply-bar');
  if (!chat.replyTo) { bar.classList.add('hidden'); return; }
  const m = chat.replyTo;
  bar.classList.remove('hidden');
  bar.innerHTML = `${icon('reply', 15)}<span>Respondendo a <b>${esc(m.isBot ? m.botName : prof(m.authorId).displayName)}</b></span><button class="ghost-icon xs" id="reply-cancel" title="Cancelar">${icon('x', 15)}</button>`;
  $('#reply-cancel').onclick = () => { chat.replyTo = null; renderReplyBar(); };
}

function startReply(msg) {
  chat.replyTo = msg;
  renderReplyBar();
  $('#composer-input').focus();
}

// comandos com barra
const SLASH = [
  { cmd: '/shrug', desc: 'Adiciona ¯\\_(ツ)_/¯', run: (t) => `${t} ¯\\_(ツ)_/¯`.trim() },
  { cmd: '/tableflip', desc: '(╯°□°)╯︵ ┻━┻', run: (t) => `${t} (╯°□°)╯︵ ┻━┻`.trim() },
  { cmd: '/unflip', desc: '┬─┬ ノ( ゜-゜ノ)', run: (t) => `${t} ┬─┬ ノ( ゜-゜ノ)`.trim() },
  { cmd: '/spoiler', desc: 'Esconde o texto como spoiler', run: (t) => `||${t}||` },
  { cmd: '/me', desc: 'Mensagem em itálico', run: (t) => `*${t}*` },
  { cmd: '/nick', desc: 'Muda seu nome de exibição', run: (t) => { if (t) rpc('profile:update', { displayName: t }).then(r => r.ok && toast('Nome atualizado.')); return null; } },
  { cmd: '/daily', desc: 'Pega a recompensa diária', run: () => { claimDaily(); return null; } },
  { cmd: '/roll', desc: 'Rola um dado (ex.: /roll 20)', run: (t) => { const n = Math.max(2, Math.min(1000, parseInt(t, 10) || 6)); return `🎲 rolou **${1 + Math.floor(Math.random() * n)}** (d${n})`; } },
  { cmd: '/coin', desc: 'Cara ou coroa', run: () => `🪙 deu **${Math.random() < 0.5 ? 'cara' : 'coroa'}**` }
];

async function sendComposer() {
  if (!S.activeChannelId) return;
  const inp = $('#composer-input');
  let text = inp.value.trim();
  const prevUploads = anexosDaqui().filter(u => !u.isVoice); // a voz sai sozinha quando termina de subir
  if (prevUploads.some(u => !u.id)) return toast('Conclua, reenvie ou remova os anexos antes de enviar.', 'error');
  const atts = prevUploads.map(u => ({ id: u.id, isSpoiler: u.isSpoiler }));
  if (text.startsWith('/')) {
    const [cmd, ...rest] = text.split(' ');
    const c = SLASH.find(s => s.cmd === cmd.toLowerCase());
    if (c) {
      const out = c.run(rest.join(' ').trim());
      if (out === null) { inp.value = ''; autoGrow(); saveDraft(S.activeChannelId, ''); return; }
      text = out;
    }
  }
  if (!text && !atts.length) return;
  text = comCodigos(text);
  const limit = S.me.limits.messageLength;
  if (text.length > limit) return toast(`Sua mensagem tem ${text.length} caracteres; o limite é ${limit}.`, 'error');
  const channelId = S.activeChannelId;
  const nonce = newNonce();
  const payload = { channelId, content: text, attachments: atts, replyToId: chat.replyTo?.id, clientNonce: nonce };
  const item = { nonce, uid: S.me.id, channelId, content: text, attachments: atts, replyToId: payload.replyToId, status: 'sending', createdAt: Date.now(), tentadoEm: Date.now() };
  chat.outbox[nonce] = item; chat.sending.add(nonce);
  saveOutbox(); renderOutboxBar();
  inp.value = '';
  autoGrow();
  saveDraft(channelId, '');
  const prevReply = chat.replyTo;
  chat.replyTo = null; chat.uploads = chat.uploads.filter(u => !prevUploads.includes(u));
  renderReplyBar(); renderAttachBar();
  renderMessages({ toBottom: true });
  rpc('typing', { channelId, on: false }, { silent: true });
  let res;
  try { res = await rpc('message:send', payload, { silent: true }); }
  catch (e) { res = { ok: false, error: String(e?.message || e) }; }
  chat.sending.delete(nonce);
  if (res.ok) {
    delete chat.outbox[nonce]; saveOutbox(); renderOutboxBar();
    prevUploads.forEach(dropPreview);
    pedirAvisos();
    return;
  }
  // Sem conexão: fica na fila com o MESMO nonce (o servidor ignora repetição) e sai quando voltar.
  if (isTransient(res.error)) {
    item.status = 'failed'; item.error = 'sem resposta do servidor';
    saveOutbox(); renderOutboxBar();
    return toast('Sem resposta do servidor. A mensagem ficou na fila e será enviada quando a conexão voltar.', 'error');
  }
  // Recusada (modo lento, permissão, silenciado…): o texto volta para o compositor, fora da fila.
  delete chat.outbox[nonce]; saveOutbox(); renderOutboxBar();
  const aqui = S.activeChannelId === channelId, devolve = aqui && !inp.value && !anexosDaqui().length;
  chat.uploads.push(...prevUploads);
  renderAttachBar();
  if (devolve) {
    inp.value = comNomes(text); autoGrow();
    chat.replyTo = prevReply; renderReplyBar();
  }
  if (devolve || !aqui) { if (text) chat.drafts[channelId] = text; saveDrafts(); }
  if (res.precisaAmizade) return oferecerAmizade(dmOther(channelId));
  toast(res.error || 'A mensagem não foi enviada.', 'error');
}

// Vai na hora, sem passar pelo campo de texto: o que estava sendo escrito continua lá.
function enviarFigurinha(id) {
  if (composerLockReason()) return toast(composerLockReason(), 'error');
  const replyToId = chat.replyTo?.id;
  chat.replyTo = null;
  renderReplyBar();
  return enviarPelaFila({ channelId: S.activeChannelId, content: `[figurinha:${id}]`, replyToId });
}

let typingSentAt = 0;
// alturas das barras de vidro: a conversa rola por baixo delas (visual.css, parte 10)
function medirBarras() {
  const b = $('#messages'), noFim = (chat.colado || b.scrollHeight - b.scrollTop - b.clientHeight < 4) && !b.querySelector('.msg.editing, .sup-pagina');
  const m = $('.main').style, call = $('.barra-call.dentro')?.offsetHeight || 0; // no celular, a barra da call fica logo abaixo do topo
  m.setProperty('--barra-topo', `${$('#topbar').offsetHeight + (parseFloat(getComputedStyle($('#topbar')).marginTop) || 0) + (call && call + 4)}px`);
  m.setProperty('--barra-escrever', `${$('.composer-area').offsetHeight}px`);
  if (noFim) b.scrollTop = b.scrollHeight;
}
function initComposer() {
  const inp = $('#composer-input');
  $('#composer').onsubmit = (e) => { e.preventDefault(); sendComposer(); };
  inp.addEventListener('input', () => {
    autoGrow();
    if (S.activeChannelId) saveDraft(S.activeChannelId, inp.value);
    if (S.activeChannelId && inp.value && Date.now() - typingSentAt > 3000) {
      typingSentAt = Date.now();
      rpc('typing', { channelId: S.activeChannelId, on: true }, { silent: true });
    }
    handleAutocomplete();
  });
  inp.addEventListener('keydown', (e) => {
    const ac = $('#autocomplete');
    if (!ac.classList.contains('hidden')) {
      const items = $$('.ac-item', ac);
      let sel = items.findIndex(i => i.classList.contains('sel'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((it, i) => it.classList.toggle('sel', i === sel));
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && items[sel]) { e.preventDefault(); items[sel].click(); return; }
      if (e.key === 'Escape') { ac.classList.add('hidden'); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendComposer(); }
    if (e.key === 'ArrowUp' && !inp.value) {
      const last = [...currentList()].reverse().find(m => m.authorId === S.me.id && !m.isSystem && !m.isBot && !figurinhaDe(m.content) && !ehCartao(m));
      if (last) { e.preventDefault(); startEdit(last.id); }
    }
    if (e.key === 'Escape' && chat.replyTo) { chat.replyTo = null; renderReplyBar(); }
  });
  inp.addEventListener('paste', (e) => {
    const files = Array.from(e.clipboardData?.files || []), texto = (e.clipboardData?.getData('text/plain') || '').trim();
    if (!files.length) return;
    // o Excel manda o texto das células e uma foto delas: vale o texto (alguns sistemas põem ali só o nome do arquivo)
    if (texto && files.every(f => f.type.startsWith('image/')) && !files.some(f => f.name === texto)) return;
    e.preventDefault();
    addFiles(files);
  });
  $('#file-input').onchange = (e) => { addFiles(Array.from(e.target.files)); e.target.value = ''; };
  const chatView = $('#view-chat');
  chatView.addEventListener('dragover', (e) => { e.preventDefault(); chatView.classList.add('drop'); });
  chatView.addEventListener('dragleave', (e) => { if (!chatView.contains(e.relatedTarget)) chatView.classList.remove('drop'); });
  chatView.addEventListener('drop', (e) => { e.preventDefault(); chatView.classList.remove('drop'); if (e.dataTransfer?.files?.length) addFiles(Array.from(e.dataTransfer.files)); });
  $('#btn-emoji').onclick = (e) => openEmojiPicker(e.currentTarget.getBoundingClientRect(), (em) => insertAtCursor(em), { aoFigurinha: enviarFigurinha });
  $('#btn-record').onclick = () => toggleVoiceRecording();
  $('#jump-latest').onclick = () => { const b = $('#messages'); chat.colado = true; b.scrollTop = b.scrollHeight; };
  // as barras são de vidro: a conversa passa por baixo delas, e o visual.css precisa saber a altura de cada uma
  const olharBarras = new ResizeObserver(medirBarras);
  olharBarras.observe($('#topbar'), { box: 'border-box' });
  olharBarras.observe($('.composer-area'), { box: 'border-box' });

  const box = $('#messages');
  let antes = 0;
  box.addEventListener('scroll', () => {
    // só quem rola para cima sai do fim: a conversa crescer por baixo não conta
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 60) chat.colado = true; else if (box.scrollTop < antes) chat.colado = false;
    if (box.scrollTop !== antes) chat.subindo = box.scrollTop < antes;
    antes = box.scrollTop;
    updateJumpButton();
    if (box.scrollTop < 120) loadOlder();
    preencherLacunas();
  });
  // foto ou vídeo que carrega depois empurra a conversa: quem está no fim continua no fim
  const segurarNoFim = () => { if (chat.colado && !box.querySelector('.msg.editing, .sup-pagina')) box.scrollTop = box.scrollHeight; };
  new ResizeObserver(segurarNoFim).observe(box); // um aviso em cima ou o teclado também mudam a altura
  box.addEventListener('load', segurarNoFim, true);
  box.addEventListener('loadedmetadata', segurarNoFim, true);
  box.addEventListener('click', onMessagesClick);
  box.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.msg[data-mid]');
    if (!row || e.target.closest('a') || e.target.closest('.msg.editing')) return;
    e.preventDefault();
    const reacao = e.target.closest('.react[data-emoji]'), msg = reacao && msgById(row.dataset.mid);
    if (msg) return quemReagiu(msg, reacao.dataset.emoji);
    messageMenu(row.dataset.mid, e.clientX, e.clientY);
  });
}

function insertAtCursor(text) {
  const inp = $('#composer-input');
  const s = inp.selectionStart ?? inp.value.length, en = inp.selectionEnd ?? inp.value.length;
  inp.value = inp.value.slice(0, s) + text + inp.value.slice(en);
  inp.selectionStart = inp.selectionEnd = s + text.length;
  inp.focus();
  autoGrow();
  saveDraft(S.activeChannelId, inp.value);
}

function handleAutocomplete() {
  const inp = $('#composer-input');
  const ac = $('#autocomplete');
  const before = inp.value.slice(0, inp.selectionStart);
  const word = before.split(/\s/).pop();
  let items = [];
  if (/^\/\w*$/.test(before)) {
    items = SLASH.filter(c => c.cmd.startsWith(before.toLowerCase())).map(c => ({ html: `<b>${esc(c.cmd)}</b><small>${esc(c.desc)}</small>`, insert: c.cmd + ' ', whole: true }));
  } else if (/^@\S*$/.test(word)) {
    const q = semAcento(word.slice(1));
    const info = channelContextInfo();
    let pool = info?.kind === 'server' ? Object.keys(info.srv.members) : info?.kind === 'dm' ? [S.me.id, info.other] : info?.group?.members || [];
    items = pool.filter(id => semAcento(prof(id).displayName).includes(q) || id.startsWith(q)).slice(0, 8)
      .map(id => ({ html: `${avatarHtml(id, 22)}<b>${esc(prof(id).displayName)}</b><small>#${esc(id)}</small>`, marca: ['@', prof(id).displayName, id] }));
    if (info?.kind === 'server' && canI('MENTION_EVERYONE', info.srv)) ['everyone', 'here'].filter(w => w.startsWith(q)).forEach(w => items.push({ html: `<b>@${w}</b><small>${w === 'everyone' ? 'Todos do servidor' : 'Quem está online'}</small>`, insert: `@${w} ` }));
  } else if (/^#\S*$/.test(word) && word.length > 1) {
    const info = channelContextInfo();
    const q = semAcento(word.slice(1));
    if (info?.kind === 'server') items = info.srv.channels.filter(c => c.type !== 'voice' && semAcento(c.name).includes(q)).slice(0, 8).map(c => ({ html: `${icon(channelIcon(c), 15)}<b>${esc(c.name)}</b>`, marca: ['#', c.name, c.id] }));
  } else if (/^:\p{L}{2,}$/u.test(word)) {
    items = buscarEmojis(word.slice(1)).slice(0, 8).map(em => ({ html: `<b>${esc(em)}</b><small>${esc(word)}</small>`, insert: em + ' ', emoji: em }));
  }
  if (!items.length) items = sugestoesDeBots(before);
  if (!items.length) { ac.classList.add('hidden'); return; }
  ac.innerHTML = items.map((it, i) => `<button type="button" class="ac-item ${i === 0 ? 'sel' : ''}" data-i="${i}">${it.html}</button>`).join('');
  ac.classList.remove('hidden');
  $$('.ac-item', ac).forEach(b => b.onmousedown = (e) => {
    e.preventDefault();
    const it = items[Number(b.dataset.i)];
    const pos = inp.selectionStart;
    const start = it.whole ? 0 : pos - word.length;
    const novo = it.marca ? marcar(...it.marca) + ' ' : it.insert;
    if (it.emoji) lembrarEmoji(it.emoji);
    inp.value = inp.value.slice(0, start) + novo + inp.value.slice(pos);
    inp.selectionStart = inp.selectionEnd = start + novo.length;
    ac.classList.add('hidden');
    inp.focus();
    autoGrow();
    saveDraft(S.activeChannelId, inp.value);
  });
  $$('.ac-item', ac).forEach(b => b.onclick = (e) => b.onmousedown(e));
}

// ---------------- anexos ----------------
// cada anexo é da conversa em que foi escolhido: trocar de canal não o leva junto
const anexosDaqui = () => chat.uploads.filter(u => u.channelId === S.activeChannelId);
function addFiles(files) {
  if (!S.activeChannelId) return;
  if (composerLockReason()) return toast(composerLockReason(), 'error');
  const limitMB = S.me.fileLimitMB || S.fileLimitMB;
  const limit = limitMB * 1024 * 1024;
  for (const f of files) {
    if (anexosDaqui().length >= 10) { toast('No máximo 10 anexos por mensagem.', 'error'); break; }
    if (f.size > limit) { toast(`"${f.name}" tem ${fmtSize(f.size)}. O limite é ${fmtLimit(limitMB)} por arquivo no seu plano.`, 'error'); continue; }
    if (f.size === 0) { toast(`"${f.name}" está vazio.`, 'error'); continue; }
    startUpload(f);
  }
}

function dropPreview(up) { if (up?.preview) { URL.revokeObjectURL(up.preview); up.preview = ''; } }

function startUpload(file, extra = {}) {
  const up = {
    key: Math.random().toString(36).slice(2), file,
    name: file.name || 'arquivo', size: file.size, type: file.type || 'application/octet-stream',
    progress: 0, id: null, isSpoiler: false, error: null, cancelled: false,
    preview: extra.preview || (ehFoto(file) ? URL.createObjectURL(file) : ''),
    lastProgress: Date.now(), watchdog: null, channelId: S.activeChannelId, ...extra
  };
  chat.uploads.push(up);
  renderAttachBar();
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    up.xhr = xhr;
    const stopWatchdog = () => { clearInterval(up.watchdog); up.watchdog = null; };
    up.watchdog = setInterval(() => {
      if (!up.xhr || Date.now() - up.lastProgress < 90000) return;
      up.stalled = true; // o abort avisa a pessoa e oferece tentar de novo
      up.xhr.abort();
    }, 5000);
    xhr.open('POST', `${S.serverUrl}/api/upload?name=${encodeURIComponent(up.name)}&type=${encodeURIComponent(up.type)}`);
    xhr.setRequestHeader('Authorization', `Bearer ${S.token}`);
    xhr.setRequestHeader('Idempotency-Key', up.key);
    xhr.upload.onprogress = (e) => {
      up.lastProgress = Date.now();
      if (e.lengthComputable) { up.progress = e.loaded / e.total; updateUploadProgress(up); }
    };
    // definitivo: o servidor não aceita este arquivo, e mandar outra vez daria no mesmo
    const failed = (msg, definitivo = false) => {
      stopWatchdog();
      up.error = msg;
      up.semVolta = definitivo;
      toast(!definitivo ? `${up.name}: ${msg} Use o botão ↻ para tentar de novo.` : up.isVoice ? msg : `${up.name}: ${msg} Remova o anexo para enviar a mensagem.`, 'error');
      renderAttachBar();
      resolve(up);
    };
    xhr.onload = () => {
      stopWatchdog();
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status === 200 && data.id) {
        up.id = data.id; up.progress = 1; up.error = null;
        if (up.isVoice) { // vai para o canal onde foi gravada, mesmo que a pessoa já tenha mudado de conversa
          chat.uploads = chat.uploads.filter(u => u !== up);
          enviarPelaFila({ channelId: up.channelId, attachments: [{ id: up.id, isVoice: true }] }, { guardar: true });
        }
      } else failed(data.error || 'Falha no envio.', [400, 403, 413].includes(xhr.status));
      renderAttachBar();
      resolve(up);
    };
    xhr.onerror = () => failed('Falha na conexão.');
    xhr.onabort = () => { if (up.cancelled) { stopWatchdog(); resolve(up); } else failed(up.stalled ? 'O envio travou.' : 'Envio cancelado.'); };
    xhr.send(file);
  });
}

function retryUpload(up) {
  if (!up?.file) return toast('Escolha o arquivo novamente.', 'error');
  if (up.preview) up = { ...up, old: up };
  chat.uploads = chat.uploads.filter(u => u !== (up.old || up));
  return startUpload(up.file, { key: up.key, name: up.name, type: up.type, isSpoiler: up.isSpoiler, preview: up.preview, channelId: up.channelId, isVoice: up.isVoice });
}

function updateUploadProgress(up) {
  const bar = $(`#attach-bar [data-up="${up.key}"] .up-progress i`);
  if (bar) bar.style.width = `${Math.round(up.progress * 100)}%`;
}

function renderAttachBar() {
  const bar = $('#attach-bar'), daqui = anexosDaqui();
  bar.classList.toggle('hidden', !daqui.length);
  bar.innerHTML = daqui.map(u => `<div class="up-card ${u.isSpoiler ? 'spoiler' : ''}" data-up="${u.key}">
      ${u.preview ? `<img src="${esc(u.preview)}" alt="" />` : `<div class="up-ico">${icon(u.type.startsWith('audio/') ? 'audio-lines' : u.type.startsWith('video/') ? 'film' : 'file', 26)}</div>`}
      <span class="up-name">${esc(u.name)}</span><small>${fmtSize(u.size)}</small>
      ${u.id ? '' : '<div class="up-progress"><i style="width:' + Math.round(u.progress * 100) + '%"></i></div>'}
      ${u.error ? `<small class="up-error">${esc(u.error)}</small>${u.semVolta ? '' : '<button class="btn xs" data-up-retry title="Tentar de novo">↻ Tentar de novo</button>'}` : ''}
      <div class="up-actions"><button class="ghost-icon xs" data-up-spoiler title="Marcar como spoiler">${icon(u.isSpoiler ? 'eye-off' : 'eye', 15)}</button><button class="ghost-icon xs" data-up-remove title="Remover">${icon('trash-2', 15)}</button></div>
    </div>`).join('');
  $$('.up-card', bar).forEach(card => {
    const up = chat.uploads.find(u => u.key === card.dataset.up);
    card.querySelector('[data-up-spoiler]').onclick = () => { up.isSpoiler = !up.isSpoiler; renderAttachBar(); };
    card.querySelector('[data-up-remove]').onclick = () => { up.cancelled = true; clearInterval(up.watchdog); up.xhr?.abort(); dropPreview(up); chat.uploads = chat.uploads.filter(u => u !== up); renderAttachBar(); };
    card.querySelector('[data-up-retry]')?.addEventListener('click', () => retryUpload(up));
  });
}

// mensagem de voz
async function toggleVoiceRecording() {
  const btn = $('#btn-record');
  if (chat.recorder) { if (chat.recorder.state !== 'inactive') chat.recorder.stop(); return; }
  if (composerLockReason()) return toast(composerLockReason(), 'error');
  if (chat.abrindoMic) return;
  chat.abrindoMic = true;
  const channelId = S.activeChannelId;
  let stream, rec;
  const soltar = () => stream.getTracks().forEach(t => t.stop());
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { return toast('Não foi possível usar o microfone.', 'error'); }
  finally { chat.abrindoMic = false; }
  if (S.activeChannelId !== channelId) return soltar(); // trocou de conversa antes de o microfone abrir
  try {
    rec = new MediaRecorder(stream, MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? { mimeType: 'audio/webm;codecs=opus' } : {});
    rec.start(250);
  } catch { soltar(); return toast('Não foi possível usar o microfone.', 'error'); }
  const chunks = [], ehIphone = document.documentElement.classList.contains('iphone');
  const parar = () => { if (rec.state !== 'inactive') rec.stop(); };
  const mime = (rec.mimeType || 'audio/webm').split(';')[0]; // o Safari grava em mp4
  chat.recorder = rec;
  const started = Date.now();
  if (ehIphone) btn.classList.add('recording');
  else btn.style.cssText = 'background:var(--solid-danger);color:#fff'; // o tempo aparece na barra, não em cima do botão
  const barra = ehIphone ? null : barraDeGravacao(rec, parar);
  const timer = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    if (ehIphone) btn.dataset.time = s + 's';
    else barra.querySelector('[data-tempo]').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (s >= 120) parar();
  }, 250);
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    clearInterval(timer);
    soltar();
    btn.style.cssText = '';
    chat.recorder = null;
    btn.classList.remove('recording');
    delete btn.dataset.time;
    if (rec.descartar) return;
    if (Date.now() - started < 700) return toast('A gravação ficou curta demais.', 'error');
    const blob = new Blob(chunks, { type: mime });
    if (blob.size > (S.me.fileLimitMB || 500) * 1024 * 1024) return toast('A gravação ficou grande demais.', 'error');
    const file = new File([blob], `mensagem-de-voz.${mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'}`, { type: mime });
    startUpload(file, { isVoice: true, channelId }); // ao terminar de subir, vai pela fila
  };
}
// No PC: tempo, descartar e enviar, encaixados em cima do campo. O iPhone tem a barra dele.
function barraDeGravacao(rec, parar) {
  const barra = document.createElement('div');
  barra.className = 'reply-bar gravando';
  barra.innerHTML = `<button type="button" class="ghost-icon" title="Descartar gravação" aria-label="Descartar gravação">${icon('trash-2', 17)}</button>
    <span><span>Gravando</span> <b data-tempo style="font-variant-numeric:tabular-nums">0:00</b> / 2:00</span><button type="button" class="btn primary sm">Enviar</button>`;
  $('#composer').before(barra);
  const [lixo, enviar] = barra.querySelectorAll('button');
  const descartar = () => { rec.descartar = true; parar(); };
  const tecla = (e) => {
    if (e.key !== 'Escape' || modalStack.length || openMenuEl || popEl || e.target.closest?.('.edit-box')) return;
    e.stopPropagation();
    descartar();
  };
  lixo.onclick = descartar;
  enviar.onclick = parar;
  document.addEventListener('keydown', tecla, true);
  rec.addEventListener('stop', () => { barra.remove(); document.removeEventListener('keydown', tecla, true); }, { once: true });
  return barra;
}

function pollDialog() {
  if (composerLockReason()) return toast(composerLockReason(), 'error');
  const channelId = S.activeChannelId, clientNonce = newNonce(); // o mesmo em cada tentativa: a enquete nunca sai repetida
  openModal({
    title: 'Nova enquete', size: 'sm',
    body: `<label class="field"><span>Pergunta</span><input id="poll-q" maxlength="200" placeholder="Qual jogo hoje?" /></label>
      <div class="field"><span>Opções</span><div id="poll-opts" class="stack">${[1, 2, 3].map(i => `<input class="poll-o" maxlength="80" placeholder="Opção ${i}${i > 2 ? ' (opcional)' : ''}" />`).join('')}</div>
      <button class="link" id="poll-add" type="button">${icon('plus', 14)} Adicionar opção</button></div>
      <label class="check"><input type="checkbox" id="poll-multi" /> Permitir mais de uma resposta</label>`,
    onMount: (m) => {
      m.el.querySelector('#poll-add').onclick = () => {
        const box = m.el.querySelector('#poll-opts');
        if (box.children.length >= 6) return toast('No máximo 6 opções.', 'error');
        box.insertAdjacentHTML('beforeend', `<input class="poll-o" maxlength="80" placeholder="Opção ${box.children.length + 1} (opcional)" />`);
      };
    },
    actions: [{ label: 'Cancelar' }, {
      label: 'Publicar enquete', kind: 'primary', fn: async (m) => {
        const options = $$('.poll-o', m.el).map(i => i.value.trim()).filter(Boolean);
        const res = await rpc('message:send', { channelId, clientNonce, content: '', poll: { question: m.el.querySelector('#poll-q').value, options, multi: m.el.querySelector('#poll-multi').checked } });
        return res.ok;
      }
    }]
  });
}

// ---------------- ações nas mensagens ----------------
function msgById(id) { return currentList().find(m => m.id === id); }

function onMessagesClick(e) {
  const alvo = e.target, segurar = () => { e.preventDefault(); e.stopPropagation(); };
  // primeiro toque num spoiler só mostra: não abre o link nem o perfil que está dentro dele
  const tapado = alvo.closest('.spoiler:not(.revealed)');
  if (tapado && alvo.closest('a, .mention, .channel-ref')) { segurar(); return tapado.classList.add('revealed'); }
  const link = alvo.closest('a[data-destino]');
  if (link) {
    segurar();
    return confirmDialog('Abrir outro site?', `O link leva para ${link.hostname}.`, { ok: 'Abrir' }).then(sim => { if (sim) window.open(link.href, '_blank', 'noopener,noreferrer'); });
  }
  const intro = alvo.closest('[data-intro]');
  if (intro) return acaoDaIntro(intro);
  const daFila = alvo.closest('[data-fila]');
  if (daFila) return acaoDaFila(daFila);
  const jump = e.target.closest('[data-jump]');
  if (jump) return scrollToMessage(jump.dataset.jump);
  const btn = e.target.closest('[data-mact]');
  if (!btn) return;
  const row = btn.closest('.msg[data-mid]');
  const msg = row && msgById(row.dataset.mid);
  if (!msg) return;
  const act = btn.dataset.mact;
  if (act === 'react') return reactTo(msg, btn.dataset.emoji);
  if (act === 'react-pick') return openEmojiPicker(btn.getBoundingClientRect(), (em) => reactTo(msg, em));
  if (act === 'reply') return startReply(msg);
  if (act === 'edit') return startEdit(msg.id);
  if (act === 'more') { const r = btn.getBoundingClientRect(); return messageMenu(msg.id, r.left - 200, r.bottom + 4); }
  if (act === 'thread') return openThread(msg.id);
  if (act === 'vote') return rpc('poll:vote', { channelId: S.activeChannelId, messageId: msg.id, optionId: btn.dataset.opt });
  if (act.startsWith('comb-')) return acaoDoCombinado(act, btn, msg);
  if (act.startsWith('jogo-')) return acaoDoJogo(act, btn, msg);
  if (act === 'unhide') { chat.revealed.add(msg.id); renderMessages(); }
}

function reactTo(msg, emoji) {
  lembrarEmoji(emoji);
  rpc('message:react', { channelId: S.activeChannelId, messageId: msg.id, emoji });
}

// quem reagiu, com os emojis em cima e as pessoas embaixo
async function quemReagiu(msg, emoji) {
  const lista = Object.entries(msg.reactions || {}).filter(([, ids]) => ids.length);
  if (!lista.length) return;
  await Promise.all(lista.flatMap(([, ids]) => ids).map(comPerfil));
  if (!lista.some(([em]) => em === emoji)) emoji = lista[0][0];
  const m = openModal({ title: 'Reações', size: 'sm', body: '<div class="chips"></div><div data-pessoas></div>' });
  const desenhar = () => {
    m.el.querySelector('.chips').innerHTML = lista.map(([em, ids]) => `<button type="button" class="chip ${em === emoji ? 'active' : ''}" aria-pressed="${em === emoji}" data-emoji="${esc(em)}">${esc(em)} ${ids.length}</button>`).join('');
    m.el.querySelector('[data-pessoas]').innerHTML = lista.find(([em]) => em === emoji)[1].map(uid => estaBloqueado(uid) ? '<div class="comb-pessoa muted">Alguém que você bloqueou</div>'
      : `<button type="button" class="comb-pessoa" style="width:100%;text-align:start" data-ver="${esc(uid)}">${avatarHtml(uid, 36)}<b data-nt>${esc(prof(uid).displayName)}</b></button>`).join('');
    m.el.querySelectorAll('[data-emoji]').forEach(b => b.onclick = () => { emoji = b.dataset.emoji; desenhar(); });
    m.el.querySelectorAll('[data-ver]').forEach(b => b.onclick = (e) => { e.stopPropagation(); const r = b.getBoundingClientRect(); m.close(); openProfilePopover(b.dataset.ver, r); });
  };
  desenhar();
}

function startEdit(id) {
  const msg = msgById(id);
  const row = $(`#messages [data-mid="${CSS.escape(id)}"]`);
  if (!msg || !row || row.classList.contains('editing')) return;
  row.classList.add('editing');
  row._html = null; // ao terminar, a linha é redesenhada mesmo que o texto não tenha mudado
  let content = row.querySelector('.msg-content');
  if (!content) { row.querySelector('.atts, .poll, .msg-body > :last-child').insertAdjacentHTML('beforebegin', '<div class="msg-content"></div>'); content = row.querySelector('.msg-content'); }
  content.className = 'msg-content';
  content.innerHTML = '<textarea class="edit-box" rows="1" enterkeyhint="done"></textarea>';
  content.insertAdjacentHTML('afterend', `<div class="edit-acoes"><button type="button" class="btn sm primary">Salvar</button><button type="button" class="btn sm">Cancelar</button><span class="edit-hint muted small">Enter para salvar · Esc para cancelar</span></div>`);
  const ta = content.querySelector('textarea'), [btnSalvar, btnCancelar] = content.nextElementSibling.querySelectorAll('button');
  ta.value = comNomes(msg.content);
  const grow = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  grow();
  ta.focus();
  ta.selectionStart = ta.selectionEnd = ta.value.length;
  content.nextElementSibling.scrollIntoView({ block: 'nearest' }); // na última mensagem os botões nasciam fora da tela
  ta.oninput = grow;
  const channelId = S.activeChannelId;
  const sair = () => {
    row.classList.remove('editing');
    renderMessages();
    if (!matchMedia('(pointer: coarse)').matches) $('#composer-input').focus();
  };
  // só sai da edição quando deu certo: se o servidor recusar, o texto continua no campo
  const salvar = async () => {
    const v = comCodigos(ta.value.trim()), limite = S.me.limits.messageLength;
    if (v === msg.content) return sair();
    if (v.length > limite) return toast(`Sua mensagem tem ${v.length} caracteres; o limite é ${limite}.`, 'error');
    if (!v && !msg.attachments?.length) {
      if (!await confirmDialog('Apagar mensagem', 'A mensagem ficou vazia. Quer apagá-la?', { ok: 'Apagar', danger: true })) return ta.focus();
      rpc('message:delete', { channelId, messageId: msg.id });
      return sair();
    }
    btnSalvar.disabled = true;
    const r = await rpc('message:edit', { channelId, messageId: msg.id, content: v });
    btnSalvar.disabled = false;
    if (r.ok) sair();
  };
  btnSalvar.onclick = salvar;
  btnCancelar.onclick = sair;
  ta.onkeydown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); sair(); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!btnSalvar.disabled) salvar(); }
  };
}

async function deleteMessage(msg, skipConfirm = false) {
  if (!skipConfirm && !(await confirmDialog('Apagar mensagem', 'Esta mensagem será apagada para todo mundo.', { ok: 'Apagar', danger: true }))) return;
  rpc('message:delete', { channelId: S.activeChannelId, messageId: msg.id });
}

function messageMenu(id, x, y) {
  const msg = msgById(id);
  if (!msg) return;
  const info = channelContextInfo();
  const mine = msg.authorId === S.me.id && !msg.isBot && !msg.isSystem;
  const canManage = info?.kind === 'server' ? canI('MANAGE_MESSAGES', info.srv) : true;
  const texto = msg.content && !figurinhaDe(msg.content);
  openMenu(x, y, [
    { label: 'Reagir', icon: 'smile-plus', fn: () => openEmojiPicker({ left: x, right: x, top: y, bottom: y }, (em) => reactTo(msg, em)) },
    Object.keys(msg.reactions || {}).length > 0 && { label: 'Ver reações', icon: 'smile', fn: () => quemReagiu(msg) },
    !msg.isSystem && { label: 'Responder', icon: 'reply', fn: () => startReply(msg) },
    !msg.isSystem && { label: 'Abrir tópico', icon: 'messages-square', fn: () => openThread(msg.id) },
    !msg.isSystem && { label: 'Encaminhar', icon: 'forward', fn: () => forwardDialog(msg) },
    canManage && !msg.isSystem && { label: msg.pinned ? 'Desafixar' : 'Fixar', icon: 'pin', fn: () => rpc('message:pin', { channelId: S.activeChannelId, messageId: msg.id }) },
    mine && (texto || !msg.content) && !ehCartao(msg) && { label: 'Editar', icon: 'pencil', fn: () => startEdit(msg.id) },
    ...menuDoCartao(msg),
    '-',
    texto && { label: 'Copiar texto', icon: 'copy', fn: () => copyText(msg.content, 'Texto copiado.') },
    texto && { label: 'Ler em voz alta', icon: 'volume-2', fn: () => { const u = new SpeechSynthesisUtterance(msg.content.replace(/<@(\d+)>/g, (_, i) => prof(i).displayName)); u.lang = 'pt-BR'; speechSynthesis.speak(u); } },
    !mine && !msg.isSystem && !msg.isBot && { label: 'Denunciar', icon: 'flag', danger: true, fn: () => reportDialog(msg.authorId, msg) },
    (mine || (canManage && info?.kind === 'server')) && !msg.isSystem && { label: 'Apagar', icon: 'trash-2', danger: true, hint: 'Shift', fn: (e) => deleteMessage(msg, e?.shiftKey) }
  ]);
}

function forwardDialog(msg) {
  const targets = [];
  for (const s of S.servers) for (const c of s.channels) if (c.type !== 'voice') targets.push({ id: c.id, label: `#${c.name}`, sub: s.name, ic: channelIcon(c) });
  for (const g of S.groups) targets.push({ id: g.id, label: g.name, sub: 'grupo', ic: 'users' });
  for (const f of S.me.friends) targets.push({ id: dmChannelId(f), label: prof(f).displayName, sub: `#${f}`, ic: 'at-sign' });
  const m = openModal({
    title: 'Encaminhar mensagem', size: 'sm',
    body: `<input id="fw-q" placeholder="Buscar destino" /><div id="fw-list" class="pick-list"></div>`,
    onMount: (m) => {
      const draw = (q = '') => {
        m.el.querySelector('#fw-list').innerHTML = targets.filter(t => (t.label + t.sub).toLowerCase().includes(q.toLowerCase())).slice(0, 40)
          .map(t => `<button class="pick-item" data-id="${esc(t.id)}">${icon(t.ic, 16)}<span>${esc(t.label)}</span><small>${esc(t.sub)}</small></button>`).join('');
        m.el.querySelectorAll('.pick-item').forEach(b => b.onclick = async () => {
          const res = await rpc('message:forward', { fromChannelId: S.activeChannelId, messageId: msg.id, toChannelId: b.dataset.id });
          if (res.ok) m.close();
        });
      };
      m.el.querySelector('#fw-q').oninput = (e) => draw(e.target.value);
      draw();
    }
  });
}

function reportDialog(targetId, msg = null) {
  openModal({
    title: `Denunciar ${prof(targetId).displayName}`, size: 'sm',
    body: `${msg ? `<blockquote class="quote-box">${esc((semMarca(msg.content) || 'anexo').slice(0, 200))}</blockquote>` : ''}
      <label class="field"><span>Motivo</span><select id="rep-cat"><option>Assédio ou ofensa</option><option>Spam ou golpe</option><option>Conteúdo impróprio</option><option>Trapaça em jogo</option><option>Outro</option></select></label>
      <label class="field"><span>Detalhes (opcional)</span><textarea id="rep-reason" rows="3" maxlength="500"></textarea></label>`,
    actions: [{ label: 'Cancelar' }, {
      label: 'Enviar denúncia', kind: 'danger', fn: async (m) => (await rpc('report:submit', {
        targetId, channelId: S.activeChannelId, messageId: msg?.id, serverId: S.activeServerId,
        category: m.el.querySelector('#rep-cat').value, reason: m.el.querySelector('#rep-reason').value
      })).ok
    }]
  });
}

// ---------------- painéis: tópico, fixadas, busca ----------------
function openThread(id) { chat.threadMsgId = id; S.panel = 'thread'; renderTopbar(); renderSidePanel(); }

function renderThreadPanel(panel) {
  const msg = msgById(chat.threadMsgId);
  if (!msg) { S.panel = null; panel.classList.add('hidden'); return; }
  const name = msg.isBot ? msg.botName : prof(msg.authorId).displayName;
  const field = keepField('thread-input', msg.id);
  panel.innerHTML = `<header class="panel-head">${icon('messages-square', 18)}<h3>Tópico</h3><button class="ghost-icon" id="thread-close" title="Fechar">${icon('x', 18)}</button></header>
    <div class="panel-scroll thread">
      <div class="thread-root"><b>${esc(name)}</b><div>${renderMarkdown(msg.content || '(anexo)', mdCtx())}</div></div>
      ${(msg.thread || []).map(t => `<div class="thread-msg">${avatarHtml(t.authorId, 28)}<div><div>${nameHtml(t.authorId, { withBadges: false })} <span class="msg-time">${esc(fmtStamp(t.createdAt))}</span></div><div>${renderMarkdown(t.content, mdCtx())}</div></div></div>`).join('') || '<p class="muted small pad">Nenhuma resposta ainda.</p>'}
    </div>
    <form class="panel-composer" id="thread-form"><input id="thread-input" placeholder="Responder no tópico" maxlength="2000" autocomplete="off" /></form>`;
  $('#thread-close').onclick = () => togglePanel('thread');
  $('#thread-form').onsubmit = async (e) => {
    e.preventDefault();
    const inp = $('#thread-input');
    if (!inp.value.trim()) return;
    const v = inp.value;
    inp.value = '';
    const r = await rpc('thread:send', { channelId: S.activeChannelId, messageId: msg.id, content: v });
    if (!r.ok) inp.value = v;
  };
  const sc = panel.querySelector('.panel-scroll');
  sc.scrollTop = sc.scrollHeight;
  field();
}

// Os painéis são redesenhados quando alguém muda de status: sem isto, o texto digitado sumia
// e o cursor pulava do compositor para cá.
function keepField(id, key) {
  const old = $('#' + id);
  const same = old && old.dataset.key === key;
  const value = same ? old.value : null, focused = document.activeElement === old;
  return () => {
    const inp = $('#' + id);
    inp.dataset.key = key;
    if (value !== null) inp.value = value;
    if (!same || focused) inp.focus();
  };
}

function renderPinsPanel(panel) {
  const channelId = S.activeChannelId;
  const known = chat.pins?.channelId === channelId;
  const pins = known ? chat.pins.list : currentList().filter(m => m.pinned).reverse();
  panel.innerHTML = `<header class="panel-head">${icon('pin', 18)}<h3>Fixadas</h3><button class="ghost-icon" data-act="pins" title="Fechar">${icon('x', 18)}</button></header>
    <div class="panel-scroll">${pins.length ? pins.map(m => `<button class="result" data-jump-to="${esc(m.id)}">${avatarHtml(m.authorId, 28)}<div><div><b>${esc(m.isBot ? m.botName : prof(m.authorId).displayName)}</b> <span class="msg-time">${esc(fmtStamp(m.createdAt))}</span></div><div class="result-text">${renderMarkdown((m.content || '(anexo)').slice(0, 300), mdCtx())}</div></div></button>`).join('')
      : known ? emptyState('pin', 'Nada fixado', document.documentElement.classList.contains('iphone') ? 'Segure uma mensagem e escolha Fixar.' : 'Clique com o botão direito numa mensagem e escolha Fixar.') : `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`}</div>`;
  panel.querySelectorAll('[data-jump-to]').forEach(b => b.onclick = () => irDoPainel(b.dataset.jumpTo));
  // a tela só tem as mensagens recentes: a lista completa vem do servidor
  if (!known && !chat.pinsLoading) {
    chat.pinsLoading = true;
    rpc('message:pins', { channelId }, { silent: true }).then(res => {
      chat.pinsLoading = false;
      chat.pins = { channelId, list: res.ok ? res.messages : pins };
      if (S.panel === 'pins') renderSidePanel();
    });
  }
}

// Buscar: texto, pessoa e tipo se combinam. Com um filtro escolhido o texto pode ficar vazio.
function pessoasDoCanal() {
  const info = channelContextInfo();
  const ids = info?.kind === 'server' ? Object.keys(info.srv.members) : info?.kind === 'dm' ? [S.me.id, info.other] : info?.group?.members || [];
  return ids.map(id => [id, prof(id).displayName]).sort((a, b) => a[1].localeCompare(b[1]));
}
function renderSearchPanel(panel) {
  const field = keepField('search-input', S.activeChannelId);
  panel.innerHTML = `<header class="panel-head">${icon('search', 18)}<h3>Buscar</h3><button class="ghost-icon" data-act="search" title="Fechar">${icon('x', 18)}</button></header>
    <form id="search-form" class="panel-search"><input id="search-input" placeholder="Buscar neste canal" value="${esc(chat.searchQuery)}" enterkeyhint="search" />
      <select id="search-de" aria-label="Quem enviou"><option value="">De qualquer pessoa</option>${pessoasDoCanal().map(([id, nome]) => `<option data-nt value="${esc(id)}" ${id === chat.searchDe ? 'selected' : ''}>${esc(nome)}</option>`).join('')}</select>
      <div class="search-tipos">${[['image', 'image', 'Foto'], ['link', 'link', 'Link'], ['file', 'file', 'Arquivo']].map(([id, ic, nome]) => `<button type="button" class="chip ${chat.searchTem === id ? 'active' : ''}" aria-pressed="${chat.searchTem === id}" data-tem="${id}">${icon(ic, 14)}${nome}</button>`).join('')}</div></form>
    <div class="panel-scroll" id="search-results">${searchResultsHtml()}</div>`;
  $('#search-form').onsubmit = (e) => { e.preventDefault(); buscarMensagens(); };
  $('#search-de').onchange = (e) => { chat.searchDe = e.target.value; buscarMensagens(); };
  panel.querySelectorAll('[data-tem]').forEach(b => b.onclick = () => {
    chat.searchTem = chat.searchTem === b.dataset.tem ? '' : b.dataset.tem;
    panel.querySelectorAll('[data-tem]').forEach(x => { x.classList.toggle('active', x.dataset.tem === chat.searchTem); x.setAttribute('aria-pressed', x.dataset.tem === chat.searchTem); });
    buscarMensagens();
  });
  bindSearchResults();
  field();
}
async function buscarMensagens() {
  const channelId = S.activeChannelId, pedido = ++chat.searchPedido;
  const texto = $('#search-input').value.trim();
  chat.searchQuery = texto;
  chat.searchFeita = texto.length > 1 || (!texto && !!(chat.searchDe || chat.searchTem));
  if (chat.searchFeita) { chat.searchEstado = 'buscando'; desenharBusca(); }
  const res = chat.searchFeita ? await rpc('message:search', { channelId, query: texto, authorId: chat.searchDe || null, has: chat.searchTem || null }, { silent: true }) : { ok: true, results: [] };
  if (pedido !== chat.searchPedido || channelId !== S.activeChannelId) return; // já fez outra busca ou trocou de canal
  chat.searchResults = res.ok ? res.results : [];
  chat.searchEstado = res.ok ? '' : 'erro';
  desenharBusca();
}
function desenharBusca() {
  const el = $('#search-results');
  if (!el) return;
  el.innerHTML = searchResultsHtml();
  bindSearchResults();
}
function searchResultsHtml() {
  if (!chat.searchFeita) return `<p class="muted small pad">${document.documentElement.classList.contains('iphone') ? 'Digite pelo menos 2 letras ou escolha um filtro.' : 'Digite pelo menos 2 letras e aperte Enter, ou escolha um filtro.'}</p>`;
  if (chat.searchEstado === 'buscando') return `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`;
  if (chat.searchEstado === 'erro') return '<div class="pad"><p class="muted small">Não deu para buscar agora.</p><button type="button" class="btn sm" data-buscar-de-novo style="margin-top:8px">Tentar de novo</button></div>';
  const achados = chat.searchResults.filter(m => !escondida(m));
  if (!achados.length) return '<p class="muted small pad">Nenhuma mensagem encontrada.</p>';
  const termos = semAcento(chat.searchQuery).split(/\s+/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = termos.length ? new RegExp(termos.join('|'), 'gi') : null;
  return `<p class="muted small pad">${achados.length} resultado(s)</p>` + achados.map(m => {
    // corta antes de escapar e marcar, para nunca partir uma tag no meio
    const inteiro = semSpoiler(m.content).replace(/<@(\d{1,9})>/g, (_, id) => '@' + prof(id).displayName).normalize('NFC');
    // o servidor ignora acentos, então o destaque também: "numero" marca "número"
    const plano = (t) => { const s = semAcento(t); return s.length === t.length ? s : t; };
    const at = pattern ? Math.max(0, plano(inteiro).search(pattern) - 80) : 0;
    const raw = (at ? '…' : '') + inteiro.slice(at, at + 300) + (inteiro.length > at + 300 ? '…' : '');
    let text = '', last = 0;
    for (const hit of pattern ? plano(raw).matchAll(pattern) : []) { const fim = hit.index + hit[0].length; text += esc(raw.slice(last, hit.index)) + `<mark>${esc(raw.slice(hit.index, fim))}</mark>`; last = fim; }
    text += esc(raw.slice(last));
    const fotos = (m.attachments || []).filter(ehFoto), outros = (m.attachments || []).filter(a => !ehFoto(a));
    const anexos = fotos.slice(0, 4).map(a => a.isSpoiler ? `<span class="result-foto">${icon('eye-off', 18)}</span>` : `<img class="result-foto" src="${esc(uploadUrl(a.id))}" alt="" loading="lazy" decoding="async" />`).join('')
      + outros.map(a => `<span class="result-arq">${icon('file', 14)}<span>${esc(a.name)}</span></span>`).join('');
    return `<button class="result" data-jump-to="${esc(m.id)}">${avatarHtml(m.authorId, 28)}<div><div><b data-nt>${esc(m.isBot ? m.botName : prof(m.authorId).displayName)}</b> <span class="msg-time">${esc(fmtStamp(m.createdAt))}</span></div>${text ? `<div class="result-text" ${figurinhaDe(m.content) ? '' : 'data-nt'}>${text}</div>` : ''}${anexos ? `<div class="result-anexos">${anexos}</div>` : ''}</div></button>`;
  }).join('');
}
function bindSearchResults() {
  $$('#search-results [data-jump-to]').forEach(b => b.onclick = () => irDoPainel(b.dataset.jumpTo));
  $$('#search-results [data-buscar-de-novo]').forEach(b => b.onclick = () => buscarMensagens());
}
// em tela estreita o painel cobre a conversa: fecha antes de mostrar a mensagem
function irDoPainel(id) {
  if (narrowScreen() && S.panel) togglePanel(S.panel);
  return scrollToMessage(id);
}
