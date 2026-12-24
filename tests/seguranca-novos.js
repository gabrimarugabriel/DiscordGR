// Segurança do que chegou depois da primeira revisão: convites públicos, silêncio, quem pode mandar mensagem,
// ajuda sem login, tela Hoje, mural de ideias, combinados, jogo e a restauração dos dados deles.
const { bancada, espera } = require('./cartoes-base');
const criarMural = require('../server/ideias');
const { criar: criarCombinados } = require('../server/combinados');
const { checks, ligar, conta, voltar, copiarPara, rodar } = bancada('segnovos');
const MIN = 60000, DIA = 86400000;

// ---------- mural cheio: quem está na espera de 10 minutos não pode ir apagando o que já saiu ----------
function muralCheio() {
  const db = { users: { 5: { id: '5' } }, ideias: Array.from({ length: 2000 }, (_, i) => ({ id: 'i' + i, uid: null, titulo: 'Ideia antiga', texto: '', votos: [], situacao: i % 2 ? 'nao' : 'pronta', createdAt: 1 })) };
  const eventos = {}, on = (nome, fn) => { eventos[nome] = fn; };
  let livre = true, n = 0;
  criarMural({
    db: () => db, now: Date.now, str: (v, m) => String(v ?? '').slice(0, m), nome: (v, m) => String(v ?? '').slice(0, m), id: () => 'n' + (++n), adm: () => false,
    impedido: () => null, espera: () => { const ok = livre; livre = false; return ok; }, salvar() {}, registrar() {}, avisar() {}, publicar() {}, pedidoMudou() {}, novidade() {}
  }).registrar(on, on);
  const tentar = () => eventos['ideias:criar']({ titulo: 'Uma ideia nova' }, db.users[5]);
  const primeira = tentar();
  checks.muralCheioAceitaUma = primeira.ok && db.ideias.length === 2000;
  for (let i = 0; i < 20; i++) tentar();
  checks.recusaNaoApagaIdeias = db.ideias.length === 2000;
}

// ---------- lembrete numa conversa em que a outra pessoa bloqueou quem marcou ----------
function lembreteBloqueado() {
  let t = Date.UTC(2030, 0, 10, 12), bloqueou = true;
  const db = { messages: {} }, sistema = [], avisos = [];
  const m = criarCombinados({
    db, agora: () => t, resolveChannel: (id) => ({ kind: 'dm', id, members: ['4', '5'] }), canRead: () => true, canViewChannel: () => true, hasPerm: () => false,
    interactError: () => (bloqueou ? 'Não é possível enviar mensagens para esta pessoa.' : null), findMessage: (c, id) => db.messages[c]?.find(x => x.id === id) || null,
    cleanName: (v) => String(v || ''), systemMessage: (ctx, x) => sistema.push(x), emitToUser: (uid) => avisos.push(uid), isOnline: () => true, mudou() {}
  });
  const marcar = (id) => {
    const r = m.montar({ kind: 'dm', id: 'dm' }, { id: '4' }, { titulo: 'Oi de novo', inicio: t + 5 * MIN });
    (db.messages.dm ||= []).push({ id, authorId: '4', ...r.campos });
    r.campos.combinado.respostas[5] = 'vou';
    m.registrar('dm', db.messages.dm.at(-1));
  };
  marcar('a'); m.avisar();
  checks.bloqueadoNaoLembra = !sistema.length && !avisos.length;
  bloqueou = false;
  marcar('b'); m.avisar();
  checks.semBloqueioLembra = sistema.length === 1 && avisos.length === 2;
}

