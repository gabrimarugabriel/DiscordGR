// Pergunta do dia: todo mundo recebe a mesma pergunta, e só quem responde vê o que os amigos responderam.
// O texto das perguntas fica no app (public/js/pergunta.js). Aqui só ficam as respostas de hoje: amanhã elas somem.
const DIA = 86400000, FUSO = 3 * 3600000; // vira à meia-noite de Brasília, como a tela Hoje
const diaDe = (t) => Math.floor((t - FUSO) / DIA);
const MAXIMO = 140;

// s: { db, now, cleanName, salvar, emitir(uid, evento, dados) }
module.exports = function criarPergunta(s) {
  const fail = (error) => ({ ok: false, error });
  // db.meta pode ter vindo de um backup: só vale o que estiver no formato certo e for de hoje
  function hoje() {
    const dia = diaDe(s.now()), p = s.db.meta.pergunta;
    if (p?.dia === dia && p.respostas && typeof p.respostas === 'object' && !Array.isArray(p.respostas)) return p;
    return (s.db.meta.pergunta = { dia, respostas: {} });
  }
  const resposta = (p, uid) => { const r = Object.hasOwn(p.respostas, uid) && p.respostas[uid]; return typeof r?.texto === 'string' && r.em > 0 ? { texto: r.texto.slice(0, MAXIMO), em: r.em } : null; };
  const amigos = (me) => me.friends.filter(uid => s.db.users[uid] && !me.blocked.includes(uid) && !s.db.users[uid].blocked.includes(me.id));

  function ver(me) {
    const p = hoje(), minha = resposta(p, me.id);
    const deles = amigos(me).map(uid => ({ uid, ...resposta(p, uid) })).filter(r => r.texto).sort((a, b) => a.em - b.em);
    return { ok: true, dia: p.dia, minha: minha?.texto || '', quem: deles.map(r => r.uid), respostas: minha ? deles : [] };
  }
  function responder(me, texto) {
    if ((me.globalMuteUntil || 0) > s.now()) return fail('Você foi silenciado pela equipe do NiteGR.');
    const p = hoje(), t = s.cleanName(texto, MAXIMO);
    if (!t) return fail('Escreva a sua resposta.');
    p.respostas[me.id] = { texto: t, em: resposta(p, me.id)?.em || s.now() }; // trocar a resposta não a leva para o fim da lista
    s.salvar();
    for (const uid of amigos(me)) s.emitir(uid, 'pergunta:mudou', {});
    return ver(me);
  }
  function apagar(me) {
    const p = hoje();
    if (!resposta(p, me.id)) return ver(me);
    delete p.respostas[me.id];
    s.salvar();
    for (const uid of amigos(me)) s.emitir(uid, 'pergunta:mudou', {});
    return ver(me);
  }
  return { ver, responder, apagar };
};
