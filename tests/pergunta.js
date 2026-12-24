// Pergunta do dia: só amigo vê, só depois de responder, some no dia seguinte e aguenta reinício.
const { bancada, espera } = require('./cartoes-base');
const criarPergunta = require('../server/pergunta');
const { checks, ligar, parar, conta, voltar, rodar } = bancada('pergunta');

// ---------- regras com o relógio na mão ----------
{
  let t = Date.UTC(2030, 0, 10, 12);
  const u = (id, friends, blocked = []) => ({ id, friends, blocked });
  const db = { meta: {}, users: { 1: u('1', ['2', '3']), 2: u('2', ['1']), 3: u('3', ['1'], ['1']) } }, avisos = [];
  const p = criarPergunta({ db, now: () => t, salvar() {}, emitir: (uid) => avisos.push(uid), cleanName: (v, n) => String(v ?? '').trim().slice(0, n) });
  const [um, dois, tres] = [db.users[1], db.users[2], db.users[3]];
  p.responder(dois, 'pizza'); p.responder(tres, 'lasanha');
  const antes = p.ver(um);
  checks.escondeAntesDeResponder = antes.respostas.length === 0 && antes.quem.join() === '2' && !JSON.stringify(antes).includes('pizza');
  const depois = p.responder(um, 'x'.repeat(500));
  checks.mostraDepois = depois.respostas.length === 1 && depois.respostas[0].texto === 'pizza' && depois.minha.length === 140;
  checks.bloqueadoNaoVe = !p.ver(tres).quem.length && !depois.quem.includes('3');
  checks.avisaAmigos = avisos.join() === '1,2';
  checks.vaziaNao = !p.responder(um, '   ').ok;
  checks.apagar = p.apagar(um).minha === '' && p.ver(um).respostas.length === 0 && p.ver(dois).quem.length === 0;
  um.globalMuteUntil = t + 1000;
  checks.silenciadoNao = !p.responder(um, 'oi').ok;
  t = Date.UTC(2030, 0, 11, 2, 59);
  checks.aindaEhHoje = p.ver(dois).minha === 'pizza';
  t += 60000; // meia-noite em Brasília
  const amanha = p.ver(dois);
  checks.viraODia = amanha.minha === '' && amanha.dia === antes.dia + 1 && !JSON.stringify(db.meta).includes('pizza');
  for (const torto of [null, [], 'x', { dia: amanha.dia, respostas: [] }, { dia: amanha.dia, respostas: { 1: null, 2: { texto: {} } } }]) { db.meta.pergunta = torto; if (!p.ver(dois).ok || p.ver(dois).minha) checks.aguentaBackupTorto = false; }
  checks.aguentaBackupTorto ??= true;
}

rodar('pergunta', async () => {
  let s = await ligar('a');
  const ana = await conta(s, 'Ana'), beto = await conta(s, 'Beto'), rui = await conta(s, 'Rui');
  await ana.pedir('friends:request', { id: beto.id });
  await beto.pedir('friends:accept', { id: ana.id });
  checks.responde = (await ana.pedir('pergunta:responder', { texto: ' praia\u202e  sempre ' })).minha === 'praia sempre';
  await espera(150);
  checks.avisaNaHora = beto.c.vistos.some(([e]) => e === 'pergunta:mudou') && !rui.c.vistos.some(([e]) => e === 'pergunta:mudou');
  checks.tortoNaoDerruba = !(await rui.pedir('pergunta:responder', { texto: { a: 1 } })).ok && (await rui.pedir('pergunta:ver')).ok;
  checks.estranhoNaoVe = !(await rui.pedir('pergunta:responder', { texto: 'montanha' })).quem.length;
  await espera(900); // a gravação em disco é agendada
  await parar(s);
  s = await ligar('a');
  const b = await voltar(s, beto), r = await b.pedir('pergunta:responder', { texto: 'montanha' });
  checks.voltaDepoisDeReiniciar = r.respostas.length === 1 && r.respostas[0].uid === ana.id && r.respostas[0].texto === 'praia sempre';
});
