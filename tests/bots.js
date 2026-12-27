// Bots dos servidores: permissão, cada bot, limites, reinício, backup, chave de programador e dados maliciosos.
const { io } = require('socket.io-client');
const { bancada, espera } = require('./cartoes-base');
const { criar, conferir, tempo, lerTempo, nivelDe, proibido } = require('../server/bots');
const { checks, ligar, parar, conta, voltar, copiarPara, rodar } = bancada('bots');

// ---------- sem servidor, com o relógio na mão ----------
function semServidor() {
  checks.tempo = tempo('10m') === 600000 && tempo('1h30m') === 5400000 && tempo('2d') === 172800000 && !tempo('') && !tempo('10') && !tempo('m') && !tempo('-5m') && !tempo(undefined);
  checks.lerTempo = [['10 minutos x', 600000, 'x'], ['1 hora e 30 minutos x', 5400000, 'x'], ['1h30m x', 5400000, 'x'], ['10m x', 600000, 'x'], ['em 10 min x', 600000, 'x'], ['daqui a 2 dias x y', 172800000, 'x y'], ['1 hora 30 minutos x', 5400000, 'x'],
    ['2 mochilas', 0, '2 mochilas'], ['3 dias de spa', 0, '3 dias de spa'], ['1 hora e 10 minutos de massagem', 0, '1 hora e 10 minutos de massagem'], ['10m 5 dias de spa', 600000, '5 dias de spa'], ['10m 2 mochilas', 600000, '2 mochilas'], ['5 mês', 0, '5 mês'], ['em casa', 0, 'em casa'], ['', 0, '']]
    .every(([t, ms, sobra]) => { const r = lerTempo(t); return r.ms === ms && r.sobra === sobra; });
  checks.niveis = [0, 99, 100, 299, 300, 600].map(nivelDe).join() === '0,0,1,1,2,3';
  const x = { links: true, convites: true, maiusculas: true, palavras: ['bobão', 'cara chato'] };
  checks.xerifeAcha = ['veja https://a.b/c', 'entra em jogo.com.br', 'discord.gg/abc', 'site.com/convite/abcd', 'QUE COISA MAIS CHATA GENTE', 'seu BOBAO!', 'que cara   chato', 'bo\u200bbão', 'youtu.be/dQw4', 'twitch.tv/fulano', 'bit.do/abc', 'meusite.app', 'loja.shop/promo']
    .every(t => proibido(x, t));
  checks.xerifeDeixa = ['oi, tudo bem?', 'KKKKKK', 'nota 8.5', 'bobãozinho', 'fui.voltei já', '<@123456789> OI', 'ana@casa', 'e/ou', 'sim.não', 'oi.me chama'].every(t => !proibido(x, t));

  const lixo = conferir(JSON.parse('{"__proto__":{"x":1},"prefixo":"<b>","recepcao":"oi","niveis":{"xp":{"__proto__":{"a":1},"5":10,"6":"9","7":-1},"intervalo":1e99},"xerife":{"palavras":[1,{},"a","boa"]},"lembretes":{"lista":[null,{"id":"a"}]},"sorteio":{"abertos":{}},"meus":[{"id":"b","nome":"Oi","icone":"<x>","comandos":[{"gatilho":"dado","resposta":"x"},{"gatilho":"oi","resposta":"x"}]},5],"programador":{"ligado":true,"hash":"zz"}}'));
  checks.confere = lixo.prefixo === '!' && Object.keys(lixo.niveis.xp).join() === '5' && lixo.niveis.intervalo === 60 + 3540 && lixo.xerife.palavras.join() === 'boa' && !lixo.lembretes.lista.length
    && lixo.meus.length === 1 && lixo.meus[0].icone === 'bot' && lixo.meus[0].comandos.length === 1 && !lixo.programador.ligado && [null, 5, 'x', []].every(v => conferir(v).prefixo === '!');

  let t = 2e12, n = 0, cheio = false;
  const srv = { id: 's', name: '@everyone {nome}', ownerId: '1', roles: [], members: { 1: [], 2: [], 3: [] }, channels: [{ id: 'c', type: 'text' }, { id: 'p', type: 'text', isPrivate: true }, { id: 'a', type: 'announcement' }] };
  srv.bots = { niveis: { ligado: true }, lembretes: { ligado: true }, sorteio: { ligado: true }, diversao: { ligado: true }, recepcao: { ligado: true, canal: 'c', texto: 'Oi {nome} em {servidor}' } };
  const db = { servers: [srv], users: { 1: { displayName: 'Dona' }, 2: { displayName: '@everyone {servidor}' }, 3: { displayName: 'Rui' } } }, ditas = [], cotas = new Map();
  const ctx = (c) => ({ kind: 'server', id: c, srv, ch: srv.channels.find(x => x.id === c) });
  const b = criar({
    db, agora: () => t, findServer: () => srv, resolveChannel: (c) => (srv.channels.some(x => x.id === c) ? ctx(c) : null), canRead: (u) => !!srv.members[u], hasPerm: () => false, canManageRole: () => true,
    findMessage: (c, i) => ditas.find(m => m.id === i) || null, cooldown: () => true, ehAdm: () => false, nomeReservado: () => false, msgId: () => 'm' + (++n), mudou() {}, salvar() {}, registrar() {}, derrubar() {}, conectados: () => 0,
    cota(k, max, ms) { if (k.startsWith('botcanal')) return !cheio; const c = cotas.get(k); if (!c || c.fim <= t) { cotas.set(k, { n: 1, fim: t + ms }); return true; } return ++c.n <= max; },
    entregar: (c, m) => ditas.push(m)
  });
  const falar = (u, content, c = 'c') => { t += 11000; const antes = ditas.length; const r = b.mensagem(ctx(c), { id: u }, { id: 'x' + (++n), content }); return { r, fala: ditas.slice(antes).map(m => m.content).join('\n') }; };

  b.entrou(srv, '2');
  checks.modeloNaoChamaNemRepete = ditas[0].content === 'Oi @\u200beveryone {servidor} em @\u200beveryone {nome}';
  for (let i = 0; i < 8; i++) { falar('3', 'oi'); t += 60000; }
  checks.sobeDeNivel = srv.bots.niveis.xp[3] >= 120 && ditas.some(m => /\*\*Rui\*\* subiu para o nível \*\*1\*\*/.test(m.content));
  const antes = srv.bots.niveis.xp[3];
  b.mensagem(ctx('c'), { id: '3' }, { id: 'y', content: 'oi' }); b.mensagem(ctx('c'), { id: '3' }, { id: 'z', content: 'oi' });
  checks.intervaloDosPontos = srv.bots.niveis.xp[3] - antes <= 25;
  checks.comandoNaoDaPontos = (() => { t += 90000; const a = srv.bots.niveis.xp[3]; falar('3', '!moeda'); return srv.bots.niveis.xp[3] === a; })();
  checks.privadoEAnuncioCalados = !falar('1', '!moeda', 'p').fala && !falar('1', '!moeda', 'a').fala;

  falar('2', '!lembrar 10m olha <@3> @everyone');
  t += 700000; cheio = true; b.relogio();
  checks.canalCheioNaoPerde = srv.bots.lembretes.lista.length === 1;
  cheio = false; b.relogio();
  checks.lembrou = ditas.at(-1).content === '<@2>, lembrete: olha @\u200bRui @\u200beveryone' && !srv.bots.lembretes.lista.length;
  falar('2', '!lembrar 10m x'); delete srv.members[2]; t += 700000; const total = ditas.length; b.relogio();
  checks.quemSaiuNaoRecebe = ditas.length === total && !srv.bots.lembretes.lista.length;

  falar('1', '!sortear 10m Pizza');
  const cartaz = ditas.at(-1);
  cartaz.reactions['🎉'].push('3', '2', '999');
  t += 700000; b.relogio();
  checks.sorteioPorTempo = ditas.at(-1).content === '🎉 <@3> ganhou **Pizza**!' && /encerrado/.test(cartaz.content) && !srv.bots.sorteio.abertos.length;
  const sobrou = falar('1', '!resortear').fala;
  srv.members[2] = [];
  checks.resorteia = sobrou === 'Não sobrou ninguém para sortear.' && /moderação/.test(falar('3', '!resortear').fala) && falar('1', '!resortear').fala === '🎉 Novo resultado: <@2> ganhou **Pizza**!'
    && /Quem ganhou: <@2>$/.test(cartaz.content) && conferir(srv.bots).sorteio.ultimos[0].sairam.join() === '3,2' && /sobrou/.test(falar('1', '!resortear').fala);
  t += 7 * 86400000;
  checks.resorteioTemPrazo = /Não há sorteio encerrado/.test(falar('1', '!resortear').fala);
  falar('1', '!lembrar 10 minutos sair');
  const hora = srv.bots.lembretes.lista[0].quando;
  t = hora + 3600000; b.relogio();
  checks.lembreteAtrasado = /^<@1>, lembrete: sair \(era para \d\d\/\d\d,? \d\d:\d\d\)$/.test(ditas.at(-1).content);
  delete srv.members[2];
  checks.sorteioSoDaEquipe = /moderação/.test(falar('3', '!sortear 10m Nada').fala);
  db.users[3].apagada = true;
  for (let i = 0; i < 30; i++) b.relogio();
  checks.contaApagadaSome = srv.bots.niveis.xp[3] === undefined;

  srv.bots.xerife = { ligado: true, palavras: ['segredo'], repeticao: true, aviso: 'canal' };
  const mudas = ditas.length, aviso = b.barrar(ctx('c'), { id: '2' }, 'contei o segredo', { nova: true });
  checks.avisoNoCanalNaoRepeteAMensagem = aviso === 'Xerife: essa mensagem tem uma palavra proibida.' && ditas.length === mudas + 1
    && ditas.at(-1).content === '**@\u200beveryone {servidor}**, essa mensagem tem uma palavra proibida.' && b.barrar(ctx('c'), { id: '1' }, 'segredo', { nova: true }) === null;
  t += 31000;
  const vez = (o) => !!b.barrar(ctx('c'), { id: '2' }, 'compre', o);
  // editar não conta como repetir, e depois de 30 s a pessoa volta a escrever
  checks.repeticaoPassa = [vez({ nova: true }), vez(), vez(), vez({ nova: true }), vez({ nova: true }), vez(), vez({ nova: true })].join() === 'false,false,false,false,false,false,true' && !(t += 31000, vez({ nova: true }));
}

