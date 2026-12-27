// Pergunta do dia: um cartão na primeira tela. A pessoa responde e aí vê o que os amigos responderam.
// O servidor diz qual é o dia e guarda as respostas; a pergunta sai desta lista, uma por dia.
const PERGUNTAS = [
  'Qual foi a melhor parte do seu dia?', 'Que música não sai da sua cabeça?', 'O que você comeria agora?', 'Qual jogo você jogaria a noite toda?',
  'Que superpoder você escolheria?', 'Qual filme você veria de novo hoje?', 'O que te fez rir esta semana?', 'Praia ou montanha?',
  'Qual é a sua mania mais estranha?', 'O que você faria com um dia livre?', 'Qual comida você nunca mais quer ver?', 'Que série você está vendo?',
  'Qual foi o seu maior mico?', 'Que lugar você quer conhecer?', 'Doce ou salgado?', 'Qual era o seu desenho preferido?',
  'O que você quer aprender este ano?', 'Que bicho você seria?', 'Qual matéria da escola você salvaria?', 'O que não pode faltar na sua mochila?',
  'Que apelido você já teve?', 'Acordar cedo ou dormir tarde?', 'Qual foi o último vídeo que você mandou para alguém?', 'O que você compraria com mil reais?',
  'Qual é a melhor pizza?', 'Que cheiro lembra a sua infância?', 'O que você faria se ficasse invisível por uma hora?', 'Frio ou calor?',
  'Qual foi o melhor presente que você já ganhou?', 'Que música você cantaria num karaokê?', 'O que você está adiando faz tempo?', 'Quem te ensinou algo legal nos últimos dias?',
  'Qual app você abre primeiro de manhã?', 'Cachorro, gato ou outro bicho?', 'Que personagem parece com você?', 'O que você levaria para uma ilha deserta?',
  'Qual foi a sua última foto?', 'Que barulho te irrita?', 'O que te deixa de bom humor?', 'Qual jogo você nunca conseguiu terminar?',
  'Que comida você sabe fazer?', 'O que você queria ser quando era criança?', 'Qual é o seu lugar preferido da casa?', 'Que palavra você fala demais?',
  'Você prefere ligar ou mandar mensagem?', 'O que você faria se a internet caísse por um dia?', 'Qual foi a coisa mais corajosa que você já fez?', 'Que época você visitaria numa máquina do tempo?',
  'Qual é o melhor sabor de sorvete?', 'O que você está ouvindo agora?', 'Que regra você inventaria para a turma?', 'Qual foi o seu sonho mais esquisito?',
  'O que você faz quando está sem sono?', 'Que time ou artista você defende até o fim?', 'Qual é o seu emoji mais usado?', 'O que merece mais fama do que tem?',
  'Que coisa simples deixa o seu dia melhor?', 'Qual conselho você daria para você de cinco anos atrás?', 'Com que amigo você passaria uma semana viajando?', 'O que você vai fazer no fim de semana?'
];
const pergunta = { dados: null, em: 0, modal: null, rascunho: '' };
const perguntaDeHoje = () => PERGUNTAS[pergunta.dados.dia % PERGUNTAS.length];
const diaDaPergunta = () => Math.floor((Date.now() - 3 * 3600000) / 86400000); // mesma conta do servidor

function receberPergunta(r) {
  if (!r.ok) return;
  if (pergunta.dados && pergunta.dados.dia !== r.dia) pergunta.rascunho = '';
  pergunta.dados = { dia: r.dia, minha: r.minha, quem: r.quem, respostas: r.respostas };
  queueRender(renderVoiceLists);
  desenharPergunta();
}
async function buscarPergunta() {
  pergunta.em = Date.now();
  receberPergunta(await rpc('pergunta:ver', {}, { silent: true }));
}

// Sem amigos não há resposta para ver: a primeira tela de quem é novo já tem o que fazer.
function perguntaHtml() {
  const d = pergunta.dados;
  if (!d || !S.me.friends.length) return '';
  const n = d.quem.length, nome = n ? prof(d.quem[n - 1]).displayName : '';
  const situacao = !n ? (d.minha ? 'Ninguém mais respondeu ainda' : 'Seja a primeira pessoa a responder') : n === 1 ? `${nome} já respondeu` : n === 2 ? `${nome} e mais 1 já responderam` : `${nome} e mais ${n - 1} já responderam`;
  // respondida, encolhe: o que importa daí em diante são as conversas
  return `<button class="pergunta ${d.minha ? 'feita' : ''}" data-act="pergunta"><small>Pergunta do dia</small>${d.minha ? '' : `<b>${esc(perguntaDeHoje())}</b>`}
    <span class="pergunta-pe">${n ? `<span class="pergunta-gente">${d.quem.slice(-3).map(uid => avatarHtml(uid, 26)).join('')}</span>` : ''}<span>${esc(situacao)}</span><i>${d.minha ? 'Ver respostas' : 'Responder'}</i></span></button>`;
}

