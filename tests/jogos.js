// Ligue Quatro: regras do tabuleiro, vez, quem pode jogar, limite por conversa, revanche, reinício e backup.
const { bancada, espera } = require('./cartoes-base');
const { criar, conferir, cai, linhaDe } = require('../server/jogos');
const { checks, ligar, parar, conta, voltar, copiarPara, rodar } = bancada('jogos');

// ---------- tabuleiro e relógio sem servidor ----------
function regras() {
  const V = '.'.repeat(42), por = (casas, i, l) => casas.slice(0, i) + l + casas.slice(i + 1);
  let t = 1e12;
  const db = { messages: { c: [] }, users: { 1: { displayName: '@everyone', blocked: [] }, 2: { displayName: 'Bia', blocked: [] }, 3: { displayName: 'Rui', blocked: ['1'] } } };
  const ctx = { id: 'c', kind: 'group', members: ['1', '2', '3'] }, eu = (id) => ({ id, ...db.users[id] });
  const m = criar({ db, agora: () => t, findMessage: (c, id) => db.messages[c].find(x => x.id === id) || null, canRead: () => true, interactError: () => null, emitToUser() {}, mudou() {} });
  let n = 0;
  const nova = (id = '1', d = {}) => { const r = m.montar(ctx, eu(id), { tipo: 'quatro', ...d }); if (r.error) return r; const msg = { id: 'm' + (++n), content: r.texto, ...r.campos }; db.messages.c.push(msg); r.depois(); return msg; };
  const partida = (jogadas) => { const g = nova(); m.aceitar(ctx, g, eu('2')); for (const c of jogadas) { const r = m.jogar(ctx, g, eu(g.jogo[g.jogo.vez]), c); if (r?.error) throw new Error(r.error); } return g; };

  checks.fichaCaiNoFundo = cai(V, 3) === 38 && cai(por(V, 38, 'a'), 3) === 31;
  checks.deitada = partida([0, 0, 1, 1, 2, 2, 3]).jogo.fim === 'b'; // quem topou (b) começa
  const emPe = partida([5, 0, 5, 0, 5, 0, 5]);
  checks.emPe = emPe.jogo.fim === 'b' && emPe.jogo.linha.join() === '19,26,33,40' && /Bia venceu/.test(emPe.content);
  checks.diagonal = partida([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]).jogo.fim === 'b' && partida([6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3]).jogo.fim === 'b';
  checks.naoDaAVolta = !linhaDe([4, 5, 6, 7].reduce((c, i) => por(c, i, 'a'), V), 6); // fim de uma linha com começo da outra
  const cheia = partida([0, 0, 0, 0, 0, 0]);
  checks.colunaCheia = /cheia/.test(m.jogar(ctx, cheia, eu('2'), 0).error);
  m.sair(ctx, cheia, eu('2'));
  // colunas em pares alternados enchem o tabuleiro sem quatro em linha
  const empate = partida([0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 2, 3, 2, 3, 3, 2, 3, 2, 2, 3, 2, 3, 4, 5, 4, 5, 5, 4, 5, 4, 4, 5, 4, 5, 6, 6, 6, 6, 6, 6]);
  checks.empate = empate.jogo.fim === 'empate' && !empate.jogo.casas.includes('.');
  checks.nomeNaoChama = !/@everyone/.test(empate.content);

  const g = nova();
  checks.bloqueadoNaoTopa = !!m.aceitar(ctx, g, eu('3')).error && !!m.aceitar(ctx, g, eu('1')).error;
  nova(); nova();
  checks.tresPorConversa = /3 partidas/.test(nova('2').error);
  t += 86400000;
  checks.paradaNaoSegueNemOcupa = /parada/.test(m.aceitar(ctx, g, eu('2')).error) && !nova('2').error;
  const boa = { ...emPe.jogo, extra: 1 };
  checks.confere = conferir(boa)?.fim === 'b' && conferir(boa).extra === undefined;
  checks.tortaSai = [null, {}, { ...boa, casas: 'x'.repeat(42) }, { ...boa, a: 1 }, { ...boa, b: '<b>' }, { ...boa, vez: 'c' }, { ...boa, fim: 'x' }, { ...boa, tipo: 'dama' }].every(x => conferir(x) === null);
}

