// Bots dos servidores: quem manda no servidor liga, configura e cria os próprios, sem programar.
//
// Tudo mora em srv.bots e vai para o banco junto com o servidor. Os bots prontos rodam aqui dentro; o de
// programador entra pelo namespace /bots com um token que só vale para o servidor que o criou.
// Regras gerais: bot só fala em canal de texto aberto, não responde a bot, tem ritmo por canal, e o que
// as pessoas escreveram nunca vira menção (semChamar).
const crypto = require('crypto');
const store = require('./store');

const GERAL = 'srv-geral', FESTA = '🎉';
const SEG = 1000, MIN = 60 * SEG, HORA = 60 * MIN, DIA = 24 * HORA;
const MAX = { lembretesPorPessoa: 10, lembretesPorServidor: 500, sorteios: 5, ultimos: 20, meus: 5, comandos: 25, palavras: 100 };
// cargo automático só pode dar o que qualquer pessoa comum teria
const PERMISSOES_LEVES = ['SEND_MESSAGES', 'CONNECT_VOICE', 'STREAM_SCREEN', 'CREATE_INVITE'];
const EQUIPE = ['ADMINISTRATOR', 'MANAGE_SERVER', 'MANAGE_CHANNELS', 'MANAGE_ROLES', 'MANAGE_MESSAGES', 'KICK_MEMBERS', 'BAN_MEMBERS', 'TIMEOUT_MEMBERS'];
const ICONES = ['bot', 'wand-sparkles', 'sparkles', 'star', 'heart', 'flame', 'zap', 'rocket', 'crown', 'gem', 'gift', 'trophy', 'gamepad-2', 'swords', 'music', 'coffee', 'pizza', 'cat', 'dog', 'ghost', 'bug', 'clover', 'leaf', 'moon', 'sun', 'party-popper'];
const BOTS = {
  recepcao: { nome: 'Recepção', icone: 'hand' }, xerife: { nome: 'Xerife', icone: 'shield-check' }, diversao: { nome: 'Diversão', icone: 'party-popper' },
  lembretes: { nome: 'Lembretes', icone: 'timer' }, niveis: { nome: 'Níveis', icone: 'trophy' }, sorteio: { nome: 'Sorteio', icone: 'ticket' }, programador: { nome: 'Bot de programador', icone: 'code' }
};
const AJUDANTE = { nome: 'Ajuda dos bots', icone: 'bot' };

// comando -> [bot, como se usa, o que faz, outros nomes]
const COMANDOS = {
  ajuda: [null, '', 'Mostra os comandos deste servidor', ['comandos']],
  dado: ['diversao', '[lados]', 'Joga um dado. Aceita 20 ou 2d6', ['rolar']],
  moeda: ['diversao', '', 'Cara ou coroa', []],
  escolher: ['diversao', 'pizza, lanche', 'Escolhe uma das opções', ['escolha']],
  '8ball': ['diversao', 'pergunta', 'A bola mágica responde', ['bola']],
  ppt: ['diversao', 'pedra', 'Pedra, papel ou tesoura', []],
  piada: ['diversao', '', 'Conta uma piada', []],
  amor: ['diversao', '@alguém', 'Mede o amor entre duas pessoas', ['ship']],
  numero: ['diversao', '1 100', 'Tira um número entre dois', []],
  lembrar: ['lembretes', '10m tirar o bolo', 'Lembra você na hora certa', ['lembrete']],
  lembretes: ['lembretes', '', 'Mostra os seus lembretes', []],
  cancelar: ['lembretes', '1', 'Cancela um lembrete seu', []],
  nivel: ['niveis', '[@alguém]', 'Mostra o nível e os pontos', ['xp', 'rank']],
  ranking: ['niveis', '', 'As dez pessoas com mais pontos', ['top']],
  sortear: ['sorteio', '10m prêmio', 'Abre um sorteio no canal', ['sorteio']],
  encerrar: ['sorteio', '', 'Encerra agora o sorteio do canal', []],
  resortear: ['sorteio', '', 'Tira outro nome no último sorteio do canal', []]
};
const APELIDOS = new Map(Object.entries(COMANDOS).flatMap(([c, v]) => [[c, c], ...v[3].map(a => [a, c])]));

const BOLA = ['Com certeza.', 'Pode apostar que sim.', 'Tudo indica que sim.', 'Sim, mas não conte para ninguém.', 'Talvez. Pergunte de novo depois do lanche.', 'Agora não dá para saber.',
  'Melhor eu não responder isso.', 'Acho difícil.', 'Não conte com isso.', 'De jeito nenhum.', 'Minhas fontes dizem que não.', 'As estrelas estão a seu favor.'];
const PIADAS = [
  'O que o pato disse para a pata?\nVem quá!', 'Por que o livro de matemática vive triste?\nPorque tem muitos problemas.', 'O que é um pontinho amarelo no céu?\nUm yellowcóptero.',
  'Qual é o cúmulo da rapidez?\nFechar a gaveta com a chave dentro.', 'O que o zero disse para o oito?\nBelo cinto!', 'Por que a planta não fala?\nPorque ainda é uma mudinha.',
  'Qual é a fórmula da água benta?\nH Deus O.', 'O que a impressora disse para a outra?\nEssa folha é sua ou é impressão minha?', 'O que o tomate foi fazer no banco?\nTirar extrato.',
  'Por que o computador foi ao médico?\nPorque estava com vírus.', 'O que o advogado do frango foi fazer na delegacia?\nSoltar a franga.', 'Qual é o rei dos queijos?\nO reiqueijão.'
];

const objeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v, max) => (typeof v === 'string' ? v.slice(0, max * 4).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max).toWellFormed() : '');
const linha = (v, max) => texto(v, max * 2).replace(store.HIDDEN_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max).toWellFormed();
const id = (v) => (typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && v !== '__proto__' ? v : '');
const uid = (v) => typeof v === 'string' && /^\d{1,9}$/.test(v);
const inteiro = (v, min, max, padrao) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : padrao);
const sim = (v, padrao) => (typeof v === 'boolean' ? v : padrao);
const lista = (v) => (Array.isArray(v) ? v : []);
const quando = (v) => Number.isFinite(v) && v > 0 && v < 8e15;
const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const semChamar = (t) => String(t).replace(/@(?!\u200b)/g, '@\u200b');
const palavrasDe = (t) => fold(t).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const gatilhoDe = (v) => { const g = fold(linha(v, 30)).replace(/^[^\w]+/, ''); return /^[a-z0-9][a-z0-9_-]{0,23}$/.test(g) ? g : ''; };
const PREFIXO = /^[!?.$%&+=~;:,-]{1,3}$/;
const sorte = (n) => crypto.randomInt(n);
const tirar = (l) => l[sorte(l.length)];

