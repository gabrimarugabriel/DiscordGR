// Combinados: limites, respostas, quem não tem acesso, lembrete uma vez só, calendário, reinício e backup.
const { bancada, espera } = require('./cartoes-base');
const { criar, conferir, ics } = require('../server/combinados');
const { checks, ligar, parar, conta, voltar, copiarPara, rodar } = bancada('comb');
const MIN = 60000, DIA = 86400000;

// desfaz o arquivo como um calendário faria: junta as linhas partidas e tira as barras
function lerIcs(texto) {
  const campos = {};
  for (const l of texto.replace(/\r\n /g, '').split('\r\n')) { const i = l.indexOf(':'); if (i > 0) (campos[l.slice(0, i)] ||= []).push(l.slice(i + 1).replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? '\n' : c))); }
  return campos;
}

// ---------- regras com o relógio na mão ----------
function comRelogio() {
  let t = Date.UTC(2030, 0, 10, 12);
  const db = { messages: {} }, avisos = [], sistema = [], salvos = [];
  const m = criar({
    db, agora: () => t, resolveChannel: (id) => (db.messages[id] ? { kind: id === 's' ? 'server' : 'group', id, members: ['1', '2', '3', '4'] } : null), canRead: (uid, ctx) => !!ctx && uid !== '9',
    canViewChannel: () => true, hasPerm: () => false, interactError: () => null, findMessage: (c, id) => db.messages[c]?.find(x => x.id === id) || null,
    cleanName: (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n), systemMessage: (ctx, x) => sistema.push(x), emitToUser: (uid, ev, d) => avisos.push([uid, d.text]),
    isOnline: (uid) => uid !== '3', mudou: (ctx, msg) => salvos.push(msg.id)
  });
  db.messages.c = [];
  let n = 0;
  const marcar = (d, uid = '1') => {
    const r = m.montar({ kind: 'group', id: 'c' }, { id: uid }, { titulo: 'Noite de jogos', inicio: t + DIA, ...d });
    if (r.error) return r;
    const msg = { id: 'm' + (++n), authorId: uid, content: r.texto, ...r.campos };
    db.messages.c.push(msg);
    m.registrar('c', msg);
    return msg;
  };
  checks.recusaPassado = !!marcar({ inicio: t - 1 }).error && !!marcar({ inicio: t }).error;
  checks.recusaMaisDeUmAno = !!marcar({ inicio: t + 367 * DIA }).error && !marcar({ inicio: t + 364 * DIA }).error;
  checks.recusaTorto = [{ inicio: 'amanhã' }, { inicio: NaN }, { inicio: {} }, { titulo: 'oi' }, { titulo: '' }, { minutos: 14 }, { minutos: 721 }, { minutos: '60' }, { minutos: 20.5 }].every(d => marcar(d).error);
  const c = marcar({ inicio: t + 30 * MIN, titulo: 'Treino @everyone **já**' });
  checks.naoChamaTodos = !/@everyone/.test(c.content) && c.combinado.titulo === 'Treino @everyone **já**';
  Object.assign(c.combinado.respostas, { 2: 'talvez', 3: 'vou', 4: 'nao' });
  m.avisar();
  checks.semAvisoAntesDaHora = !sistema.length;
  t += 20 * MIN;
  m.avisar(); m.avisar(); t += MIN; m.avisar();
  checks.avisaUmaVezSo = sistema.length === 1 && /começa em 10 min/.test(sistema[0]) && !/@everyone/.test(sistema[0]) && c.combinado.avisado && salvos.includes(c.id);
  checks.avisaSoQuemVaiEEstaOnline = avisos.map(a => a[0]).join() === '1,2';
  // em servidor, quem respondeu e está fora é marcado: a menção conta como aviso ao voltar
  const noServidor = { ...marcar({ inicio: t + 5 * MIN }) };
  db.messages.c.pop();
  db.messages.s = [noServidor];
  noServidor.combinado = { ...noServidor.combinado, chave: 'c'.repeat(24), respostas: { 1: 'vou', 3: 'talvez', 9: 'vou' } };
  m.registrar('s', noServidor);
  m.avisar(); m.avisar();
  checks.marcaQuemEstaFora = sistema.length === 2 && sistema.pop().endsWith('começa em 5 min. <@3>');
  delete db.messages.s;
  const antigo = marcar({ inicio: t + 5 * MIN });
  t += 6 * MIN;
  m.refazer(); m.avisar();
  checks.atrasadoFicaSemAviso = sistema.length === 1 && !antigo.combinado.avisado;
  const apagado = marcar({ inicio: t + 5 * MIN });
  db.messages.c = db.messages.c.filter(x => x !== apagado);
  m.avisar();
  checks.apagadoNaoAvisa = sistema.length === 1;
  for (let i = 0; i < 10; i++) marcar({}, '5');
  checks.maximoDezPorPessoa = /10 combinados/.test(marcar({}, '5').error || '') && !marcar({}, '6').error;
  db.messages.c = db.messages.c.filter(x => x.authorId !== '5' || x.id === 'm20');
  checks.apagadosLiberamVaga = !marcar({}, '5').error;
  checks.semAcessoNaoVeProximos = m.proximos({ id: '9', blocked: [] }).proximos.length === 0 && m.proximos({ id: '2', blocked: ['5', '6', '1'] }).proximos.length === 0;

  const titulo = 'Pizza, refri; e "filme"\\série — ação e coração até bem tarde na casa da Conceição';
  const cru = ics({ titulo: titulo + '\ncom quebra', onde: 'Rua A, 10; fundos', inicio: Date.UTC(2030, 4, 3, 0, 30), minutos: 90, chave: 'a'.repeat(24) });
  const f = lerIcs(cru);
  checks.icsEscapado = f.SUMMARY[0] === titulo + '\ncom quebra' && f.LOCATION[0] === 'Rua A, 10; fundos' && /Pizza\\, refri\\; e/.test(cru);
  checks.icsLinhasCurtas = cru.split('\r\n').every(l => Buffer.byteLength(l) <= 75) && !/[^\r]\n/.test(cru);
  checks.icsHoras = f.DTSTART[0] === '20300503T003000Z' && f.DTEND[0] === '20300503T020000Z' && f.TRIGGER[0] === '-PT10M' && f.UID.length === 1;

  const bom = { titulo: 'a b c', inicio: 5, minutos: 60, onde: '', sala: null, chave: 'b'.repeat(24), respostas: { 1: 'vou', __proto__x: 'vou', 2: '<b>' }, extra: 1 };
  checks.confereCartao = JSON.stringify(conferir(bom)?.respostas) === '{"1":"vou"}' && conferir(bom).extra === undefined;
  checks.cartaoTortoSai = [null, 5, {}, { ...bom, inicio: 1e300 }, { ...bom, minutos: 'x' }, { ...bom, titulo: {} }, { ...bom, chave: '../x' }].every(x => conferir(x) === null);
}