function abrirPergunta() {
  if (!pergunta.dados) return;
  const m = pergunta.modal = openModal({ title: 'Pergunta do dia', size: 'sm', cls: 'pergunta-janela', body: '<div id="pergunta-corpo"></div>', onClose: () => { if (pergunta.modal === m) pergunta.modal = null; } });
  desenharPergunta();
  buscarPergunta();
}
function desenharPergunta(escrevendo = false) {
  const box = pergunta.modal?.el.querySelector('#pergunta-corpo');
  if (!box) return;
  const d = pergunta.dados, campo = box.querySelector('#pergunta-texto'), ativo = document.activeElement === campo;
  if (campo && !escrevendo && d.minha && box.dataset.troca) return; // está trocando a resposta: um amigo responder não pode apagar o que foi digitado
  if (campo) pergunta.rascunho = campo.value;
  // chegou resposta de amigo enquanto a pessoa escreve: trocar o campo levaria o cursor para o começo
  if (campo && !escrevendo && !d.minha && box.dataset.dia === String(d.dia)) return;
  const forma = !d.minha || escrevendo;
  box.dataset.troca = escrevendo ? '1' : '';
  box.dataset.dia = d.dia;
  box.innerHTML = `<h3 class="pergunta-titulo">${esc(perguntaDeHoje())}</h3>
    ${forma ? `<form><label class="field"><span>Sua resposta</span><input id="pergunta-texto" maxlength="140" autocomplete="off" value="${esc(escrevendo ? d.minha : pergunta.rascunho)}" /></label>
      <p class="muted small pergunta-nota">Só seus amigos veem. Responda para ver o que eles disseram. Amanhã tem outra.</p>
      <button class="btn primary wide" type="submit">Responder</button></form>`
    : `<div class="pergunta-minha"><small>Você</small><p data-nt>${esc(d.minha)}</p><div class="row gap"><button class="link small" data-trocar>Mudar resposta</button><button class="link small" data-apagar>Apagar</button></div></div>
      ${d.respostas.map(r => `<div class="pergunta-resposta"><button data-ver="${esc(r.uid)}" title="Ver perfil">${avatarHtml(r.uid, 36)}</button><div><small data-nt>${esc(prof(r.uid).displayName)}</small><p data-nt>${esc(r.texto)}</p></div><button class="round-btn" data-conversar="${esc(r.uid)}" title="Conversar">${icon('message-circle', 18)}</button></div>`).join('')
        || '<p class="muted">Nenhum amigo respondeu ainda. A resposta deles aparece aqui na hora.</p>'}`}`;
  const de = (sel, fn) => box.querySelectorAll(sel).forEach(b => { b.onclick = () => fn(b); });
  de('[data-trocar]', () => desenharPergunta(true));
  de('[data-apagar]', async () => { pergunta.rascunho = ''; receberPergunta(await rpc('pergunta:apagar')); });
  de('[data-conversar]', (b) => { pergunta.modal.close(); openDM(b.dataset.conversar); });
  de('[data-ver]', (b) => { const r = b.getBoundingClientRect(); pergunta.modal.close(); openProfilePopover(b.dataset.ver, r); });
  const form = box.querySelector('form'), novo = box.querySelector('#pergunta-texto');
  if (!form) return;
  if (escrevendo || ativo || !campo) { novo.focus(); novo.setSelectionRange(novo.value.length, novo.value.length); }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = form.querySelector('[type=submit]');
    b.disabled = true;
    const r = await rpc('pergunta:responder', { texto: novo.value });
    b.disabled = false;
    if (r.ok) { box.dataset.troca = ''; receberPergunta(r); }
  };
}
// a pergunta vira à meia-noite mesmo com o app aberto; com o relógio do aparelho errado, tenta só a cada 10 min
setInterval(() => { if (S.ready && !document.hidden && pergunta.dados && pergunta.dados.dia !== diaDaPergunta() && Date.now() - pergunta.em > 600000) buscarPergunta(); }, 30000);
