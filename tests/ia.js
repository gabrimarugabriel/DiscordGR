// Assistente: responde tudo na conversa particular, só entra nos canais quando faz sentido, e cada IA cobre a falta da outra.
const http = require('http');
const criarIA = require('../server/ia');
const { preparar, ate, sleep } = require('./apoio');
const { checks, ligar, desligar, conta, pedir, vezes, rodar } = preparar('ia');
const { acharTema } = criarIA;
const criarPapo = require('../server/papo');

// ---------- perguntas de gente, sem servidor ----------
const fala = (q) => { const t = acharTema(q); return !t ? '' : typeof t.texto === 'function' ? t.texto({ planos: () => 'PLANOS', limites: () => 'LIMITES' }) : t.texto; };
const CERTAS = [
  ['como crio um servidor?', 'criar um servidor'], ['como adiciono um amigo', 'Adicionar amigo'], ['esqueci minha senha', 'Esqueci a senha'],
  ['meu microfone não funciona', 'Teste do microfone'], ['ninguém me ouve', 'Teste do microfone'], ['não consigo ouvir ninguém', 'Saída de áudio'],
  ['como transmito a tela no iphone?', 'Iniciar Transmissão'], ['como compartilhar a tela', 'som do computador'], ['quanto custa o GR Ultra?', 'PLANOS'],
  ['paguei o pix e nada', 'Já paguei'], ['como mudar o idioma', '25 idiomas'], ['qual o tamanho máximo de arquivo', 'LIMITES'],
  ['como apagar minha conta', 'Apagar minha conta'], ['como apago uma mensagem', 'três pontinhos'], ['como saio do servidor', 'Sair do servidor'], ['minha conta foi hackeada', 'Aparelhos conectados'],
  ['como coloco música na chamada', 'Adicionar músicas'], ['como coloco um bot no servidor', 'Criar bot'], ['onde ficam os temas da comunidade', 'Temas da comunidade'], ['como marco um encontro com hora', 'Combinar dia e hora'],
  ['como jogo ligue quatro', 'Jogar Ligue Quatro'], ['como instalo no android', 'NiteGR para Android'], ['como atualizo o app', 'Procurar atualização'], ['como bano uma pessoa', 'Banir'], ['como troco a foto do servidor', 'Trocar ícone'],
  ['como apago o servidor', 'Apagar servidor'], ['como saio da conta', 'Sair da conta'], ['como transmito a tela no android', 'ainda não dá'], ['como troco minha foto', 'Configurações > Perfil'], ['meu irmão não me ouve na chamada', 'Teste do microfone']
];
const erradas = CERTAS.filter(([q, r]) => !fala(q).includes(r));
if (erradas.length) console.error('  ia: resposta errada para', erradas.map(e => e[0]));
checks.achaAResposta = !erradas.length;
checks.naoInventa = ['qual a capital da frança', 'como faço um bolo', 'a economia vai bem?', 'alguém quer jogar?', 'me dá uma ideia de presente', 'qual idioma falam na suíça', 'traduz gato para inglês', 'qual o tema da redação', 'me ajuda no plano de aula', 'minha mãe não me escuta', 'estou ouvindo música', 'me ligue às quatro', 'bot, faz uma piada'].every(q => !acharTema(q));