rodar('combinados', async () => {
  comRelogio();
  let s = await ligar('a');
  let dona = await conta(s, 'Dona'), ana = await conta(s, 'Ana'), rui = await conta(s, 'Rui');
  const srv = (await dona.pedir('server:create', { name: 'Turma' })).serverId;
  if (!srv) throw new Error('servidor não criado');
  const vista = () => dona.c.vistos.filter(([e, d]) => e === 'server:update' && d.id === srv).at(-1)[1];
  await dona.pedir('channel:create', { serverId: srv, name: 'Mesa', type: 'voice' });
  await dona.pedir('channel:create', { serverId: srv, name: 'cofre', type: 'text', isPrivate: true });
  await dona.pedir('channel:create', { serverId: srv, name: 'Sala secreta', type: 'voice', isPrivate: true });
  await espera(200);
  const canais = vista().channels, texto = canais.find(c => c.type === 'text' && !c.isPrivate).id, mesa = canais.find(c => c.name === 'Mesa').id;
  const cofre = canais.find(c => c.name === 'cofre').id, secreta = canais.find(c => c.name === 'Sala secreta').id;
  const conv = await dona.pedir('invite:create', { serverId: srv });
  checks.entrou = (await ana.pedir('server:join', { code: conv.code || conv.invite?.code })).ok;

  const inicio = Date.now() + 5 * MIN + 2000;
  const marcar = (quem, channelId, combinado) => quem.pedir('message:send', { channelId, content: 'ignorado', combinado });
  const m = await marcar(dona, texto, { titulo: 'Treino, sério; <img src=x>', inicio, minutos: 45, sala: mesa });
  checks.marcou = m.ok === true;
  await espera(100);
  const recebida = ana.c.vistos.find(([e, d]) => e === 'message:new' && d.message.id === m.id)?.[1].message;
  checks.textoParaAppAntigo = /^Combinado: Treino, sério.*\n.*às \d\d:\d\d \(horário de Brasília\)\nOnde: Mesa$/.test(recebida?.content || '') && recebida.combinado.minutos === 45 && recebida.combinado.respostas[dona.id] === 'vou';
  const secreto = await marcar(dona, texto, { titulo: 'Na sala secreta', inicio: Date.now() + DIA, sala: secreta });
  await espera(100);
  checks.salaPrivadaSemNome = secreto.ok && !JSON.stringify(ana.c.vistos.find(([e, d]) => e === 'message:new' && d.message.id === secreto.id)[1]).includes('Sala secreta');
  checks.salaDeOutroLugar = !(await marcar(ana, texto, { titulo: 'Sala que não vejo', inicio, sala: secreta })).ok && !(await marcar(ana, 'ch-geral', { titulo: 'Outro servidor', inicio, sala: mesa })).ok;

  const responder = (quem, messageId, resposta, channelId = texto) => quem.pedir('combinado:responder', { channelId, messageId, resposta });
  const respostas = async () => (await dona.pedir('channel:open', { channelId: texto })).messages.find(x => x.id === m.id).combinado.respostas;
  checks.responde = (await responder(ana, m.id, 'talvez')).ok && (await respostas())[ana.id] === 'talvez';
  checks.trocaResposta = (await responder(ana, m.id, 'vou')).ok && (await respostas())[ana.id] === 'vou';
  checks.mesmaRespostaTira = (await responder(ana, m.id, 'vou')).ok && !(ana.id in await respostas());
  checks.respostaInvalida = !(await responder(ana, m.id, '__proto__')).ok && !(await responder(ana, m.id, { a: 1 })).ok && !(await responder(ana, 'nada', 'vou')).ok;
  checks.semAcessoNaoResponde = !(await responder(rui, m.id, 'vou')).ok;
  const priv = await marcar(dona, cofre, { titulo: 'Só para mim', inicio: Date.now() + 2 * DIA });
  checks.canalPrivado = priv.ok && !(await responder(ana, priv.id, 'vou', cofre)).ok && !(await marcar(ana, cofre, { titulo: 'Invasão', inicio })).ok;
  const lista = async (q) => (await q.pedir('combinado:proximos')).proximos.map(x => x.messageId);
  checks.proximosDeCadaUm = (await lista(dona)).join() === [m.id, secreto.id, priv.id].join() && (await lista(ana)).join() === [m.id, secreto.id].join() && (await lista(rui)).length === 0;
  checks.cartaoNaoSeEdita = !(await dona.pedir('message:edit', { channelId: texto, messageId: m.id, content: 'outro' })).ok;
  checks.soQuemMarcouCancela = !(await ana.pedir('combinado:cancelar', { channelId: texto, messageId: m.id })).ok;

  // calendário sem estar na conta
  const url = (c) => `${s.url}/combinado/${c.chave}.ics`;
  let r = await fetch(url(recebida.combinado)), corpo = await r.text();
  checks.calendario = r.status === 200 && r.headers.get('content-type').startsWith('text/calendar') && lerIcs(corpo).SUMMARY[0] === 'Treino, sério; <img src=x>' && lerIcs(corpo).LOCATION[0] === 'Mesa' && !/Dona|Ana/.test(corpo);
  checks.chaveErrada = (await fetch(`${s.url}/combinado/${'0'.repeat(24)}.ics`)).status === 404 && (await fetch(`${s.url}/combinado/__proto__.ics`)).status === 404;

  // o relógio de verdade passa a cada 15 s
  await responder(ana, m.id, 'vou');
  for (let i = 0; i < 40 && !ana.c.vistos.some(([e]) => e === 'app:notify'); i++) await espera(500);
  await espera(500);
  const lembretes = (q) => q.c.vistos.filter(([e, d]) => e === 'message:new' && d.message.isSystem && /começa em/.test(d.message.content)).length;
  checks.lembreteChega = ana.c.vistos.filter(([e]) => e === 'app:notify').length === 1 && lembretes(ana) === 1;

  // reinício: a lista volta e o aviso não se repete
  await espera(600);
  await parar(s);
  s = await ligar('a');
  dona = await voltar(s, dona); ana = await voltar(s, ana); rui = await voltar(s, rui);
  checks.reinicioMantemLista = (await lista(ana)).join() === [m.id, secreto.id].join() && (await respostas())[ana.id] === 'vou';
  checks.reinicioMantemCalendario = (await fetch(url(recebida.combinado))).status === 200;
  await espera(16000);
  checks.naoAvisaDeNovo = lembretes(ana) === 0 && !ana.c.vistos.some(([e]) => e === 'app:notify');

  // backup restaurado em outro servidor; um cartão estragado no caminho vira só texto
  const novo = await copiarPara(s, dona, 'b', (k) => k.prepare('UPDATE mensagens SET dados = json_set(dados, \'$.combinado.inicio\', \'ontem\') WHERE id = ?').run(secreto.id));
  const la = await voltar(novo, dona);
  const msgs = (await la.pedir('channel:open', { channelId: texto })).messages;
  checks.backupMantemCartao = msgs.find(x => x.id === m.id)?.combinado?.respostas[ana.id] === 'vou' && (await lista(la)).join() === [m.id, priv.id].join();
  checks.backupCartaoEstragado = msgs.some(x => x.id === secreto.id && !x.combinado && /^Combinado: Na sala/.test(x.content));
  checks.backupMantemCalendario = (await fetch(`${novo.url}/combinado/${recebida.combinado.chave}.ics`)).status === 200;

  // cancelar e apagar
  checks.cancela = (await dona.pedir('combinado:cancelar', { channelId: texto, messageId: m.id })).ok && !(await responder(ana, m.id, 'nao')).ok && (await fetch(url(recebida.combinado))).status === 404;
  await espera(100);
  checks.avisaCancelamento = ana.c.vistos.some(([e, d]) => e === 'message:new' && /foi cancelado/.test(d.message.content)) && ana.c.vistos.some(([e, d]) => e === 'message:updated' && /^Combinado cancelado/.test(d.message.content));
  await dona.pedir('message:delete', { channelId: texto, messageId: secreto.id });
  checks.apagadoSaiDaLista = (await lista(ana)).length === 0;
  const dm = `dm:${dona.id}:${ana.id}`, p = await marcar(ana, dm, { titulo: 'Conversa a dois', inicio: Date.now() + DIA, onde: 'Praça' });
  checks.conversaParticular = p.ok && (await responder(dona, p.id, 'vou', dm)).ok && !(await responder(rui, p.id, 'vou', dm)).ok && !(await marcar(ana, dm, { titulo: 'Sala em conversa', inicio: Date.now() + DIA, sala: mesa })).ok;
  checks.semErroNoServidor = !/\[socket:|\[combinados\]/.test(s.log + novo.log);
});
