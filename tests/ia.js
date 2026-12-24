// Assistente do suporte: acha a resposta certa, só entra quando faz sentido, e a versão completa cai na simples se falhar.
const http = require('http');
const criarIA = require('../server/ia');
const { preparar, ate, sleep } = require('./apoio');
const { checks, ligar, desligar, conta, pedir, vezes, rodar } = preparar('ia');
const { acharTema } = criarIA;

// ---------- perguntas de gente, sem servidor ----------
const fala = (q) => { const t = acharTema(q); return !t ? '' : typeof t.texto === 'function' ? t.texto({ planos: () => 'PLANOS', limites: () => 'LIMITES' }) : t.texto; };
const CERTAS = [
  ['como crio um servidor?', 'criar um servidor'], ['como adiciono um amigo', 'Adicionar amigo'], ['esqueci minha senha', 'Esqueci a senha'],
  ['meu microfone não funciona', 'Teste do microfone'], ['ninguém me ouve', 'Teste do microfone'], ['não consigo ouvir ninguém', 'Saída de áudio'],
  ['como transmito a tela no iphone?', 'Iniciar Transmissão'], ['como compartilhar a tela', 'som do computador'], ['quanto custa o GR Ultra?', 'PLANOS'],
  ['paguei o pix e nada', 'Já paguei'], ['como mudar o idioma', '25 idiomas'], ['qual o tamanho máximo de arquivo', 'LIMITES'],
  ['como apagar minha conta', 'Apagar minha conta'], ['como apago uma mensagem', 'três pontinhos'], ['como saio do servidor', 'Sair do servidor'], ['minha conta foi hackeada', 'Aparelhos conectados']
];
const erradas = CERTAS.filter(([q, r]) => !fala(q).includes(r));
if (erradas.length) console.error('  ia: resposta errada para', erradas.map(e => e[0]));
checks.achaAResposta = !erradas.length;
checks.naoInventa = ['qual a capital da frança', 'como faço um bolo', 'a economia vai bem?', 'alguém quer jogar?'].every(q => !acharTema(q));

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
  await ligar();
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
  await mandar(beto, 'bom dia pessoal');
  await mandar(beto, 'alguém quer jogar?');
  await mandar(beto, 'como faz isso?', { replyTo: q1.id });
  if (outro) { await pedir(beto.s, 'channel:open', { channelId: outro }); await pedir(beto.s, 'message:send', { channelId: outro, content: 'como crio um servidor?' }); }
  await sleep(1800);
  checks.naoSeMete = daIA(ana).length === 1;
  await mandar(beto, '@Assistente qual a capital da frança');
  checks.dizQueNaoSabe = await ate(() => daIA(ana).length === 2) && daIA(ana)[1].content.includes('não sei responder');
  checks.nomeReservado = !(await pedir((await conta('Caio')).s, 'profile:update', { displayName: 'Assistente' })).ok;
  checks.saudeDizSimples = (await (await fetch(new URL('/api/health', ana.s.io.uri))).json()).ia === 'simples';

  // a mesma casa, agora com a chave
  await new Promise(r => falso.listen(0, '127.0.0.1', r));
  await sleep(1500);
  await desligar();
  await ligar({ NITEGR_IA_CHAVE: 'chave-de-teste', NITEGR_IA_POR_DIA: '4', ANTHROPIC_BASE_URL: `http://127.0.0.1:${falso.address().port}` });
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
  await ligar({ NITEGR_IA_CHAVE: 'errada', NITEGR_IA_POR_DIA: '50', ANTHROPIC_BASE_URL: `http://127.0.0.1:${falso.address().port}` });
  const gil = await conta('Gil');
  await entrar(gil);
  await mandar(gil, 'como crio um servidor?');
  checks.chaveErradaCaiNaSimples = await ate(() => daIA(gil).length === 1) && daIA(gil)[0].content.includes('criar um servidor');
  const antes = pedidos.length;
  await mandar(gil, 'esqueci minha senha, ajuda');
  checks.naoInsiste = await ate(() => daIA(gil).length === 2) && pedidos.length === antes;
  falso.close(); falso.closeAllConnections();
});
