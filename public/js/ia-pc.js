// O Ollama deste computador respondendo pelo Assistente. Só no NiteGR.exe, só para a equipe, e só depois de ligar
// a chave em ADM > Plataforma. O servidor manda a pergunta, o programa pergunta ao Ollama e devolve o texto.
const iaDoPc = { modelo: '', erro: '' };
const temIaDoPc = () => typeof appShell?.ollama === 'function';
const iaDoPcLigada = () => temIaDoPc() && safeGet('dgr_ia_pc') === '1';

// o maior modelo de conversa que cabe em uma placa de vídeo comum. Os de tradução, código e "sem censura" ficam de fora:
// quem conversa é qualquer pessoa do app
function escolherModelo(modelos) {
  const fora = /translat|embed|uncensored|abliterat|aggressive|cod(e|er)\b|guard|llava|moondream|apex/i;
  return (modelos || []).filter(m => m.name && !fora.test(m.name) && m.size < 9.5e9).sort((a, b) => b.size - a.size)[0]?.name || '';
}
async function prepararIaDoPc() {
  const r = await appShell.ollama(null);
  iaDoPc.modelo = r?.ok ? escolherModelo(r.dados?.models) : '';
  iaDoPc.erro = !r?.ok ? 'O Ollama não respondeu. Instale ou abra o Ollama e tente de novo.' : iaDoPc.modelo ? '' : 'Nenhum modelo do Ollama daqui serve para conversar. Baixe um, como o qwen3:8b.';
  return !iaDoPc.erro;
}
// chamada a cada entrada no servidor: a ligação cai junto com a internet
async function ligarIaDoPc() {
  if (!iaDoPcLigada() || !S.me?.isPlatformAdmin) return false;
  const ligada = await prepararIaDoPc() && (await rpc('ia:ponte', { ligada: true }, { silent: true })).ok;
  document.dispatchEvent(new Event('ia-do-pc'));
  return ligada;
}
async function responderComOPc({ mensagens }, responder) {
  if (!iaDoPcLigada() || !Array.isArray(mensagens)) return responder({});
  const r = await appShell.ollama({ model: iaDoPc.modelo, messages: mensagens, stream: false, think: false, keep_alive: '15m', options: { num_ctx: 6144, num_predict: 600, temperature: .6 } });
  responder({ texto: r?.ok ? String(r.dados?.message?.content || '') : '' });
}

function cartaoDaIaDoPc() {
  const ligada = iaDoPcLigada();
  return `<article class="adm-card" id="cartao-ia-pc">
    <header>${icon('sparkles', 17)}<h3>IA no seu computador</h3></header>
    <p class="muted small">Com o Ollama instalado, este computador responde pelo Assistente enquanto o NiteGR estiver aberto nele. As perguntas das pessoas passam por aqui, sem o nome delas. Com ele desligado, a IA do NiteGR responde sozinha.</p>
    ${temIaDoPc() ? `<label class="switch-row"><span>Usar a IA deste computador</span><input type="checkbox" class="switch" id="ia-pc" ${ligada ? 'checked' : ''} /></label>
    <p class="small ${ligada && iaDoPc.erro ? 'err-text' : 'muted'}">${!ligada ? '' : iaDoPc.erro || (iaDoPc.modelo ? `Ligada, com o modelo ${esc(iaDoPc.modelo)}.` : '')}</p>` : '<p class="small">Para ligar, abra esta tela pelo NiteGR.exe mais novo.</p>'}
  </article>`;
}
function cuidarDoCartaoDaIa() {
  const chave = $('#ia-pc');
  if (!chave) return;
  chave.onchange = async () => {
    chave.disabled = true;
    safeSet('dgr_ia_pc', chave.checked ? '1' : '');
    if (chave.checked) await ligarIaDoPc(); else await rpc('ia:ponte', { ligada: false });
    redesenharCartaoDaIa();
  };
}
function redesenharCartaoDaIa() {
  const c = $('#cartao-ia-pc');
  if (c) { c.outerHTML = cartaoDaIaDoPc(); cuidarDoCartaoDaIa(); }
}
document.addEventListener('ia-do-pc', redesenharCartaoDaIa);

// ---------- a conversa com o Assistente ----------
async function abrirAssistente() {
  const r = await rpc('ia:abrir');
  if (!r.ok) return;
  S.view = 'home'; S.activeServerId = null;
  for (let i = 0; i < 20 && !S.groups.some(g => g.id === r.groupId); i++) await new Promise(f => setTimeout(f, 50)); // a lista chega por outro aviso
  openChannel(r.groupId);
}
const linhaDoAssistente = () => {
  const g = S.groups.find(x => x.ia), u = g ? novidades(g.id) : { count: 0 };
  return `<div class="side-item nav ia-linha ${g && S.activeChannelId === g.id ? 'active' : ''} ${u.count ? 'unread' : ''}" data-act="assistente">${icon('sparkles', 19)}<span>Assistente</span><span class="bot-tag">IA</span>${u.count ? `<span class="pill-badge">${u.count}</span>` : ''}</div>`;
};
const opcoesDoAssistente = (g) => [{ label: 'Apagar conversa', icon: 'trash-2', danger: true, fn: async () => { if (await confirmDialog('Apagar conversa', 'As mensagens com o Assistente serão apagadas.', { ok: 'Apagar', danger: true })) rpc('group:leave', { groupId: g.id }); } }];