// Uma ficha por bot: só entra o que é conhecido e está no formato certo. Serve para o pedido do app e para o backup.
const FICHAS = {
  recepcao: (b) => ({
    ligado: sim(b.ligado, false), canal: id(b.canal), texto: texto(b.texto, 500) || 'Boas-vindas ao {servidor}, {nome}!',
    saida: sim(b.saida, false), textoSaida: texto(b.textoSaida, 500) || '{nome} saiu do servidor. Até a próxima!', cargo: id(b.cargo)
  }),
  xerife: (b) => ({
    ligado: sim(b.ligado, false), links: sim(b.links, false), convites: sim(b.convites, true), maiusculas: sim(b.maiusculas, true), repeticao: sim(b.repeticao, true),
    palavras: [...new Set(lista(b.palavras).slice(0, 500).map(p => linha(p, 40)).filter(p => palavrasDe(p).length >= 2))].slice(0, MAX.palavras), aviso: b.aviso === 'canal' ? 'canal' : 'particular'
  }),
  diversao: (b) => ({ ligado: sim(b.ligado, false) }),
  lembretes: (b) => ({
    ligado: sim(b.ligado, false),
    lista: lista(b.lista).filter(l => objeto(l) && id(l.id) && uid(l.uid) && id(l.canal) && quando(l.quando) && texto(l.texto, 300))
      .slice(0, MAX.lembretesPorServidor).map(l => ({ id: l.id, uid: l.uid, canal: l.canal, quando: l.quando, texto: texto(l.texto, 300) }))
  }),
  niveis: (b) => ({
    ligado: sim(b.ligado, false), avisar: sim(b.avisar, true), intervalo: inteiro(b.intervalo, 15, 3600, 60),
    xp: Object.fromEntries(Object.entries(objeto(b.xp) ? b.xp : {}).filter(([u, n]) => uid(u) && Number.isSafeInteger(n) && n > 0 && n < 1e9))
  }),
  sorteio: (b) => ({
    ligado: sim(b.ligado, false), minutos: inteiro(b.minutos, 1, 10080, 60), ganhadores: inteiro(b.ganhadores, 1, 10, 1), todos: sim(b.todos, false),
    abertos: lista(b.abertos).filter(a => objeto(a) && id(a.canal) && id(a.msg) && quando(a.fim) && uid(a.por))
      .slice(0, MAX.sorteios).map(a => ({ canal: a.canal, msg: a.msg, fim: a.fim, por: a.por, premio: linha(a.premio, 120) || 'Sorteio', ganhadores: inteiro(a.ganhadores, 1, 10, 1) })),
    // o último encerrado de cada canal, para tirar outro nome se quem ganhou não aparecer
    ultimos: lista(b.ultimos).filter(a => objeto(a) && id(a.canal) && id(a.msg) && quando(a.fim) && uid(a.por))
      .slice(-MAX.ultimos).map(a => ({ canal: a.canal, msg: a.msg, fim: a.fim, por: a.por, premio: linha(a.premio, 120) || 'Sorteio', sairam: lista(a.sairam).filter(uid).slice(-100) }))
  }),
  programador: (b) => {
    const hash = typeof b.hash === 'string' && /^[0-9a-f]{64}$/.test(b.hash) ? b.hash : '';
    return { ligado: !!hash && sim(b.ligado, false), hash, criadoEm: hash && quando(b.criadoEm) ? b.criadoEm : 0, por: hash && uid(b.por) ? b.por : '' };
  }
};
// o que a tela pode mudar; listas, pontos e o hash do token só o servidor escreve
const CAMPOS = {
  recepcao: ['canal', 'texto', 'saida', 'textoSaida', 'cargo'], xerife: ['links', 'convites', 'maiusculas', 'repeticao', 'palavras', 'aviso'], diversao: [], lembretes: [],
  niveis: ['avisar', 'intervalo'], sorteio: ['minutos', 'ganhadores', 'todos'], programador: []
};

function fichaDoMeu(b) {
  const nome = linha(b.nome, 24), vistos = new Set(), comandos = [];
  for (const c of lista(b.comandos).slice(0, 200)) {
    const gatilho = objeto(c) ? gatilhoDe(c.gatilho) : '', resposta = objeto(c) ? texto(c.resposta, 1000) : '';
    if (!gatilho || !resposta || vistos.has(gatilho) || APELIDOS.has(gatilho) || comandos.length >= MAX.comandos) continue;
    vistos.add(gatilho);
    comandos.push({ gatilho, resposta });
  }
  return id(b.id) && nome ? { id: b.id, nome, icone: ICONES.includes(b.icone) ? b.icone : 'bot', ligado: sim(b.ligado, true), comandos } : null;
}

// Dados de um servidor, vindos do banco ou de um backup: devolve sempre a ficha inteira e limpa.
function conferir(b) {
  b = objeto(b) ? b : {};
  const limpo = { prefixo: typeof b.prefixo === 'string' && PREFIXO.test(b.prefixo) ? b.prefixo : '!' };
  for (const [nome, ficha] of Object.entries(FICHAS)) limpo[nome] = ficha(objeto(b[nome]) ? b[nome] : {});
  limpo.meus = lista(b.meus).filter(objeto).map(fichaDoMeu).filter(Boolean).slice(0, MAX.meus);
  return limpo;
}