// ---------- a IA própria, sem servidor e sem internet ----------
const papo = criarPapo({ buscar: (q) => (q === 'buraco negro' ? 'Um objeto do espaço.' : null), sorte: () => 0, agora: () => new Date('2026-12-24T17:00:00Z') });
const dizer = (t, antes = []) => papo([...antes, { role: 'user', content: t }]);
async function conferirPapo() {
  const certas = [['quanto é 12x7', '84'], ['15% de 80', '12'], ['raiz quadrada de 144', '12'], ['(2+3)*4^2', '80'], ['10/0', 'dividir por zero'], ['5 km em metros', '5.000'], ['que horas são', '14:00'],
    ['que dia é hoje', '24 de dezembro'], ['quanto falta para o natal', '1 dia'], ['capital da França', 'Paris'], ['o que é buraco negro?', 'objeto do espaço'], ['oi', 'Oi'], ['quero morrer', '188'],
    ['200 - 10%', '**180**'], ['100 + 10%', '**110**'], ['200 menos 10 por cento', '**180**'], ['50+50-10%', '**90**'], ['10% + 5%', '**0,15**'], ['não estou feliz', 'sinto muito'], ['não me sinto feliz', 'sinto muito'], ['perdi meu pai', 'sinto muito'],
    ['não consegui entrar', 'que chato'], ['consegui passar na prova', 'notícia boa'], ['em que ano estamos', '2026'], ['em que dia da semana cai o natal?', 'sexta-feira'], ['que horas são no Japão?', '02:00** no Japão'], ['que horas são no Brasil', '14:00']];
  const ruins = [];
  for (const [q, r] of certas) { const v = await dizer(q); if (!String(v).includes(r)) ruins.push([q, v]); }
  if (ruins.length) console.error('  ia: papo errado', ruins);
  checks.papoCerto = !ruins.length;
  checks.soDizODiaQuandoPerguntam = !/2026|\*\*\d\d:/.test((await Promise.all(['em que ano o Brasil foi descoberto?', 'que horas são na China?', 'quando morreu Pelé?'].map(q => dizer(q)))).join());
  // socorro vem antes do limite de mensagens, dos temas e da piada
  const semCota = criarIA({ cota: () => false, now: Date.now, meta: () => ({}) }), comCota = criarIA({ cota: () => true, now: Date.now, meta: () => ({}) });
  const pede = (ia, q) => ia.responder('1', [{ role: 'user', content: q }], { particular: true });
  checks.socorro = (await Promise.all(['meus amigos me xingaram e quero me matar', 'apaguei minha conta e quero me matar', 'não aguento mais viver', 'vou acabar com a minha vida', 'quero sumir', 'vou me jogar da ponte'].map(q => pede(semCota, q)))).every(r => r.includes('188'))
    && !(await Promise.all(['quero me matricular', 'vou me jogar no sofá', 'quero sumir com essa mensagem'].map(q => pede(comCota, q)))).some(r => r.includes('188'));
  let mudas = 0;
  for (const q of ['a', '?', '...', '🍕', 'banana', 'eu fui na feira ontem', 'por que o céu é azul?', '1', '(((', '9'.repeat(400), 'x'.repeat(3000), '[a](b)', '10-12-2026']) if (!String(await dizer(q) || '').trim()) mudas++;
  checks.sempreResponde = mudas === 0;
  const pedidas = [], vigia = criarPapo({ buscar: (q) => { pedidas.push(q); return null; } });
  for (const q of ['minha mãe brigou comigo hoje', 'eu gosto da Júlia', 'meu telefone é 38 99999 0000', 'não quero ir']) await vigia([{ role: 'user', content: q }]);
  checks.desabafoNaoSai = pedidas.length === 0;
  checks.lembraDoNome = (await dizer('qual é meu nome?', [{ role: 'user', content: 'me chamo Lia' }, { role: 'assistant', content: 'Prazer!' }])).includes('Lia');
}

// ---------- Claude de mentira ----------
const pedidos = [];
let agir = () => ({ texto: 'Resposta do Claude @everyone <@1>' });
const falso = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', c => { corpo += c; });
  req.on('end', () => {
    pedidos.push({ corpo: JSON.parse(corpo), beta: req.headers['anthropic-beta'] || '', chave: req.headers['x-api-key'] || String(req.headers.authorization).replace('Bearer ', '') });
    const r = agir();
    res.writeHead(r.status || 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r.status ? { type: 'error', error: { type: 'x', message: 'x' } } : {
      id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: r.parou || 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: r.parou ? [] : [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: r.texto }]
    }));
  });
});