rodar('jogos', async () => {
  regras();
  let s = await ligar('a');
  let dona = await conta(s, 'Dona'), ana = await conta(s, 'Ana'), rui = await conta(s, 'Rui');
  const dm = `dm:${dona.id}:${ana.id}`;
  const desafiar = (q, channelId, mais = {}) => q.pedir('message:send', { channelId, jogo: { tipo: 'quatro', ...mais } });
  const jogar = (q, messageId, coluna, channelId = dm) => q.pedir('jogo:jogar', { channelId, messageId, coluna });
  const ver = async (q, id, channelId = dm) => (await q.pedir('channel:open', { channelId })).messages.find(m => m.id === id);

  const d = await desafiar(dona, dm);
  checks.desafio = d.ok && /^Dona quer jogar Ligue Quatro/.test((await ver(ana, d.id)).content);
  checks.jogoDesconhecido = !(await dona.pedir('message:send', { channelId: dm, jogo: { tipo: '__proto__' } })).ok;
  checks.antesDeTopar = !(await jogar(dona, d.id, 0)).ok;
  checks.deForaNaoEntra = !(await rui.pedir('jogo:aceitar', { channelId: dm, messageId: d.id })).ok && !(await jogar(rui, d.id, 0)).ok && !(await rui.pedir('jogo:sair', { channelId: dm, messageId: d.id })).ok;
  checks.topa = (await ana.pedir('jogo:aceitar', { channelId: dm, messageId: d.id })).ok && !(await ana.pedir('jogo:aceitar', { channelId: dm, messageId: d.id })).ok;
  checks.vez = !(await jogar(dona, d.id, 0)).ok && (await jogar(ana, d.id, 0)).ok && !(await jogar(ana, d.id, 0)).ok;
  checks.colunaTorta = (await Promise.all([-1, 7, 1.5, '1', null, {}].map(c => jogar(dona, d.id, c)))).every(r => !r.ok);
  await espera(100);
  checks.vezNaPrimeiraTela = await (async () => {
    const [d1, a1] = await Promise.all([dona, ana].map(async q => (await q.pedir('combinado:proximos')).jogos));
    const quem = d1.length ? [d1, ana] : [a1, dona];
    return d1.length + a1.length === 1 && quem[0][0].messageId === d.id && quem[0][0].contra === quem[1].id && !quem[0][0].desafio && !(await rui.pedir('combinado:proximos')).jogos.length;
  })();
  checks.avisaAVez = dona.c.vistos.filter(([e, x]) => e === 'jogo:vez' && x.contra === ana.id && !x.fim).length === 2;
  checks.naoSeEdita = !(await dona.pedir('message:edit', { channelId: dm, messageId: d.id, content: 'venci' })).ok;

  // reinício no meio da partida
  await jogar(dona, d.id, 1);
  await espera(700);
  await parar(s);
  s = await ligar('a');
  dona = await voltar(s, dona); ana = await voltar(s, ana); rui = await voltar(s, rui);
  const meio = (await ver(dona, d.id)).jogo;
  checks.reinicio = meio.casas.replace(/\./g, '') === 'ba' && meio.vez === 'b';
  for (const [q, c] of [[ana, 0], [dona, 1], [ana, 0], [dona, 1], [ana, 0]]) if (!(await jogar(q, d.id, c)).ok) throw new Error('jogada recusada');
  const fim = await ver(dona, d.id);
  checks.vitoria = fim.jogo.fim === 'b' && fim.jogo.linha.length === 4 && fim.content === 'Ligue Quatro: Ana venceu Dona.' && !(await jogar(dona, d.id, 1)).ok;

  // revanche: só de quem jogou, uma vez, para a mesma pessoa, e o outro começa
  checks.revancheDeFora = !(await desafiar(rui, `dm:${dona.id}:${rui.id}`, { revancheDe: d.id })).ok;
  const rev = await desafiar(dona, dm, { revancheDe: d.id });
  const j2 = (await ver(ana, rev.id)).jogo;
  checks.revanche = rev.ok && j2.para === ana.id && j2.comeca === 'a' && (await ver(ana, d.id)).jogo.revanche === true && !(await desafiar(ana, dm, { revancheDe: d.id })).ok;
  await ana.pedir('jogo:aceitar', { channelId: dm, messageId: rev.id });
  await jogar(dona, rev.id, 3);

  // backup: a partida em andamento continua; uma estragada vira só o texto
  const novo = await copiarPara(s, dona, 'b', (k) => k.prepare('UPDATE mensagens SET dados = json_set(dados, \'$.jogo.casas\', \'x\') WHERE id = ?').run(d.id));
  const la = await voltar(novo, ana);
  checks.backup = (await jogar(la, rev.id, 3)).ok && !(await ver(la, d.id)).jogo && /venceu/.test((await ver(la, d.id)).content);

  checks.desiste = (await ana.pedir('jogo:sair', { channelId: dm, messageId: rev.id })).ok && (await ver(dona, rev.id)).jogo.fim === 'a';
  const rec = await desafiar(ana, dm);
  checks.recusa = (await dona.pedir('jogo:sair', { channelId: dm, messageId: rec.id })).ok && (await ver(ana, rec.id)).jogo.fim === 'cancelado';
  for (let i = 0; i < 3; i++) await desafiar(ana, dm);
  checks.limitePorConversa = /3 partidas/.test((await desafiar(dona, dm)).error);
  checks.semErroNoServidor = !/\[socket:/.test(s.log + novo.log);
});