// "10m", "1h30m", "2d" -> milissegundos, ou 0
function tempo(t) {
  if (!/^(\d{1,4}(s|seg|m|min|h|d))+$/i.test(t || '')) return 0;
  let ms = 0;
  for (const [, n, u] of t.toLowerCase().matchAll(/(\d+)(seg|min|s|m|h|d)/g)) ms += n * (u[0] === 's' ? SEG : u[0] === 'm' ? MIN : u === 'h' ? HORA : DIA);
  return ms;
}
// Lê o tempo no começo do texto: "10m x", "1h30m x", "10 minutos x", "em 1 hora e 30 minutos x". Devolve { ms, sobra }.
const PARTE = /^(\d{1,4})(\s*)(segundos?|seg|s|minutos?|min|m|horas?|h|dias?|d)(?!\p{L})/iu;
function lerTempo(resto) {
  const nada = { ms: 0, sobra: resto };
  let t = resto.replace(/^(?:em|daqui a)\s+(?=\d)/i, ''), ms = 0;
  for (let ligacao = ''; ;) {
    const m = PARTE.exec(t);
    if (!m) { t = ligacao + t; break; }
    const depois = t.slice(m[0].length);
    if (m[2] && /^\s+de\s/i.test(depois)) { // "3 dias de spa" é o prêmio
      if (!ms || ligacao.trim()) return nada;
      t = ligacao + t;
      break;
    }
    const u = m[3][0].toLowerCase();
    ms += m[1] * (u === 's' ? SEG : u === 'm' ? MIN : u === 'h' ? HORA : DIA);
    ligacao = /^(?:\s+e)?\s+(?=\d)/i.exec(depois)?.[0] || '';
    t = depois.slice(ligacao.length);
  }
  return ms ? { ms, sobra: t.replace(/^[\s,:]+/, '') } : nada;
}
function porExtenso(ms) {
  const partes = [];
  let resto = Math.max(1, Math.round(ms / SEG));
  for (const [n, um, varios] of [[86400, 'dia', 'dias'], [3600, 'hora', 'horas'], [60, 'minuto', 'minutos'], [1, 'segundo', 'segundos']]) {
    const q = Math.floor(resto / n);
    resto -= q * n;
    if (q) partes.push(`${q} ${q === 1 ? um : varios}`);
  }
  return partes.slice(0, 2).join(' e ');
}
const DATA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// nível 1 com 100 pontos, 2 com 300, 3 com 600: cada um pede 100 a mais que o anterior
const pontosDo = (nivel) => 50 * nivel * (nivel + 1);
const nivelDe = (xp) => Math.floor((Math.sqrt(1 + xp / 12.5) - 1) / 2 + 1e-9);

