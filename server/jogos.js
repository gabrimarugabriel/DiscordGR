// Jogos de dois dentro da conversa. Por enquanto um: Ligue Quatro (7 colunas, 6 linhas).
//
// A partida mora na mensagem (msg.jogo) e quem decide tudo é o servidor: de quem é a vez, onde a ficha
// cai e quem venceu. O texto da mensagem conta a mesma coisa para apps que não conhecem o cartão.
const COLUNAS = 7, LINHAS = 6, VAZIO = '.'.repeat(COLUNAS * LINHAS);
const MAX_POR_CANAL = 3, PARADA = 86400000; // um dia sem jogada encerra a partida
const SEM_RESPOSTA = 3600000; // desafio que ninguém topou em uma hora não ocupa mais vaga
const FRASE_ANTIGA = 'Para jogar, use a versão mais nova do NiteGR.';
const FINS = ['a', 'b', 'empate', 'cancelado'];
const outro = (lado) => (lado === 'a' ? 'b' : 'a');

// casas: 42 letras, linha por linha, de cima para baixo. Devolve onde a ficha cai, ou -1 com a coluna cheia.
function cai(casas, coluna) {
  for (let l = LINHAS - 1; l >= 0; l--) if (casas[l * COLUNAS + coluna] === '.') return l * COLUNAS + coluna;
  return -1;
}
// as fichas em linha que passam por esta casa (4 ou mais), ou null
function linhaDe(casas, i) {
  const x = i % COLUNAS, y = Math.floor(i / COLUNAS);
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const linha = [i];
    for (const s of [1, -1]) for (let p = s; ; p += s) {
      const cx = x + dx * p, cy = y + dy * p;
      if (cx < 0 || cy < 0 || cx >= COLUNAS || cy >= LINHAS || casas[cy * COLUNAS + cx] !== casas[i]) break;
      linha.push(cy * COLUNAS + cx);
    }
    if (linha.length >= 4) return linha.sort((p, q) => p - q);
  }
  return null;
}

// Partida vinda de um backup: só o que é conhecido e está no formato certo, ou null.
function conferir(j) {
  const uid = (v) => typeof v === 'string' && /^\d{1,9}$/.test(v), lado = (v) => v === 'a' || v === 'b';
  if (!j || typeof j !== 'object' || j.tipo !== 'quatro' || !uid(j.a) || !(j.b === null || uid(j.b)) || typeof j.casas !== 'string' || !/^[ab.]{42}$/.test(j.casas)) return null;
  if (!lado(j.vez) || !lado(j.comeca) || !(j.fim === null || FINS.includes(j.fim)) || typeof j.em !== 'number' || !(j.em > 0)) return null;
  const casa = (i) => Number.isInteger(i) && i >= 0 && i < 42;
  return {
    tipo: 'quatro', a: j.a, b: j.b, para: uid(j.para) ? j.para : null, casas: j.casas, vez: j.vez, comeca: j.comeca, fim: j.fim,
    linha: Array.isArray(j.linha) ? j.linha.filter(casa).slice(0, 7) : [], ultima: casa(j.ultima) ? j.ultima : null, desistiu: !!j.desistiu, revanche: !!j.revanche, em: j.em
  };
}

