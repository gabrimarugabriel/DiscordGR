// Ligue Quatro: regras do tabuleiro, vez, quem pode jogar, limite por conversa, revanche, reinício e backup.
const { bancada, espera } = require('./cartoes-base');
const { criar, conferir, cai, linhaDe } = require('../server/jogos');
const { checks, ligar, parar, conta, voltar, copiarPara, rodar } = bancada('jogos');

// ---------- tabuleiro e relógio sem servidor ----------
function regras() {
  const V = '.'.repeat(42), por = (casas, i, l) => casas.slice(0, i) + l + casas.slice(i + 1);
  let t = 1e12;
  const db = { messages: { c: [] }, users: { 1: { displayName: '@everyone', blocked: [] }, 2: { displayName: 'Bia', blocked: [] }, 3: { displayName: 'Rui', blocked: ['1'] }, 4: { displayName: 'Leo', blocked: [] } } };
  const ctx = { id: 'c', kind: 'group', members: ['1', '2', '3', '4'] }, fora = new Set(), avisos = [], eu = (id) => ({ id, ...db.users[id] });
  const m = criar({ db, agora: () => t, findMessage: (c, id) => db.messages[c].find(x => x.id === id) || null, canRead: (uid) => !fora.has(uid), interactError: () => null, emitToUser: (uid, ev, d) => { if (ev === 'app:notify') avisos.push(`${uid}: ${d.text}`); }, mudou() {} });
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
  checks.umDesafioPorPessoa = /já tem um desafio/.test(nova().error);
  nova('2'); nova('3');
  checks.tresPorConversa = /3 partidas/.test(nova('4').error);
  t += 3600000;
  const tarde = nova('4');
  checks.desafioVelhoLiberaVaga = !tarde.error && !m.aceitar(ctx, g, eu('2'));
  // cancelar logo depois de a outra pessoa topar não é derrota; quem sai da conversa não dá vitória nem derrota
  checks.cancelarAtrasado = /acabou de ser aceito/.test(m.sair(ctx, g, eu('1'))?.error) && !g.jogo.fim;
  t += 3000;
  fora.add('2'); m.sair(ctx, g, eu('1')); fora.clear();
  checks.quemFicaNaoPerde = g.jogo.fim === 'cancelado' && g.jogo.revanche && !g.jogo.desistiu && /^Partida de Ligue Quatro entre .* e Bia cancelada\.$/.test(g.content);
  avisos.length = 0;
  const rev = nova('1', { revancheDe: empate.id });
  m.sair(ctx, rev, eu('2'));
  checks.revancheAvisa = avisos.join('|') === '2: @\u200beveryone quer revanche no Ligue Quatro.|1: Bia não pode jogar agora.';
  fora.add('1');
  checks.revancheSemOOutro = /não está mais/.test(nova('2', { revancheDe: emPe.id }).error);
  fora.clear();
  t += 86400000;
  checks.paradaNaoSegueNemOcupa = /parada/.test(m.aceitar(ctx, tarde, eu('2')).error) && !nova('2').error;
  const antiga = nova('3');
  antiga.content = 'Rui quer jogar Ligue Quatro. Para jogar, use a versão mais nova do NiteGR.';
  m.refazer();
  checks.fraseAntigaSai = antiga.content === 'Rui quer jogar Ligue Quatro. Abra a conversa para topar.';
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