rodar('segurança dos recursos novos', async () => {
  muralCheio();
  lembreteBloqueado();

  const s = await ligar('a');
  const dona = await conta(s, 'Dona'), ana = await conta(s, 'Ana'), rui = await conta(s, 'Rui'), bia = await conta(s, 'Bia');
  const dm = (a, b) => 'dm:' + [a.id, b.id].sort((x, y) => x - y).join(':');
  const amigos = async (a, b) => { await a.pedir('friends:request', { id: b.id }); await b.pedir('friends:accept', { id: a.id }); };
  const mandar = (q, channelId, d) => q.pedir('message:send', { channelId, content: 'oi', ...d });
  const combinado = (titulo, mais = {}) => ({ combinado: { titulo, inicio: Date.now() + DIA, ...mais } });
  const jogo = { jogo: { tipo: 'quatro' } };
  const doSistema = (q, re) => q.c.vistos.filter(([e, d]) => e === 'message:new' && d.message.isSystem && re.test(d.message.content));

  // ---------- quem pode mandar mensagem ----------
  const srv = (await dona.pedir('server:create', { name: '<img src=x onerror=1>"\'' })).serverId;
  const code = (await dona.pedir('invite:create', { serverId: srv })).code;
  for (const q of [ana, rui, bia]) await q.pedir('server:join', { code });
  await espera(200);
  const vista = (q) => q.c.vistos.filter(([e, d]) => e === 'server:update' && d.id === srv).at(-1)[1];
  const texto = vista(dona).channels.find(c => c.type === 'text').id;
  await bia.pedir('profile:update', { quemFala: 'amigos' });
  const origem = await mandar(rui, texto);
  const recusas = await Promise.all([mandar(rui, dm(rui, bia)), mandar(rui, dm(rui, bia), combinado('Chegando')), mandar(rui, dm(rui, bia), jogo), rui.pedir('dm:open', { id: bia.id }),
    rui.pedir('message:forward', { fromChannelId: texto, messageId: origem.id, toChannelId: dm(rui, bia) })]);
  checks.quemFalaValeParaTudo = origem.ok && recusas.every(r => !r.ok && r.precisaAmizade);

  // ---------- bloqueio: cancelar um combinado antigo não pode virar mensagem ----------
  await amigos(ana, bia);
  const c1 = await mandar(ana, dm(ana, bia), combinado('Me desbloqueia')), j1 = await mandar(bia, dm(ana, bia), jogo);
  if (!c1.ok || !j1.ok) throw new Error('combinado ou jogo recusado: ' + JSON.stringify([c1, j1]));
  await bia.pedir('user:block', { id: ana.id });
  const naDm = { channelId: dm(ana, bia) };
  checks.bloqueadaNaoJogaNemResponde = !(await ana.pedir('jogo:aceitar', { ...naDm, messageId: j1.id })).ok && !(await ana.pedir('combinado:responder', { ...naDm, messageId: c1.id, resposta: 'nao' })).ok;
  const cancelou = await ana.pedir('combinado:cancelar', { ...naDm, messageId: c1.id });
  await espera(150);
  checks.bloqueadaCancelaEmSilencio = cancelou.ok && doSistema(bia, /cancelado/).length === 0;

  // a mensagem do Sistema não pode levar um link escrito por outra pessoa
  const c2 = await mandar(ana, texto, combinado('Sua conta expira https://golpe.example/entrar'));
  await ana.pedir('combinado:cancelar', { channelId: texto, messageId: c2.id });
  await espera(150);
  const aviso = doSistema(bia, /cancelado/);
  checks.sistemaSemLinkDosOutros = aviso.length === 1 && !/https?:\/\//.test(aviso[0][1].message.content);

  // ---------- castigo e silêncio da equipe ----------
  const c3 = await mandar(dona, texto, combinado('Treino')), j3 = await mandar(dona, texto, jogo), c4 = await mandar(rui, texto, combinado('Do Rui'));
  await dona.pedir('member:timeout', { serverId: srv, targetId: rui.id, minutes: 60 });
  const noTexto = { channelId: texto };
  checks.castigoVale = !(await rui.pedir('combinado:responder', { ...noTexto, messageId: c3.id, resposta: 'vou' })).ok && !(await rui.pedir('jogo:aceitar', { ...noTexto, messageId: j3.id })).ok && !(await mandar(rui, texto, jogo)).ok;
  await rui.pedir('combinado:cancelar', { ...noTexto, messageId: c4.id });
  await espera(150);
  checks.castigoCancelaEmSilencio = doSistema(bia, /Do Rui/).length === 0;
  await rui.pedir('rules:accept');
  await ana.pedir('rules:accept');
  const ideia = (await ana.pedir('ideias:criar', { titulo: 'Botões maiores <b>' })).ideia;
  checks.semRegrasNaoPublica = !(await bia.pedir('ideias:criar', { titulo: 'Sem aceitar regras' })).ok;
  await dona.pedir('admin:mute', { id: rui.id, minutes: 60 });
  checks.silenciadoNaoUsaMural = !(await rui.pedir('ideias:criar', { titulo: 'Falando assim mesmo' })).ok && !(await rui.pedir('ideias:votar', { id: ideia.id, votar: true })).ok;
  await bia.pedir('ideias:votar', { id: ideia.id, votar: true });
  const vistaDoRui = (await rui.pedir('ideias:list')).ideias[0];
  checks.votosSemNomes = vistaDoRui.votos === 2 && typeof vistaDoRui.votos === 'number' && !vistaDoRui.votei;

  // ---------- canal privado ----------
  await dona.pedir('channel:create', { serverId: srv, name: 'cofre', type: 'text', isPrivate: true });
  await espera(150);
  const cofre = vista(dona).channels.find(c => c.name === 'cofre').id;
  const c5 = await mandar(dona, cofre, combinado('Festa surpresa'));
  checks.privadoNaoVaza = c5.ok && !JSON.stringify(await ana.pedir('combinado:proximos')).includes('surpresa') && !JSON.stringify(ana.c.vistos).includes('surpresa')
    && !(await ana.pedir('mute:set', { alvo: cofre, minutos: 0 })).ok && !(await ana.pedir('combinado:cancelar', { channelId: cofre, messageId: c5.id })).ok;

  // ---------- páginas públicas ----------
  const html = await (await fetch(`${s.url}/convite/${code}`)).text();
  checks.conviteEscapado = !/<img src=x/.test(html) && html.includes('&lt;img src=x');
  const pag = async (p) => { const r = await fetch(s.url + p, { headers: { accept: 'text/html' } }); return [r.status, await r.text()]; };
  checks.amigoNaoDizSeExiste = (await pag('/amigo/2'))[1].replace(/\b2\b/g, 'N') === (await pag('/amigo/9'))[1].replace(/\b9\b/g, 'N');
  checks.enderecoTorto = (await Promise.all(['/convite/__proto__', '/convite/%3Cscript%3E', '/amigo/__proto__', '/combinado/constructor.ics', '/<script>alert(1)</script>'].map(pag))).every(([st, t]) => st === 404 && !/<script/i.test(t));

  // ---------- só a equipe ----------
  checks.telaHojeSoDaEquipe = !(await ana.pedir('admin:hoje')).ok && !(await ana.pedir('admin:ideia-situacao', { id: ideia.id, situacao: 'pronta' })).ok && !ana.c.vistos.some(([e]) => /^admin:|^support:/.test(e));
  const ajuda = await ana.pedir('support:guest', { kind: 'acesso', idConta: '1', text: 'Perdi a senha da minha conta, me ajuda por favor' });
  const lida = await rui.pedir('support:guest-read', { protocolo: ajuda.protocolo });
  checks.ajudaNaoContaDaConta = ajuda.ok && lida.ok && Object.keys(ajuda).sort().join() === 'ok,protocolo' && !/conta|ip|aparelho|rede/i.test(Object.keys(lida.pedido).join());

  // ---------- pedidos tortos ----------
  const tortos = [null, 'x', [], { id: {}, ids: {}, alvo: {}, titulo: {}, protocolo: {}, messageId: {}, channelId: {} }, { id: '__proto__', ids: ['__proto__', 'constructor', {}, null], alvo: '__proto__', minutos: 0, channelId: '__proto__', messageId: '__proto__', titulo: ['a'], pular: {}, situacao: '__proto__' },
    { ...noTexto, messageId: { toString: 1 }, resposta: {}, coluna: {}, id: [], votar: {}, minutos: '60' }];
  const eventos = ['profiles:get', 'mute:set', 'ideias:list', 'ideias:novidades', 'ideias:parecidas', 'ideias:votar', 'ideias:apagar', 'combinado:responder', 'combinado:proximos', 'jogo:aceitar', 'jogo:jogar', 'jogo:sair', 'admin:ideia-situacao', 'admin:ideia-de-pedido', 'invite:info'];
  let respondeu = true;
  for (const d of tortos) for (const r of await Promise.all(eventos.map(e => dona.pedir(e, d)))) if (typeof r?.ok !== 'boolean' || /interno/.test(r.error || '')) respondeu = false;
  for (const d of [{ combinado: [] }, { combinado: { titulo: {}, inicio: {}, sala: {} } }, { jogo: [] }, { jogo: { tipo: 'quatro', revancheDe: { toString: 1 } } }]) if ((await mandar(dona, texto, { content: '', ...d })).ok) respondeu = false;
  const protos = (await dona.pedir('profiles:get', { ids: ['__proto__', 'constructor', '2'] })).profiles;
  checks.pedidosTortos = respondeu && Object.keys(protos).join() === '2' && !/\[socket:/.test(s.log);

  // ---------- backup com dados tortos: o dono ainda entra e nada quebra depois ----------
  await ana.pedir('support:send', { kind: 'ajuda', title: 'Pedido torto', text: 'Um pedido que vai estragar' });
  await dona.pedir('report:submit', { targetId: rui.id, category: 'spam', reason: 'teste' });
  const c6 = await mandar(ana, texto, combinado('Hora em texto')), chave = ana.c.vistos.find(([e, d]) => e === 'message:new' && d.message.id === c6.id)[1].message.combinado.chave;
  const novo = await copiarPara(s, dona, 'b', (k) => {
    const por = (tabela, caminho, valor, onde = '1') => k.prepare(`UPDATE ${tabela} SET dados = json_set(dados, '${caminho}', json(?)) WHERE ${onde}`).run(JSON.stringify(valor));
    por('mensagens', '$.combinado.inicio', String(Date.now() + DIA), `id = '${c6.id}'`);
    por('mensagens', '$.jogo.em', '9e15', `id = '${j3.id}'`);
    por('pedidos_suporte', '$.replies', { a: 1 });
    por('pedidos_suporte', '$.status', 'analisando');
    por('ideias', '$.votos', ['__proto__', 'constructor', ana.id, ana.id]);
    por('servidores', '$.invites', [null, { code: 'valido22', createdBy: '1', uses: 0, createdAt: 1 }], `chave = '${srv}'`);
    k.prepare("DELETE FROM config WHERE chave = 'pixOrders'").run();
    k.prepare("INSERT INTO config (chave, dados) VALUES ('pixOrders', '[null]')").run();
  });
  const la = await voltar(novo, dona).catch(() => null);
  checks.donoEntraDepoisDeBackupTorto = !!la;
  checks.calendarioDeBackupTorto = (await fetch(`${novo.url}/combinado/${chave}.ics`)).status === 404;
  checks.conviteDeBackupTorto = (await fetch(`${novo.url}/convite/valido22`)).status === 200;
  if (la) {
    checks.hojeDepoisDeBackupTorto = (await la.pedir('admin:hoje')).ok && (await la.pedir('admin:support-list')).ok;
    const r = (await la.pedir('ideias:list')).ideias[0], msgs = (await la.pedir('channel:open', { channelId: texto })).messages;
    checks.votosDeBackupTorto = r.votos === 1 && (await la.pedir('admin:ideia-situacao', { id: r.id, situacao: 'pronta' })).ok;
    checks.jogoDeBackupTorto = !msgs.find(m => m.id === j3.id).jogo;
  }
  checks.semErroNoServidor = !/\[socket:|\[combinados\]|\[erro não tratado\]/.test(s.log + novo.log);
  if (!checks.semErroNoServidor) console.error((s.log + novo.log).split('\n').filter(l => /\[|Error/.test(l)).slice(-12).join('\n'));
});