rodar('bots', async () => {
  semServidor();
  let s = await ligar('a');
  let dona = await conta(s, 'Dona'), ana = await conta(s, 'Ana'), rui = await conta(s, 'Rui');
  const outro = (await rui.pedir('server:create', { name: 'Do Rui' })).serverId;
  const srv = (await dona.pedir('server:create', { name: 'Turma' })).serverId;
  const canaisDe = (q, id) => q.c.vistos.filter(([e, d]) => e === 'server:update' && d.id === id).at(-1)[1].channels;
  await dona.pedir('channel:create', { serverId: srv, name: 'segredo', isPrivate: true });
  await dona.pedir('channel:create', { serverId: srv, name: 'avisos', type: 'announcement' });
  await dona.pedir('channel:create', { serverId: srv, name: 'sala2' }); await dona.pedir('channel:create', { serverId: srv, name: 'sala3' }); await dona.pedir('channel:create', { serverId: srv, name: 'sala4' });
  const bom = (await dona.pedir('role:create', { serverId: srv, name: 'Novato' })).roleId, ruim = (await dona.pedir('role:create', { serverId: srv, name: 'Chefe' })).roleId;
  await dona.pedir('role:update', { serverId: srv, roleId: ruim, permissions: ['BAN_MEMBERS'] });
  await espera(150);
  const canais = canaisDe(dona, srv), geral = canais.find(c => c.type === 'text' && !c.isPrivate).id, voz = canais.find(c => c.type === 'voice').id, segredo = canais.find(c => c.isPrivate).id, avisos = canais.find(c => c.type === 'announcement').id, [sala2, sala3, sala4] = ['sala2', 'sala3', 'sala4'].map(n => canais.find(c => c.name === n).id);
  const doRui = canaisDe(rui, outro).find(c => c.type === 'text').id;
  const P = (q, ev, d = {}) => q.pedir('bots:' + ev, { serverId: srv, ...d });
  const mandar = (q, content, channelId = geral) => q.pedir('message:send', { channelId, content });
  const historico = async (channelId = geral) => (await dona.pedir('channel:open', { channelId })).messages;
  const ultima = async () => (await historico()).at(-1);
  // manda o comando e devolve o que o bot respondeu
  const pergunta = async (q, t, canal = geral) => { const r = await mandar(q, t, canal); if (!r.ok) throw new Error(t + ': ' + r.error); const l = await historico(canal); return l.slice(l.findIndex(m => m.id === r.id) + 1).filter(m => m.isBot).map(m => m.content).join('\n'); };

  // ---------- recepção e entrada ----------
  checks.semCanalPrivado = !(await P(dona, 'configurar', { bot: 'recepcao', config: { canal: segredo } })).ok && !(await P(dona, 'configurar', { bot: 'recepcao', config: { canal: voz } })).ok && !(await P(dona, 'configurar', { bot: 'recepcao', config: { canal: doRui } })).ok;
  checks.cargoPerigoso = !(await P(dona, 'configurar', { bot: 'recepcao', config: { canal: geral, cargo: ruim } })).ok && !(await P(dona, 'configurar', { bot: 'recepcao', config: { canal: geral, cargo: 'role-admin' } })).ok;
  checks.recepcaoLiga = (await P(dona, 'configurar', { bot: 'recepcao', config: { canal: geral, cargo: bom, texto: 'Olá, {nome}! Aqui é {servidor}. @everyone', saida: true, textoSaida: 'Tchau, {nome}' } })).ok && (await P(dona, 'ligar', { bot: 'recepcao', ligado: true })).bots.recepcao.ligado;
  const { code } = await dona.pedir('invite:create', { serverId: srv });
  await ana.pedir('server:join', { code });
  const ola = await ultima();
  checks.boasVindas = ola.content === 'Olá, Ana! Aqui é Turma. @\u200beveryone' && ola.isBot && ola.botName === 'Recepção' && ola.botIcon === 'hand' && ola.authorId === '0' && !(await historico()).some(m => m.isSystem && /entrou/.test(m.content));
  await espera(100);
  const membros = () => dona.c.vistos.filter(([e, d]) => e === 'server:update' && d.id === srv).at(-1)[1].members;
  checks.cargoAutomatico = membros()[ana.id].includes(bom);
  // o cargo ganhou poder depois: deixa de ser entregue
  await dona.pedir('role:update', { serverId: srv, roleId: bom, permissions: ['SEND_MESSAGES', 'KICK_MEMBERS'] });
  await rui.pedir('server:join', { code });
  await espera(100);
  checks.cargoQueMudouNaoVai = !membros()[rui.id].includes(bom);
  await dona.pedir('role:update', { serverId: srv, roleId: bom, permissions: ['SEND_MESSAGES'] });
  await rui.pedir('server:leave', { serverId: srv });
  checks.despedida = (await ultima()).content === 'Tchau, Rui';
  await rui.pedir('server:join', { code });

  // ---------- permissão ----------
  const pedidos = [['ver'], ['ligar', { bot: 'diversao', ligado: true }], ['configurar', { bot: 'xerife', config: {} }], ['prefixo', { prefixo: '?' }], ['salvar-meu', { nome: 'Bot', comandos: [{ gatilho: 'a', resposta: 'b' }] }], ['apagar-meu', { id: 'x' }], ['zerar-niveis'], ['chave']];
  checks.soQuemGerencia = (await Promise.all(pedidos.map(([e, d]) => P(ana, e, d)))).every(r => !r.ok && /permissão/.test(r.error));
  checks.deForaNemVe = !(await dona.pedir('bots:ver', { serverId: outro })).ok && !(await dona.pedir('bots:comandos', { serverId: outro })).ok;
  checks.suporteSoADM = !(await ana.pedir('bots:ligar', { serverId: 'srv-geral', bot: 'diversao', ligado: true })).ok && (await dona.pedir('bots:ver', { serverId: 'srv-geral' })).ok;
  checks.desligadoCala = !(await pergunta(ana, '!moeda')) && !(await pergunta(ana, '!ajuda')) && !(await P(ana, 'comandos')).comandos.length;

  // ---------- dados maliciosos ----------
  const tortos = [['ligar', { bot: '__proto__', ligado: true }], ['ligar', { bot: 'constructor', ligado: true }], ['ligar', { bot: 'diversao', ligado: 'sim' }], ['ligar', { bot: 'programador', ligado: true }], ['configurar', { bot: 'xerife', config: null }], ['configurar', { bot: 'programador', config: { hash: 'a'.repeat(64) } }],
    ['configurar', { bot: {}, config: {} }], ['prefixo', { prefixo: '<b>' }], ['prefixo', { prefixo: 'a' }], ['prefixo', { prefixo: ['!'] }], ['prefixo', {}], ['salvar-meu', { id: '__proto__', nome: 'Oi', comandos: [{ gatilho: 'a', resposta: 'b' }] }],
    ['salvar-meu', { nome: { a: 1 }, comandos: [] }], ['salvar-meu', { nome: 'Oi', comandos: 'x' }], ['salvar-meu', { nome: 'Oi', comandos: [null] }], ['salvar-meu', { nome: 'Oi', comandos: [{ gatilho: 'tem espaço', resposta: 'x' }] }],
    ['salvar-meu', { nome: 'Oi', comandos: [{ gatilho: 'dado', resposta: 'x' }] }], ['salvar-meu', { nome: 'Equipe NiteGR', comandos: [{ gatilho: 'a', resposta: 'b' }] }], ['salvar-meu', { nome: 'Oi', comandos: Array(26).fill({ gatilho: 'a', resposta: 'b' }) }], ['apagar-meu', { id: {} }]];
  const recusas = [];
  for (const [e, d] of tortos) { recusas.push((await P(dona, e, d)).ok); }
  checks.dadosTortos = recusas.every(ok => ok === false) && !(await dona.pedir('bots:ver', { serverId: { a: 1 } })).ok;
  const poluido = await P(dona, 'configurar', { bot: 'niveis', config: JSON.parse('{"intervalo":-5,"xp":{"1":999},"ligado":true,"__proto__":{"avisar":false}}') });
  checks.soOsCamposDaTela = poluido.ok && poluido.bots.niveis.intervalo === 15 && poluido.bots.niveis.ligado === false && poluido.numeros.pessoas === 0 && poluido.bots.niveis.avisar === true && ({}).avisar === undefined;

  // ---------- diversão, ritmo ----------
  for (const bot of ['diversao', 'lembretes', 'niveis', 'sorteio']) if (!(await P(dona, 'ligar', { bot, ligado: true })).ok) throw new Error('não ligou ' + bot);
  checks.dado = /^\*\*Dona\*\* jogou um dado de 6 lados: [1-6]$/.test(await pergunta(dona, '!dado')) && /2 dados de 6 lados: \d \+ \d = \*\*\d+\*\*/.test(await pergunta(ana, '!DADO 2d6')) && /de 2 a 1000/.test(await pergunta(ana, '!dado 99999'));
  checks.moeda = /cara|coroa/.test(await pergunta(ana, '!moeda'));
  checks.escolher = /\*\*(@\u200beveryone|b)\*\*/.test(await pergunta(ana, '!escolher @everyone, b'));
  // o ritmo é de 8 falas por canal e 6 comandos por pessoa a cada 10 s: segue em outro canal, com outra pessoa
  checks.bola = (await pergunta(rui, '!8ball vai chover?', sala2)).length > 5;
  checks.ppt = /Eu joguei/.test(await pergunta(rui, '!ppt pedra', sala2));
  checks.piada = /\?/.test(await pergunta(rui, '!piada', sala2));
  checks.amor = /\*\*Ana\*\* e \*\*Rui\*\*: \d+% de amor/.test(await pergunta(ana, `!amor <@${rui.id}>`, sala2)) && /Marque/.test(await pergunta(rui, '!amor <@99999>', sala2));
  const comandos = await pergunta(rui, '!ajuda', sala2);
  checks.ajuda = ['!dado', '!lembrar', '!ranking', '!sortear'].every(c => comandos.includes(c));
  await dona.pedir('message:send', { channelId: segredo, content: '!moeda' }); await dona.pedir('message:send', { channelId: avisos, content: '!moeda' });
  checks.privadoCalado = !(await historico(segredo)).some(m => m.isBot) && !(await historico(avisos)).some(m => m.isBot);

  // ---------- bot próprio ----------
  const garcom = await P(dona, 'salvar-meu', { nome: 'Garçom', icone: 'coffee', comandos: [{ gatilho: '!Cardápio', resposta: '<img src=x onerror=alert(1)> {nome}, hoje tem @everyone' }] });
  checks.criaBot = garcom.ok && garcom.meus[0].comandos[0].gatilho === 'cardapio' && garcom.meus[0].icone === 'coffee';
  checks.comandoRepetido = !(await P(dona, 'salvar-meu', { nome: 'Outro', comandos: [{ gatilho: 'cardapio', resposta: 'x' }] })).ok;
  const bia = await conta(s, 'Bia');
  await bia.pedir('server:join', { code });
  await mandar(bia, '!cardápio', sala4);
  const servido = (await historico(sala4)).at(-1);
  checks.botProprio = servido.botName === 'Garçom' && servido.botIcon === 'coffee' && servido.content === '<img src=x onerror=alert(1)> Bia, hoje tem @\u200beveryone';
  checks.comandosParaTodos = (await P(ana, 'comandos')).comandos.some(c => c.cmd === 'cardapio' && c.meu);
  checks.prefixo = (await P(dona, 'prefixo', { prefixo: '?' })).prefixo === '?' && !(await pergunta(bia, '!moeda', sala4)) && /cara|coroa/.test(await pergunta(bia, '?moeda', sala4)) && (await P(dona, 'prefixo', { prefixo: '!' })).ok;

  // ---------- lembretes, sorteio e reinício ----------
  checks.lembrarSemTempo = /Exemplo/.test(await pergunta(bia, '!lembrar', sala4));
  checks.lembra = /Eu lembro você em 1 hora/.test(await pergunta(bia, '!lembrar 1h tomar água', sala4));
  checks.lista = /1\. .*tomar água/.test(await pergunta(bia, '!lembretes', sala4));
  checks.cancela = /cancelado/.test(await pergunta(bia, '!cancelar 1', sala4));
  await pergunta(rui, '!lembrar 6s levantar', sala3);
  await pergunta(dona, '!sortear 6s Uma pizza', sala3);
  const cartaz = (await historico(sala3)).findLast(m => m.botName === 'Sorteio');
  await rui.pedir('message:react', { channelId: sala3, messageId: cartaz.id, emoji: '🎉' });
  const chave = (await P(dona, 'chave')).token;
  await espera(700);
  await parar(s);
  s = await ligar('a');
  dona = await voltar(s, dona); ana = await voltar(s, ana); rui = await voltar(s, rui);
  const bia2 = await voltar(s, bia);
  const depois = await P(dona, 'ver');
  checks.reinicio = depois.ok && depois.bots.recepcao.cargo === bom && depois.meus[0].nome === 'Garçom' && depois.bots.diversao.ligado && depois.bots.programador.temToken && depois.numeros.pessoas > 0;
  checks.hashNaoSai = !/hash|ngbot/.test(JSON.stringify([depois, dona.c.vistos]));
  for (let i = 0; i < 60 && !(await historico(sala3)).some(m => /ganhou/.test(m.content)); i++) await espera(200);
  const fim = await historico(sala3);
  checks.lembreteDepoisDoReinicio = fim.some(m => m.content === `<@${rui.id}>, lembrete: levantar`);
  checks.sorteioDepoisDoReinicio = fim.some(m => m.content === `🎉 <@${rui.id}> ganhou **Uma pizza**!`) && /encerrado/.test(fim.find(m => m.id === cartaz.id).content);
  checks.nivel = /nível \*\*0\*\*, com \d+ pontos/.test(await pergunta(ana, '!nivel')) && /1\. \*\*/.test(await pergunta(ana, '!ranking'));

  // ---------- bot de programador ----------
  const bots = [];
  const ligarBot = (token, extra = {}) => new Promise(r => { const b = io(s.url + '/bots', { transports: ['websocket'], reconnection: false, forceNew: true, auth: { token, botName: 'Robô', ...extra } }); bots.push(b); b.ouviu = []; b.on('messageCreate', d => b.ouviu.push(d)); b.once('connect', () => r(b)); b.once('connect_error', () => r(null)); });
  const falar = (b, d) => b.timeout(4000).emitWithAck('message:send', d);
  const robo = await ligarBot(chave);
  checks.chaveErrada = !!robo && !(await ligarBot('ngbot_' + '0'.repeat(48))) && !(await ligarBot('')) && !(await ligarBot({ a: 1 })) && !(await ligarBot('0'.repeat(64)));
  checks.conectado = (await P(dona, 'ver')).bots.programador.conectados === 1;
  checks.roboFala = (await falar(robo, { channelId: geral, content: 'Oi @everyone' })).ok && (await ultima()).content === 'Oi @\u200beveryone' && (await ultima()).botName === 'Robô';
  const negados = [];
  for (const d of [{ channelId: doRui, content: 'x' }, { channelId: segredo, content: 'x' }, { channelId: voz, content: 'x' }, { channelId: avisos, content: 'x' }, { channelId: 'ch-geral', content: 'x' }, { channelId: geral }, { channelId: {}, content: {} }, null]) negados.push((await falar(robo, d)).ok);
  checks.roboSoNoServidorDele = negados.every(ok => ok === false) && !(await rui.pedir('channel:open', { channelId: doRui })).messages.some(m => m.isBot);
  await mandar(ana, 'recado para o robô'); await mandar(dona, 'segredo nosso', segredo); await mandar(rui, 'em outro servidor', doRui);
  await espera(200);
  checks.roboEscutaSoOsAbertos = robo.ouviu.map(d => d.content).join('|') === 'recado para o robô' && robo.ouviu[0].serverId === srv && robo.ouviu[0].author === 'Ana';
  const geralToken = /Token para bots: (\S+)/.exec(s.log)?.[1], antigo = geralToken && await ligarBot(geralToken);
  if (antigo) antigo.emit('message:send', { channelId: doRui, content: 'bot antigo' });
  await mandar(rui, 'oi, bot antigo', doRui);
  await espera(300);
  checks.tokenGeralContinua = !!antigo && antigo.ouviu.some(d => d.content === 'oi, bot antigo') && (await rui.pedir('channel:open', { channelId: doRui })).messages.some(m => m.isBot && m.content === 'bot antigo');
  const chave2 = (await P(dona, 'chave')).token;
  await espera(200);
  checks.trocarDerruba = !robo.connected && !(await ligarBot(chave));
  const robo2 = await ligarBot(chave2);
  await P(dona, 'ligar', { bot: 'programador', ligado: false });
  await espera(200);
  checks.desligarDerruba = !!robo2 && !robo2.connected && !(await ligarBot(chave2));
  // quem criou a chave sai do servidor: ela para de valer
  const gerente = (await dona.pedir('role:create', { serverId: srv, name: 'Gerente' })).roleId;
  await dona.pedir('role:update', { serverId: srv, roleId: gerente, permissions: ['MANAGE_SERVER'] });
  await dona.pedir('member:toggle-role', { serverId: srv, targetId: bia2.id, roleId: gerente });
  const daBia = await P(bia2, 'chave'), robo3 = await ligarBot(daBia.token);
  await dona.pedir('member:kick', { serverId: srv, targetId: bia2.id });
  await espera(2500);
  checks.chaveDeQuemSaiu = daBia.ok && !('por' in daBia.bots.programador) && !!robo3 && !robo3.connected && !(await ligarBot(daBia.token)) && !(await P(dona, 'ver')).bots.programador.temToken;
  await P(dona, 'chave');

  checks.ritmoDoCanal = await (async () => { const falas = async () => (await historico(sala3)).filter(m => m.isBot).length, antes = await falas(); for (const q of [dona, ana, rui]) for (let i = 0; i < 7; i++) await mandar(q, '!moeda', sala3); const n = await falas() - antes; return n > 0 && n <= 8; })();

  // ---------- xerife ----------
  await P(dona, 'configurar', { bot: 'xerife', config: { links: true, palavras: ['bobão', 5, ''] } });
  const semServir = await Promise.all([['x'.repeat(90)], Array.from({ length: 101 }, (_, i) => 'palavra' + i), ['boa', '🍕']].map(palavras => P(dona, 'configurar', { bot: 'xerife', config: { palavras } })));
  checks.palavraRuimERecusada = semServir.every(r => !r.ok) && /use até 40 letras/.test(semServir[0].error) && /Você colocou 101/.test(semServir[1].error) && /não serve/.test(semServir[2].error) && (await P(dona, 'ver')).bots.xerife.palavras.join() === 'bobão';
  await P(dona, 'ligar', { bot: 'xerife', ligado: true });
  const total = (await historico()).length;
  const barradas = [];
  for (const t of ['entra em https://a.com', 'seu BOBÃO', 'ESCREVENDO TUDO GRITADO AQUI']) barradas.push(await mandar(ana, t));
  checks.xerifeBarra = barradas.every(r => !r.ok && /^Xerife: /.test(r.error)) && (await historico()).length === total;
  checks.donoPassa = (await mandar(dona, 'vejam https://a.com')).ok;
  const minha = await mandar(ana, 'mensagem boa');
  checks.xerifeOlhaEdicaoETopico = !(await ana.pedir('message:edit', { channelId: geral, messageId: minha.id, content: 'https://a.com' })).ok && !(await ana.pedir('thread:send', { channelId: geral, messageId: minha.id, content: 'bobão' })).ok
    && !(await ana.pedir('message:send', { channelId: geral, poll: { question: 'bobão?', options: ['a', 'b'] } })).ok;
  const repetidas = [];
  for (let i = 0; i < 5; i++) repetidas.push((await mandar(rui, 'compre já')).ok);
  checks.xerifeRepeticao = repetidas[0] && repetidas[2] && !repetidas[4];

  // ---------- limites ----------
  const cinco = [];
  for (let i = 0; i < 5; i++) cinco.push((await P(dona, 'salvar-meu', { nome: 'Bot ' + i, comandos: [{ gatilho: 'c' + i, resposta: 'x' }] })).ok);
  checks.limiteDeBots = cinco.join() === 'true,true,true,true,false';
  checks.apagaBot = (await P(dona, 'apagar-meu', { id: garcom.id })).meus.length === 4;

  // ---------- backup ----------
  await espera(700);
  const novo = await copiarPara(s, dona, 'b', (k) => {
    k.prepare("UPDATE servidores SET dados = json_set(dados, '$.bots.prefixo', '<b>', '$.bots.niveis.xp', 'x', '$.bots.xerife.palavras', json('[1,\"feio\"]')) WHERE chave = ?").run(srv);
    k.prepare("UPDATE servidores SET dados = json_set(dados, '$.bots', 7) WHERE chave = ?").run(outro);
  });
  const la = await voltar(novo, dona), v = await P(la, 'ver');
  checks.backup = v.ok && v.meus.length === 4 && v.bots.diversao.ligado && v.prefixo === '!' && v.numeros.pessoas === 0 && v.bots.xerife.palavras.join() === 'feio' && v.bots.programador.temToken;
  checks.semErroNoServidor = !/\[socket:|\[bots?\]|\[ia\]/.test(s.log + novo.log);
  for (const b of bots) b.close();
});