// ---------- o que o Xerife procura ----------
// .me, .be e outros que são palavras comuns só contam com caminho depois: "oi.me chama" não é link
const LINK = /(?:https?:\/\/|www\.)\S|(?:^|[^\w@.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:(?:com|net|org|br|gg|io|xyz|ly|tv|app|dev|shop|info)(?![\w-])|[a-z]{2,}\/\S)/i;
const CONVITE = /\/convite\/[\w-]|[?&]convite=[\w-]|discord(?:\.gg|(?:app)?\.com\/invite)\/\S|chat\.whatsapp\.com\/\S|\bt\.me\/\S/i;
function gritando(t) {
  const letras = t.replace(/https?:\/\/\S+|<[@#][^>]*>|\[figurinha:[^\]]*\]/g, '').match(/\p{L}/gu) || [];
  return letras.length >= 12 && letras.filter(l => l !== l.toLowerCase()).length / letras.length > .7;
}
function proibido(x, bruto) {
  const t = bruto.replace(store.HIDDEN_CHARS, '').replace(/[\u200c\u200d]/g, '');
  if (x.convites && CONVITE.test(t)) return 'convites não são permitidos aqui';
  if (x.links && LINK.test(t)) return 'links não são permitidos aqui';
  const limpo = ` ${palavrasDe(t)} `;
  if (x.palavras.some(p => limpo.includes(` ${palavrasDe(p)} `))) return 'essa mensagem tem uma palavra proibida';
  if (x.maiusculas && gritando(t)) return 'escreva sem tantas letras maiúsculas';
  return null;
}

// s: funções do server.js (db, findServer, resolveChannel, canRead, hasPerm, canManageRole, findMessage, cota, cooldown, ehAdm,
// nomeReservado, msgId, entregar, mudou, salvar, registrar, derrubar, conectados)
function criar(s) {
  const agora = s.agora || Date.now;
  const falha = (error) => ({ ok: false, error });
  const nome = (u) => semChamar(s.db.users[u]?.displayName || 'alguém');
  // texto de alguém dito pelo bot: a menção vira só o nome
  const citar = (t) => semChamar(t.replace(/<@(\d{1,9})>/g, (_, u) => '@' + (s.db.users[u]?.displayName || 'alguém')));
  const aberta = (ctx) => ctx?.kind === 'server' && ctx.ch.type === 'text' && !ctx.ch.isPrivate;
  const daEquipe = (srv, u) => srv.ownerId === u || (srv.id === GERAL && s.ehAdm(u)) || EQUIPE.some(p => s.hasPerm(srv, u, p));
  const encher = (modelo, srv, quem) => semChamar(modelo.replace(/\{(nome|servidor)\}/g, (_, k) => (k === 'nome' ? s.db.users[quem]?.displayName || 'alguém' : srv.name))).slice(0, 1900);
  const dono = (chave) => ({ nome: BOTS[chave].nome, icone: BOTS[chave].icone });

  // ritmo: 8 falas a cada 10 segundos por canal, somando todos os bots
  function dizer(ctx, bot, content, extra = {}) {
    if (!aberta(ctx) || !s.cota(`botcanal:${ctx.id}`, 8, 10 * SEG)) return null;
    const msg = { id: s.msgId(), channelId: ctx.id, authorId: '0', botName: bot.nome, botIcon: bot.icone, isBot: true, content: content.slice(0, 2000), attachments: [], reactions: {}, thread: [], createdAt: agora(), ...extra };
    s.entregar(ctx, msg);
    return msg;
  }

  // ---------- recepção ----------
  const cargoLeve = (srv, rid) => { const r = rid && rid !== 'role-everyone' && srv.roles.find(x => x.id === rid); return r && r.permissions.every(p => PERMISSOES_LEVES.includes(p)) ? r : null; };
  function darCargo(srv, u) {
    const r = srv.bots?.recepcao, cargo = r?.ligado && cargoLeve(srv, r.cargo);
    if (cargo && srv.members[u] && !srv.members[u].includes(cargo.id)) srv.members[u] = [...srv.members[u], cargo.id];
  }
  const noCanal = (srv, canal) => { const ctx = canal && s.resolveChannel(canal); return ctx?.srv === srv ? ctx : null; };
  function entrou(srv, u) {
    const r = srv.bots?.recepcao, ctx = r?.ligado && noCanal(srv, r.canal);
    return !!ctx && !!dizer(ctx, dono('recepcao'), encher(r.texto, srv, u));
  }
  function saiu(srv, u) {
    const r = srv.bots?.recepcao, ctx = r?.ligado && r.saida && noCanal(srv, r.canal);
    if (ctx && s.cooldown(`botsaiu:${srv.id}:${u}`, 10 * MIN)) dizer(ctx, dono('recepcao'), encher(r.textoSaida, srv, u));
  }

  // ---------- xerife ----------
  // Roda antes de a mensagem existir: o que é barrado ninguém chega a ver, e o aviso volta só para quem escreveu.
  const recentes = new Map(); // servidor:pessoa -> [{ t, texto }]
  function repetindo(srv, u, t) {
    const chave = `${srv.id}:${u}`, agoraMs = agora(), igual = fold(t).replace(/\s+/g, ' ').trim();
    const l = [...(recentes.get(chave) || []).filter(x => agoraMs - x.t < 30 * SEG), { t: agoraMs, texto: igual.slice(0, 200) }].slice(-12);
    recentes.set(chave, l);
    return l.filter(x => agoraMs - x.t < 8 * SEG).length > 7 || (!!igual && l.filter(x => x.texto === igual.slice(0, 200)).length > 3);
  }
  function barrar(ctx, me, t, { nova = false } = {}) {
    const x = ctx?.kind === 'server' && ctx.srv.bots?.xerife;
    if (!x?.ligado || daEquipe(ctx.srv, me.id)) return null;
    const motivo = proibido(x, t) || (nova && x.repeticao && repetindo(ctx.srv, me.id, t) ? 'você está mandando mensagens repetidas ou rápido demais' : null);
    if (!motivo) return null;
    if (x.aviso === 'canal' && s.cooldown(`xerife:${ctx.srv.id}:${me.id}`, 30 * SEG)) dizer(ctx, dono('xerife'), `**${nome(me.id)}**, ${motivo}.`);
    return `Xerife: ${motivo}.`;
  }

  // ---------- diversão ----------
  const pessoaEm = (srv, t) => { const u = /^<@(\d{1,9})>$/.exec(t || '')?.[1]; return u && Object.hasOwn(srv.members, u) && s.db.users[u] ? u : null; };
  const DIVERSAO = {
    dado({ me, resto }) {
      const m = /^(?:(\d{1,2})?d)?(\d{1,4})$/i.exec(resto || '6');
      const n = Number(m?.[1] || 1), lados = Number(m?.[2]);
      if (!m || n < 1 || n > 10 || lados < 2 || lados > 1000) return 'Escreva quantos lados o dado tem, de 2 a 1000. Dá para jogar até 10 de uma vez: 2d6.';
      const r = Array.from({ length: n }, () => 1 + sorte(lados));
      return `**${nome(me.id)}** jogou ${n === 1 ? `um dado de ${lados} lados` : `${n} dados de ${lados} lados`}: ${r.join(' + ')}${n > 1 ? ` = **${r.reduce((a, b) => a + b, 0)}**` : ''}`;
    },
    moeda: ({ me }) => `**${nome(me.id)}** jogou a moeda: **${tirar(['cara', 'coroa'])}**.`,
    escolher({ resto }) {
      const op = resto.split(/[,;|\n]| ou /i).map(o => o.trim()).filter(Boolean).slice(0, 30);
      return op.length < 2 ? 'Escreva pelo menos duas opções, separadas por vírgula.' : `Eu escolho: **${citar(tirar(op)).slice(0, 300)}**`;
    },
    '8ball': ({ resto }) => (resto ? tirar(BOLA) : 'Faça uma pergunta depois do comando.'),
    ppt({ resto }) {
      const JOGOS = ['pedra', 'papel', 'tesoura'], eu = sorte(3), voce = JOGOS.indexOf(fold(resto).split(/\s/)[0]);
      if (voce < 0) return 'Escolha pedra, papel ou tesoura.';
      return `Eu joguei **${JOGOS[eu]}**. ${eu === voce ? 'Empatou.' : (voce - eu + 3) % 3 === 1 ? 'Você ganhou!' : 'Eu ganhei!'}`;
    },
    piada: () => tirar(PIADAS),
    amor({ srv, me, args }) {
      const quem = args.map(a => pessoaEm(srv, a)).filter(Boolean).slice(0, 2);
      if (!quem.length) return 'Marque uma pessoa deste servidor, ou duas.';
      const [a, b] = quem.length === 2 ? quem : [me.id, quem[0]];
      // o mesmo par dá sempre o mesmo número
      const n = a === b ? 100 : crypto.createHash('sha256').update([a, b].sort().join('+')).digest().readUInt16BE(0) % 101;
      return `**${nome(a)}** e **${nome(b)}**: ${n}% de amor. ${n > 80 ? 'Já pode marcar o casamento.' : n > 50 ? 'Tem futuro.' : n > 25 ? 'Melhor começar pela amizade.' : 'Vai precisar de muita paciência.'}`;
    },
    numero({ args }) {
      const [a, b] = args.length > 1 ? args.map(Number) : [1, Number(args[0] || 100)];
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a >= b || Math.abs(a) > 1e9 || Math.abs(b) > 1e9) return 'Escreva dois números, o menor primeiro.';
      return `Saiu o **${a + sorte(b - a + 1)}**.`;
    }
  };

  // ---------- lembretes ----------
  const lembretesDe = (srv, u) => srv.bots.lembretes.lista.filter(l => l.uid === u).sort((a, b) => a.quando - b.quando);
  const LEMBRETES = {
    lembrar({ srv, ctx, me, resto }) {
      const { ms, sobra } = lerTempo(resto), t = texto(sobra, 300), l = srv.bots.lembretes.lista;
      if (!ms || !t) return `Escreva o tempo e o lembrete. Exemplo: ${srv.bots.prefixo}lembrar 10m tirar o bolo do forno. Vale s, m, h e d.`;
      if (ms < 5 * SEG || ms > 365 * DIA) return 'O tempo vai de 5 segundos até 365 dias.';
      if (lembretesDe(srv, me.id).length >= MAX.lembretesPorPessoa) return `Você já tem ${MAX.lembretesPorPessoa} lembretes. Cancele um para marcar outro.`;
      if (l.length >= MAX.lembretesPorServidor) return 'Este servidor já tem lembretes demais.';
      l.push({ id: s.msgId(), uid: me.id, canal: ctx.id, quando: agora() + ms, texto: t });
      return `Combinado, **${nome(me.id)}**. Eu lembro você em ${porExtenso(ms)}.`;
    },
    lembretes({ srv, me }) {
      const l = lembretesDe(srv, me.id);
      return l.length ? `Lembretes de **${nome(me.id)}**:\n${l.map((x, i) => `${i + 1}. ${DATA.format(x.quando)}: ${citar(x.texto).replace(/\s+/g, ' ').slice(0, 80)}`).join('\n')}` : 'Você não tem lembretes marcados.';
    },
    cancelar({ srv, me, args }) {
      const l = lembretesDe(srv, me.id), alvo = /^\d{1,2}$/.test(args[0] || '') ? l[Number(args[0]) - 1] : l.length === 1 && !args[0] ? l[0] : null;
      if (!alvo) return l.length ? `Escreva o número do lembrete. Para ver a lista: ${srv.bots.prefixo}lembretes` : 'Você não tem lembretes marcados.';
      srv.bots.lembretes.lista = srv.bots.lembretes.lista.filter(x => x !== alvo);
      return 'Lembrete cancelado.';
    }
  };
  function entregarLembretes(srv, t) {
    const b = srv.bots.lembretes;
    if (!b.ligado || !b.lista.some(l => l.quando <= t)) return;
    b.lista = b.lista.filter(l => {
      if (l.quando > t) return true;
      const ctx = noCanal(srv, l.canal);
      if (!aberta(ctx) || !s.canRead(l.uid, ctx)) return false; // saiu do servidor ou o canal fechou
      return !dizer(ctx, dono('lembretes'), `<@${l.uid}>, lembrete: ${citar(l.texto)}${t - l.quando > 2 * MIN ? ` (era para ${DATA.format(l.quando)})` : ''}`); // canal no limite: tenta de novo daqui a pouco
    });
    s.salvar();
  }

  // ---------- níveis ----------
  const xpDe = (srv, u) => (Object.hasOwn(srv.bots.niveis.xp, u) ? srv.bots.niveis.xp[u] : 0);
  const classificacao = (srv) => Object.entries(srv.bots.niveis.xp).filter(([u]) => Object.hasOwn(srv.members, u) && s.db.users[u]).sort((a, b) => b[1] - a[1]);
  const NIVEIS = {
    nivel({ srv, me, args }) {
      const quem = args[0] ? pessoaEm(srv, args[0]) : me.id;
      if (!quem) return 'Marque uma pessoa deste servidor.';
      const xp = xpDe(srv, quem), n = nivelDe(xp), lugar = classificacao(srv).findIndex(([u]) => u === quem) + 1;
      return `**${nome(quem)}** está no nível **${n}**, com ${xp} pontos${lugar ? ` (${lugar}º lugar)` : ''}. Faltam ${pontosDo(n + 1) - xp} para o próximo.`;
    },
    ranking({ srv }) {
      const l = classificacao(srv).slice(0, 10);
      return l.length ? `**Ranking do servidor**\n${l.map(([u, xp], i) => `${i + 1}. **${nome(u)}**: nível ${nivelDe(xp)}, ${xp} pontos`).join('\n')}` : 'Ninguém tem pontos ainda. Converse um pouco e tente de novo.';
    }
  };
  function pontuar(ctx, me) {
    const b = ctx.srv.bots.niveis;
    if (!b.ligado || !s.cota(`botxp:${ctx.srv.id}:${me.id}`, 1, b.intervalo * SEG)) return;
    const antes = nivelDe(xpDe(ctx.srv, me.id));
    b.xp[me.id] = Math.min(1e9 - 1, xpDe(ctx.srv, me.id) + 15 + sorte(11));
    s.salvar();
    const depois = nivelDe(b.xp[me.id]);
    if (depois > antes && b.avisar) dizer(ctx, dono('niveis'), `**${nome(me.id)}** subiu para o nível **${depois}**!`);
  }

  // ---------- sorteio ----------
  const podeSortear = (srv, u) => srv.bots.sorteio.todos || daEquipe(srv, u);
  const SORTEIO = {
    sortear({ srv, ctx, me, resto, responder }) {
      const b = srv.bots.sorteio;
      if (!podeSortear(srv, me.id)) return 'Só a moderação deste servidor pode abrir sorteios.';
      const { ms, sobra } = lerTempo(resto), premio = linha(sobra, 120), dura = ms || b.minutos * MIN;
      if (!premio) return `Escreva o tempo e o prêmio. Exemplo: ${srv.bots.prefixo}sortear 10m um cartão de presente`;
      if (dura < 5 * SEG || dura > 30 * DIA) return 'O sorteio dura de 5 segundos até 30 dias.';
      if (b.abertos.length >= MAX.sorteios) return `Já há ${MAX.sorteios} sorteios abertos neste servidor. Espere um acabar.`;
      const fim = agora() + dura;
      const msg = responder(`**Sorteio: ${citar(premio)}**\nReaja com ${FESTA} para participar.\nTermina em ${porExtenso(dura)} (${DATA.format(fim)}, horário de Brasília).`, { reactions: { [FESTA]: ['0'] } });
      if (msg) b.abertos.push({ canal: ctx.id, msg: msg.id, fim, por: me.id, premio, ganhadores: b.ganhadores });
      return null;
    },
    encerrar({ srv, ctx, me }) {
      if (!podeSortear(srv, me.id)) return 'Só a moderação deste servidor pode encerrar sorteios.';
      // com "todos podem sortear", cada pessoa encerra só o que abriu
      const a = srv.bots.sorteio.abertos.findLast(x => x.canal === ctx.id && (x.por === me.id || daEquipe(srv, me.id)));
      if (!a) return 'Não há sorteio aberto neste canal.';
      if (!apurar(srv, a)) srv.bots.sorteio.abertos = srv.bots.sorteio.abertos.filter(x => x !== a);
      else a.fim = agora(); // canal no limite: sai na próxima volta do relógio
      return null;
    },
    resortear({ srv, ctx, me, responder }) {
      if (!podeSortear(srv, me.id)) return 'Só a moderação deste servidor pode abrir sorteios.';
      const u = srv.bots.sorteio.ultimos.find(x => x.canal === ctx.id && agora() - x.fim < 7 * DIA && (x.por === me.id || daEquipe(srv, me.id)));
      const msg = u && s.findMessage(ctx.id, u.msg);
      if (!msg) return 'Não há sorteio encerrado neste canal.';
      const dentro = participantes(ctx, msg).filter(p => !u.sairam.includes(p));
      if (!dentro.length) return 'Não sobrou ninguém para sortear.';
      const novo = tirar(dentro);
      if (!responder(`${FESTA} Novo resultado: <@${novo}> ganhou **${citar(u.premio)}**!`)) return null;
      u.sairam.push(novo);
      // com mais de um ganhador não dá para saber quem faltou: o nome novo entra na lista
      msg.content = msg.content.replace(/(Quem ganhou: )(.*)$/, (_, r, quem) => r + (quem.includes(',') ? `${quem}, ` : '') + `<@${novo}>`);
      s.mudou(ctx, msg);
      return null;
    }
  };
  const participantes = (ctx, msg) => lista(msg.reactions?.[FESTA]).filter(u => uid(u) && u !== '0' && s.canRead(u, ctx));
  // devolve true se ainda precisa tentar de novo
  function apurar(srv, a) {
    const ctx = noCanal(srv, a.canal), msg = ctx && s.findMessage(ctx.id, a.msg);
    if (!msg || !aberta(ctx)) return false;
    const dentro = participantes(ctx, msg), venceu = [], b = srv.bots.sorteio;
    while (dentro.length && venceu.length < a.ganhadores) venceu.push(dentro.splice(sorte(dentro.length), 1)[0]);
    const quem = venceu.map(u => `<@${u}>`).join(', '), premio = citar(a.premio);
    if (!dizer(ctx, dono('sorteio'), venceu.length ? `${FESTA} ${quem} ${venceu.length > 1 ? 'ganharam' : 'ganhou'} **${premio}**!` : `O sorteio de **${premio}** acabou sem participantes.`)) return true;
    msg.content = `**Sorteio encerrado: ${premio}**\n${venceu.length ? `Quem ganhou: ${quem}` : 'Ninguém participou.'}`;
    b.ultimos = [...b.ultimos.filter(x => x.canal !== a.canal), ...(venceu.length ? [{ canal: a.canal, msg: a.msg, fim: agora(), por: a.por, premio: a.premio, sairam: venceu }] : [])].slice(-MAX.ultimos);
    s.mudou(ctx, msg);
    return false;
  }

  // ---------- comandos ----------
  const FAZER = { ...DIVERSAO, ...LEMBRETES, ...NIVEIS, ...SORTEIO };
  const ativos = (srv) => [
    ...Object.entries(COMANDOS).filter(([, [b]]) => b && srv.bots[b].ligado).map(([cmd, [bot, uso, faz]]) => ({ cmd, uso, faz, bot: BOTS[bot].nome })),
    ...srv.bots.meus.filter(m => m.ligado).flatMap(m => m.comandos.map(c => ({ cmd: c.gatilho, uso: '', faz: '', bot: m.nome, meu: true })))
  ];
  const comandosDe = (srv) => { const l = srv.bots ? ativos(srv) : []; return l.length ? [{ cmd: 'ajuda', uso: '', faz: COMANDOS.ajuda[2], bot: AJUDANTE.nome }, ...l] : []; };
  function ajuda(srv) {
    const p = srv.bots.prefixo, grupos = new Map();
    for (const c of ativos(srv)) grupos.set(c.bot, [...(grupos.get(c.bot) || []), `\`${p}${c.cmd}${c.uso ? ' ' + c.uso.replace('@', '') : ''}\``]);
    let t = '**Comandos deste servidor**';
    for (const [bot, l] of grupos) { const mais = `\n**${semChamar(bot)}**: ${l.join(', ')}`; if (t.length + mais.length < 1950) t += mais; }
    return t;
  }

  // Chega depois de a mensagem ser entregue. Devolve true se era um comando.
  function mensagem(ctx, me, msg) {
    const srv = ctx.kind === 'server' && ctx.srv, b = srv?.bots;
    if (!b) return false;
    const p = b.prefixo;
    const m = msg.content.startsWith(p) ? /^([^\s]{1,40})\s*([\s\S]*)$/.exec(msg.content.slice(p.length)) : null;
    const pedido = m && fold(m[1]), cmd = pedido && APELIDOS.get(pedido), feito = cmd && COMANDOS[cmd];
    const meu = pedido && !cmd ? b.meus.find(x => x.ligado && x.comandos.some(c => c.gatilho === pedido)) : null;
    const vale = feito ? (feito[0] ? b[feito[0]].ligado : comandosDe(srv).length > 0) : !!meu;
    if (!vale) { if (ctx.ch.type === 'text') pontuar(ctx, me); return false; }
    if (!aberta(ctx) || !s.cota(`botpessoa:${me.id}`, 6, 10 * SEG)) return true;
    if (meu) { dizer(ctx, meu, encher(meu.comandos.find(c => c.gatilho === pedido).resposta, srv, me.id)); return true; }
    if (cmd === 'ajuda') { dizer(ctx, AJUDANTE, ajuda(srv)); return true; }
    const bot = dono(feito[0]), resto = m[2].trim();
    const resposta = FAZER[cmd]({ srv, ctx, me, resto, args: resto.split(/\s+/).filter(Boolean), responder: (t, extra) => dizer(ctx, bot, t, extra) });
    if (resposta) dizer(ctx, bot, resposta);
    s.salvar();
    return true;
  }

  // ---------- relógio ----------
  let voltas = 0;
  function relogio() {
    const t = agora();
    for (const srv of s.db.servers) {
      if (!srv.bots) continue;
      try {
        const p = srv.bots.programador;
        if (p.hash && !chaveVale(srv)) {
          srv.bots.programador = { ligado: false, hash: '', criadoEm: 0, por: '' };
          s.derrubar(srv.id);
          s.registrar(srv, '0', 'Desligou a chave do bot de programador: quem criou não gerencia mais o servidor');
          s.salvar();
        }
        entregarLembretes(srv, t);
        const b = srv.bots.sorteio, vencidos = b.ligado ? b.abertos.filter(a => a.fim <= t) : [];
        if (vencidos.length) { const ficam = vencidos.filter(a => apurar(srv, a)); b.abertos = b.abertos.filter(a => !vencidos.includes(a) || ficam.includes(a)); s.salvar(); }
      } catch (e) { console.error('[bots]', e); }
    }
    if (++voltas % 30) return;
    for (const [k, l] of recentes) if (t - l.at(-1).t > 30 * SEG) recentes.delete(k);
    esquecer();
  }
  // quem apagou a conta não deixa pontos nem lembretes para trás
  function esquecer() {
    const foi = (u) => !s.db.users[u] || s.db.users[u].apagada;
    for (const { bots: b } of s.db.servers) {
      if (!b) continue;
      const antes = b.lembretes.lista.length, sumiram = Object.keys(b.niveis.xp).filter(foi);
      for (const u of sumiram) delete b.niveis.xp[u];
      b.lembretes.lista = b.lembretes.lista.filter(l => !foi(l.uid));
      if (sumiram.length || antes !== b.lembretes.lista.length) s.salvar();
    }
  }
  function refazer() {
    recentes.clear();
    for (const srv of s.db.servers) if (srv.bots !== undefined) srv.bots = conferir(srv.bots);
  }

  // ---------- bot de programador ----------
  const gere = (srv, u) => Object.hasOwn(srv.members, u) && !!(srv.id === GERAL ? s.ehAdm(u) : s.hasPerm(srv, u, 'MANAGE_SERVER'));
  // a chave vale enquanto quem a criou gerencia o servidor (as antigas não dizem quem foi e continuam valendo)
  const chaveVale = (srv) => !srv.bots.programador.por || gere(srv, srv.bots.programador.por);
  const resumo = (t) => crypto.createHash('sha256').update(t).digest();
  function servidorDoToken(token) {
    if (typeof token !== 'string' || !/^ngbot_[0-9a-f]{48}$/.test(token)) return null;
    const h = resumo(token);
    return s.db.servers.find(x => x.bots?.programador.ligado && crypto.timingSafeEqual(Buffer.from(x.bots.programador.hash, 'hex'), h) && chaveVale(x)) || null;
  }
  // o que o programador mandou: só canal aberto do servidor do token
  function falarPeloToken(serverId, botName, payload) {
    const srv = s.findServer(serverId), ctx = objeto(payload) ? s.resolveChannel(payload.channelId) : null, content = semChamar(texto(payload?.content, 1900)).slice(0, 2000);
    if (!srv?.bots?.programador.ligado || !chaveVale(srv)) return falha('Este bot foi desligado.');
    if (ctx?.srv !== srv || !aberta(ctx)) return falha('Canal não encontrado neste servidor.');
    if (!content) return falha('Mensagem vazia.');
    const nomeDoBot = linha(botName, 24);
    const msg = dizer(ctx, { nome: nomeDoBot && !s.nomeReservado(nomeDoBot) ? nomeDoBot : 'Bot', icone: 'code' }, content);
    return msg ? { ok: true, id: msg.id } : falha('Rápido demais. Espere alguns segundos.');
  }

  // ---------- pedidos do app ----------
  function servidor(data, me, gerir = true) {
    const srv = typeof data.serverId === 'string' && s.findServer(data.serverId);
    if (!srv || !Object.hasOwn(srv.members, me.id)) return { error: 'Servidor não encontrado.' };
    if (gerir && !gere(srv, me.id)) return { error: 'Você não tem permissão para isso.' };
    return { srv };
  }
  // tudo o que a tela mostra; o hash do token e quem criou a chave não saem do servidor
  function ver(srv, extra = {}) {
    const b = srv.bots || conferir();
    const { hash, por, ...programador } = b.programador;
    return {
      ok: true, prefixo: b.prefixo, icones: ICONES, limites: { meus: MAX.meus, comandos: MAX.comandos, palavras: MAX.palavras }, meus: b.meus,
      bots: { ...Object.fromEntries(Object.keys(CAMPOS).map(k => [k, Object.fromEntries(['ligado', ...CAMPOS[k]].map(c => [c, b[k][c]]))])), programador: { ...programador, temToken: !!hash, conectados: s.conectados(srv.id) } },
      numeros: { lembretes: b.lembretes.lista.length, sorteios: b.sorteio.abertos.length, pessoas: Object.keys(b.niveis.xp).length }, ...extra
    };
  }
  const canalServe = (srv, c) => { const ctx = noCanal(srv, c); return aberta(ctx) ? ctx : null; };
  function mudar(fn) {
    return (data, me) => {
      const { srv, error } = servidor(data, me);
      if (error) return falha(error);
      const b = srv.bots || conferir(), r = fn(srv, b, data, me);
      if (r?.error) return falha(r.error);
      srv.bots = b;
      if (r?.registro) s.registrar(srv, me.id, r.registro);
      s.salvar();
      return ver(srv, r?.extra);
    };
  }
  // palavras que o Xerife não saberia usar são recusadas com o motivo, em vez de sumirem da lista
  function lerPalavras(l) {
    const palavras = [...new Set(l.filter(p => typeof p === 'string').map(p => linha(p, 200)).filter(Boolean))];
    if (palavras.length > MAX.palavras) return { error: `São no máximo ${MAX.palavras} palavras. Você colocou ${palavras.length}.` };
    const grande = palavras.find(p => p.length > 40), curta = palavras.find(p => palavrasDe(p).length < 2);
    if (grande) return { error: `"${grande.slice(0, 20).toWellFormed()}..." é grande demais: use até 40 letras.` };
    if (curta) return { error: `"${curta}" não serve: use pelo menos 2 letras ou números.` };
    return { palavras };
  }
  const chaveDo = (data) => (typeof data.bot === 'string' && Object.hasOwn(CAMPOS, data.bot) ? data.bot : null);
  const pedidos = {
    'bots:ver': (data, me) => { const { srv, error } = servidor(data, me); return error ? falha(error) : ver(srv); },
    'bots:comandos': (data, me) => {
      const { srv, error } = servidor(data, me, false);
      return error ? falha(error) : { ok: true, prefixo: srv.bots?.prefixo || '!', comandos: comandosDe(srv) };
    },
    'bots:ligar': mudar((srv, b, data) => {
      const k = chaveDo(data);
      if (!k || typeof data.ligado !== 'boolean') return { error: 'Bot não encontrado.' };
      if (k === 'programador' && data.ligado && !b.programador.hash) return { error: 'Crie a chave primeiro.' };
      if (k === 'recepcao' && data.ligado && !canalServe(srv, b.recepcao.canal)) {
        const primeiro = srv.channels.find(c => c.type === 'text' && !c.isPrivate);
        if (!primeiro) return { error: 'Crie um canal de texto aberto primeiro.' };
        b.recepcao.canal = primeiro.id;
      }
      b[k].ligado = data.ligado;
      if (k === 'programador' && !data.ligado) s.derrubar(srv.id);
      return { registro: `${data.ligado ? 'Ligou' : 'Desligou'} o bot ${BOTS[k].nome}` };
    }),
    'bots:configurar': mudar((srv, b, data, me) => {
      const k = chaveDo(data);
      let cfg = data.config;
      if (!k || !CAMPOS[k].length || !objeto(cfg)) return { error: 'Bot não encontrado.' };
      if (k === 'xerife' && Array.isArray(cfg.palavras)) {
        const { palavras, error } = lerPalavras(cfg.palavras);
        if (error) return { error };
        cfg = { ...cfg, palavras };
      }
      const novo = FICHAS[k]({ ...b[k], ...Object.fromEntries(CAMPOS[k].filter(c => Object.hasOwn(cfg, c)).map(c => [c, cfg[c]])) });
      if (k === 'recepcao') {
        if ((Object.hasOwn(cfg, 'canal') || novo.ligado) && !canalServe(srv, novo.canal)) return { error: 'Escolha um canal de texto aberto deste servidor.' };
        if (Object.hasOwn(cfg, 'cargo') && cfg.cargo && cfg.cargo !== b.recepcao.cargo) {
          if (!cargoLeve(srv, novo.cargo)) return { error: 'Este cargo não pode ser automático, porque tem permissões de moderação.' };
          if (!s.canManageRole(srv, me.id, novo.cargo)) return { error: 'Você só pode dar cargos abaixo do seu.' };
        }
      }
      b[k] = novo;
      return { registro: `Mudou o bot ${BOTS[k].nome}` };
    }),
    'bots:prefixo': mudar((srv, b, data) => {
      if (typeof data.prefixo !== 'string' || !PREFIXO.test(data.prefixo)) return { error: 'Use de 1 a 3 símbolos, como ! ou ?' };
      b.prefixo = data.prefixo;
      return { registro: `Mudou o começo dos comandos para ${data.prefixo}` };
    }),
    'bots:salvar-meu': mudar((srv, b, data) => {
      const antigo = data.id === undefined || data.id === null ? null : b.meus.find(m => m.id === data.id);
      if (data.id !== undefined && data.id !== null && !antigo) return { error: 'Bot não encontrado.' };
      if (!antigo && b.meus.length >= MAX.meus) return { error: `Cada servidor pode ter ${MAX.meus} bots próprios.` };
      const nomeNovo = linha(data.nome, 24);
      if (nomeNovo.length < 2) return { error: 'Dê um nome com pelo menos 2 letras.' };
      if (s.nomeReservado(nomeNovo)) return { error: 'Esse nome é reservado para a equipe do NiteGR.' };
      if (!Array.isArray(data.comandos) || !data.comandos.length) return { error: 'Crie pelo menos um comando.' };
      if (data.comandos.length > MAX.comandos) return { error: `Cada bot pode ter ${MAX.comandos} comandos.` };
      const usados = new Set(b.meus.filter(m => m !== antigo).flatMap(m => m.comandos.map(c => c.gatilho)));
      for (const c of data.comandos) {
        const g = objeto(c) ? gatilhoDe(c.gatilho) : '';
        if (!g) return { error: 'O comando usa só letras e números, sem espaço.' };
        if (!texto(c.resposta, 1000)) return { error: 'Escreva a resposta de cada comando.' };
        if (APELIDOS.has(g) || usados.has(g)) return { error: `O comando ${g} já existe.` };
        usados.add(g);
      }
      const ficha = fichaDoMeu({ id: antigo?.id || store.newId('bot'), nome: nomeNovo, icone: data.icone, ligado: sim(data.ligado, antigo?.ligado ?? true), comandos: data.comandos });
      b.meus = antigo ? b.meus.map(m => (m === antigo ? ficha : m)) : [...b.meus, ficha];
      return { registro: `${antigo ? 'Mudou' : 'Criou'} o bot ${ficha.nome}`, extra: { id: ficha.id } };
    }),
    'bots:apagar-meu': mudar((srv, b, data) => {
      const m = b.meus.find(x => x.id === data.id);
      if (!m) return { error: 'Bot não encontrado.' };
      b.meus = b.meus.filter(x => x !== m);
      return { registro: `Apagou o bot ${m.nome}` };
    }),
    'bots:zerar-niveis': mudar((srv, b) => { b.niveis.xp = {}; return { registro: 'Zerou os pontos dos níveis' }; }),
    // cria ou troca: a chave antiga para de valer e quem estava ligado com ela cai
    'bots:chave': mudar((srv, b, data, me) => {
      const token = 'ngbot_' + crypto.randomBytes(24).toString('hex');
      b.programador = { ligado: true, hash: resumo(token).toString('hex'), criadoEm: agora(), por: me.id };
      s.derrubar(srv.id);
      return { registro: 'Criou uma chave para o bot de programador', extra: { token } };
    })
  };

  refazer();
  return { darCargo, entrou, saiu, barrar, mensagem, relogio, refazer, servidorDoToken, falarPeloToken, pedidos };
}

module.exports = { criar, conferir, tempo, lerTempo, nivelDe, proibido };