// s: as mesmas funções que os combinados recebem do server.js
function criar(s) {
  const agora = s.agora || Date.now;
  const falha = (error) => ({ ok: false, error });
  const nome = (uid) => String(s.db.users[uid]?.displayName || 'alguém').replace(/@/g, '@\u200b');
  const ativa = (j) => !j.fim && agora() - j.em < PARADA;

  // partidas de pé, para a primeira tela lembrar quem esteve fora de que é a vez dela
  const lista = new Map(); // id da mensagem -> { canal, msg }
  const registrar = (canal, msg) => { if (msg.jogo && ativa(msg.jogo)) lista.set(msg.id, { canal, msg }); };
  function refazer() {
    lista.clear();
    for (const [canal, msgs] of Object.entries(s.db.messages)) for (const m of msgs) if (m.jogo) {
      if (!m.jogo.b && !m.jogo.fim && m.content?.endsWith(FRASE_ANTIGA)) m.content = porExtenso(m.jogo);
      registrar(canal, m);
    }
  }
  function meus(me) {
    const saida = [];
    for (const [id, { canal, msg }] of [...lista]) {
      const j = msg.jogo, ctx = s.resolveChannel(canal);
      if (!ctx || !ativa(j) || s.findMessage(canal, id) !== msg) { lista.delete(id); continue; }
      const contra = j.a === me.id ? j.b : j.a;
      if ((j.b ? j[j.vez] : j.para) !== me.id || me.blocked.includes(contra) || !s.canRead(me.id, ctx)) continue;
      saida.push({ channelId: canal, messageId: id, contra, desafio: !j.b });
    }
    return saida.slice(0, 10);
  }

  function porExtenso(j) {
    if (j.fim === 'cancelado' && j.b) return `Partida de Ligue Quatro entre ${nome(j.a)} e ${nome(j.b)} cancelada.`;
    if (j.fim === 'cancelado') return `Desafio de Ligue Quatro de ${nome(j.a)} cancelado.`;
    if (!j.b) return `${nome(j.a)} quer jogar Ligue Quatro. Abra a conversa para topar.`;
    if (j.fim === 'empate') return `Ligue Quatro: ${nome(j.a)} e ${nome(j.b)} empataram.`;
    if (j.fim) return `Ligue Quatro: ${nome(j[j.fim])} venceu ${nome(j[outro(j.fim)])}.`;
    return `Ligue Quatro: ${nome(j.a)} contra ${nome(j.b)}.`;
  }
  function mudou(ctx, msg) {
    msg.content = porExtenso(msg.jogo);
    s.mudou(ctx, msg);
  }
  // quem está em outra conversa fica sabendo que o outro jogou
  function chamar(ctx, msg, uid) {
    if (!s.canRead(uid, ctx)) return;
    const j = msg.jogo;
    s.emitToUser(uid, 'jogo:vez', { channelId: ctx.id, messageId: msg.id, contra: uid === j.a ? j.b : j.a, fim: !!j.fim });
  }

  const recado = (ctx, uid, text) => { if (s.canRead(uid, ctx)) s.emitToUser(uid, 'app:notify', { text }); };

  function montar(ctx, me, d) {
    if (d.tipo !== 'quatro') return falha('Este jogo não existe.');
    let para = ctx.kind === 'dm' ? ctx.members.find(m => m !== me.id) : null, comeca = 'b', antes = null;
    if (d.revancheDe) {
      antes = s.findMessage(ctx.id, d.revancheDe);
      const j = antes?.jogo;
      if (!j || !j.b || !j.fim || (j.a !== me.id && j.b !== me.id)) return falha('Partida não encontrada.');
      if (j.revanche) return falha('A revanche desta partida já foi pedida.');
      para = j.a === me.id ? j.b : j.a;
      if (!s.canRead(para, ctx)) return falha('A outra pessoa não está mais nesta conversa.');
      comeca = j[j.comeca] === me.id ? 'b' : 'a'; // quem não começou da outra vez começa agora
    }
    const vagas = (s.db.messages[ctx.id] || []).filter(m => m.jogo && ativa(m.jogo) && (m.jogo.b || agora() - m.jogo.em < SEM_RESPOSTA));
    if (ctx.kind !== 'dm' && !antes && vagas.some(m => !m.jogo.b && m.jogo.a === me.id)) return falha('Você já tem um desafio aberto nesta conversa.');
    if (vagas.length >= MAX_POR_CANAL) return falha('Já há 3 partidas nesta conversa. Espere uma acabar.');
    const jogo = { tipo: 'quatro', a: me.id, b: null, para, casas: VAZIO, vez: comeca, comeca, fim: null, linha: [], ultima: null, desistiu: false, revanche: false, em: agora() };
    return {
      campos: { jogo }, texto: porExtenso(jogo),
      depois() {
        if (!antes) return;
        antes.jogo.revanche = true;
        s.mudou(ctx, antes);
        // na conversa particular a mensagem já avisa
        if (ctx.kind !== 'dm' && !s.db.users[para]?.blocked.includes(me.id)) recado(ctx, para, `${nome(me.id)} quer revanche no Ligue Quatro.`);
      }
    };
  }

  // o que vale para qualquer lance: a partida existe, está de pé e a pessoa pode mexer nesta conversa
  function erroComum(ctx, msg, me) {
    const j = msg?.jogo;
    if (!j) return 'Partida não encontrada.';
    if (j.fim) return 'Esta partida já acabou.';
    if (!ativa(j)) return 'Esta partida ficou parada por um dia e foi encerrada.';
    return s.interactError(me.id, ctx);
  }

  function aceitar(ctx, msg, me) {
    const nao = erroComum(ctx, msg, me);
    if (nao) return falha(nao);
    const j = msg.jogo;
    if (j.b) return falha('Outra pessoa já topou este desafio.');
    if (j.a === me.id) return falha('Você não pode jogar contra você.');
    if (j.para && j.para !== me.id) return falha('Este desafio é para outra pessoa.');
    if (me.blocked.includes(j.a) || s.db.users[j.a]?.blocked.includes(me.id)) return falha('Vocês não podem jogar juntos.');
    if (!s.canRead(j.a, ctx)) return falha('Quem desafiou não está mais nesta conversa.');
    j.b = me.id;
    j.em = agora();
    mudou(ctx, msg);
    chamar(ctx, msg, j.a);
  }

  function jogar(ctx, msg, me, coluna) {
    const nao = erroComum(ctx, msg, me);
    if (nao) return falha(nao);
    const j = msg.jogo;
    if (!j.b) return falha('Ninguém topou o desafio ainda.');
    if (j.a !== me.id && j.b !== me.id) return falha('Esta partida é de outras pessoas.');
    if (j[j.vez] !== me.id) return falha('Espere a sua vez.');
    if (!Number.isInteger(coluna) || coluna < 0 || coluna >= COLUNAS) return falha('Coluna inválida.');
    const i = cai(j.casas, coluna);
    if (i < 0) return falha('Esta coluna está cheia.');
    j.casas = j.casas.slice(0, i) + j.vez + j.casas.slice(i + 1);
    j.ultima = i;
    j.em = agora();
    const linha = linhaDe(j.casas, i);
    if (linha) { j.fim = j.vez; j.linha = linha; }
    else if (!j.casas.includes('.')) j.fim = 'empate';
    else j.vez = outro(j.vez);
    mudou(ctx, msg);
    chamar(ctx, msg, me.id === j.a ? j.b : j.a);
  }

  // desistir da partida, retirar o próprio desafio ou recusar um desafio recebido
  function sair(ctx, msg, me) {
    const j = msg?.jogo;
    if (!j) return falha('Partida não encontrada.');
    if (j.fim) return falha('Esta partida já acabou.');
    if (![j.a, j.b, j.para].includes(me.id)) return falha('Esta partida é de outras pessoas.');
    // o cancelar que chegou logo depois de a outra pessoa topar não é desistência
    if (j.b && me.id === j.a && !j.casas.includes('a') && agora() - j.em < 3000) return falha('O desafio acabou de ser aceito. A partida começou.');
    const contra = me.id === j.a ? j.b : j.a;
    if (!j.b) j.fim = 'cancelado';
    else if (!s.canRead(contra, ctx)) { j.fim = 'cancelado'; j.revanche = true; } // o outro já saiu da conversa: ninguém perde
    else { j.fim = me.id === j.a ? 'b' : 'a'; j.desistiu = true; }
    j.em = agora();
    mudou(ctx, msg);
    if (j.b) chamar(ctx, msg, contra);
    else if (me.id === j.para && ctx.kind !== 'dm') recado(ctx, j.a, `${nome(me.id)} não pode jogar agora.`);
  }

  refazer();
  return { montar, registrar, refazer, meus, aceitar, jogar, sair };
}

module.exports = { criar, conferir, cai, linhaDe };