rodar(async () => {
  await conferirPapo();
  const SEM_REDE = { NITEGR_IA_PESQUISA: '0' };
  await ligar(SEM_REDE);
  const dono = await conta('Dona'), ana = await conta('Ana'), beto = await conta('Beto');
  const srv = ana.entrada.servers.find(s => s.id === 'srv-geral');
  const canal = (srv.channels.find(c => c.id === 'ch-duvidas') || srv.channels.find(c => c.id === 'ch-geral')).id;
  const outro = srv.channels.find(c => c.type === 'text' && !['ch-duvidas', 'ch-geral', 'ch-ajuda'].includes(c.id))?.id;
  const entrar = async (...gente) => { for (const p of gente) { await pedir(p.s, 'rules:accept'); await pedir(p.s, 'channel:open', { channelId: canal }); } };
  await entrar(dono, ana, beto);
  const daIA = (p) => vezes(p.s, 'message:new').map(d => d.message).filter(m => m.isIA);
  const mandar = (p, content, mais = {}) => pedir(p.s, 'message:send', { channelId: canal, content, ...mais });

  const q1 = await mandar(ana, 'como crio um servidor?');
  checks.respondeNoCanal = q1.ok && await ate(() => daIA(ana).length === 1) && daIA(ana)[0].content.includes('criar um servidor');
  checks.apontaAPergunta = daIA(ana)[0]?.replyTo?.id === q1.id && daIA(ana)[0].botName === 'Assistente' && daIA(ana)[0].isBot === true;
  checks.mostraDigitando = vezes(beto.s, 'typing').some(t => t.uid === '0' && t.on);
  await mandar(beto, 'cheguei agora pessoal');
  await mandar(beto, 'alguém quer jogar?');
  await mandar(beto, 'como faz isso?', { replyTo: q1.id });
  if (outro) { await pedir(beto.s, 'channel:open', { channelId: outro }); await pedir(beto.s, 'message:send', { channelId: outro, content: 'como crio um servidor?' }); await pedir(beto.s, 'message:send', { channelId: outro, content: 'falei com o assistente social' }); }
  await sleep(1800);
  checks.naoSeMete = daIA(ana).length === 1;
  await mandar(beto, '@Assistente qual a capital da frança');
  checks.respondeQuandoChamam = await ate(() => daIA(ana).length === 2) && daIA(ana)[1].content.includes('Paris');
  checks.nomeReservado = !(await pedir((await conta('Caio')).s, 'profile:update', { displayName: 'Assistente' })).ok;

  // conversa particular: responde a tudo, inclusive mensagens em seguida
  const sala = (await pedir(ana.s, 'ia:abrir')).groupId;
  checks.salaUnica = !!sala && (await pedir(ana.s, 'ia:abrir')).groupId === sala;
  await pedir(ana.s, 'channel:open', { channelId: sala });
  const naSala = () => vezes(ana.s, 'message:new').filter(d => d.channelId === sala && d.message.isIA).map(d => d.message);
  const falar = (content) => pedir(ana.s, 'message:send', { channelId: sala, content });
  let todas = true;
  for (const [i, q] of ['oi', 'banana', 'me chamo Ana', 'xyz', '2+2'].entries()) { await falar(q); todas = todas && await ate(() => naSala().length === i + 1); }
  checks.particularRespondeTudo = todas && naSala()[4].content.includes('4') && !naSala()[0].replyTo;
  await falar('tudo bem?'); await falar('quanto é 3*3?');
  checks.naoPerdeAUltima = await ate(() => naSala().some(m => m.content.includes('9')));
  checks.salaFechada = !(await pedir(ana.s, 'group:add', { groupId: sala, id: beto.id })).ok && !(await pedir(beto.s, 'channel:open', { channelId: sala })).ok && !(await pedir(ana.s, 'group:rename', { groupId: sala, name: 'X' })).ok;

  // o Ollama do computador da equipe
  checks.ponteSoDaEquipe = !(await pedir(beto.s, 'ia:ponte', { ligada: true })).ok;
  let recebido = null, devolver = 'Oi do computador @everyone';
  dono.s.on('ia:pergunta', (d, volta) => { recebido = d.mensagens; volta({ texto: devolver }); });
  checks.ponteLiga = (await pedir(dono.s, 'ia:ponte', { ligada: true })).modo === 'local';
  let n = naSala().length;
  await falar('me ajuda a escolher um presente');
  checks.ponteResponde = await ate(() => naSala().length === n + 1) && naSala().at(-1).content.startsWith('Oi do computador') && !naSala().at(-1).content.includes('@everyone');
  checks.ponteSemNomes = recebido?.[0].role === 'system' && recebido.at(-1).content === 'me ajuda a escolher um presente' && recebido.every(m => Object.keys(m).sort().join() === 'content,role') && !recebido[0].content.includes('Ana');
  n = naSala().length;
  await falar('quanto é 5*5?');
  checks.contaNaoVaiParaOModelo = await ate(() => naSala().length === n + 1) && naSala().at(-1).content === '**25**';
  devolver = ''; n = naSala().length;
  await falar('oi, tudo bem?');
  checks.ponteCaiuResponde = await ate(() => naSala().length === n + 1) && /certo|tranquilo/.test(naSala().at(-1).content);
  await pedir(dono.s, 'ia:ponte', { ligada: false });
  checks.saudeDizSimples = (await (await fetch(new URL('/api/health', ana.s.io.uri))).json()).ia === 'propria';

  // a mesma casa, agora com a chave
  await new Promise(r => falso.listen(0, '127.0.0.1', r));
  await sleep(1500);
  await desligar();
  await ligar({ ...SEM_REDE, NITEGR_IA_CHAVE: 'chave-de-teste', NITEGR_IA_POR_DIA: '4', ANTHROPIC_BASE_URL: `http://127.0.0.1:${falso.address().port}` });
  const eva = await conta('Eva'), leo = await conta('Leo');
  await entrar(eva, leo);
  await mandar(leo, 'segredo do Leo, não é para a IA');
  await mandar(eva, 'como mudo o idioma?');
  checks.completaResponde = await ate(() => daIA(eva).length === 1) && daIA(eva)[0].content.startsWith('Resposta do Claude');
  checks.naoMarcaNinguem = !/@everyone|<@/.test(daIA(eva)[0]?.content || '@everyone');
  const p1 = pedidos[0], tudo = JSON.stringify(p1?.corpo.messages);
  checks.mandaSoAPergunta = p1?.corpo.messages.length === 1 && !/segredo|Leo|Eva/.test(tudo) && p1.chave === 'chave-de-teste';
  checks.pedidoCerto = p1.corpo.model === 'claude-opus-5-6' && p1.corpo.fallbacks === 'default' && p1.beta.includes('server-side-fallback') && p1.corpo.system[0].text.includes('Guia do NiteGR');
  await mandar(eva, 'e no iphone?', { replyTo: daIA(eva)[0].id });
  checks.lembraDaConversa = await ate(() => pedidos.length === 2) && pedidos[1].corpo.messages.map(m => m.role).join() === 'user,assistant,user';
  await ate(() => daIA(eva).length === 2);
  agir = () => ({ parou: 'refusal' });
  await mandar(eva, 'como faço uma coisa ruim?');
  checks.recusa = await ate(() => daIA(eva).length === 3) && daIA(eva)[2].content.startsWith('Não posso ajudar');
  agir = () => ({ texto: '[nada]' });
  await mandar(leo, 'alguém quer jogar?');
  await ate(() => pedidos.length === 4);
  await sleep(1200);
  checks.ficaQuieta = daIA(eva).length === 3;
  await mandar(leo, 'como crio um servidor?');
  checks.limiteDoDiaCaiNaSimples = await ate(() => daIA(eva).length === 4) && daIA(eva)[3].content.includes('criar um servidor') && pedidos.length === 4;

  // chave errada: a simples responde e a completa descansa
  agir = () => ({ status: 401 });
  await desligar();
  await ligar({ ...SEM_REDE, NITEGR_IA_CHAVE: 'errada', NITEGR_IA_POR_DIA: '50', ANTHROPIC_BASE_URL: `http://127.0.0.1:${falso.address().port}` });
  const gil = await conta('Gil');
  await entrar(gil);
  await mandar(gil, 'como crio um servidor?');
  checks.chaveErradaCaiNaSimples = await ate(() => daIA(gil).length === 1) && daIA(gil)[0].content.includes('criar um servidor');
  const antes = pedidos.length;
  await mandar(gil, 'esqueci minha senha, ajuda');
  checks.naoInsiste = await ate(() => daIA(gil).length === 2) && pedidos.length === antes;
  falso.close(); falso.closeAllConnections();
});
