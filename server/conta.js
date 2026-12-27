// Apagar a própria conta e levar os próprios dados (direito que a LGPD dá a qualquer pessoa).
//
// O pedido só marca a data: são 7 dias para se arrepender, e entrar de novo cancela. Depois disso a
// conta vira um cartão vazio chamado "Conta apagada". O cartão existe porque as conversas dos outros
// continuam sendo deles: as mensagens que eles escreveram, os servidores e os grupos ficam como estão.
const store = require('./store');

const PRAZO = 7 * 86400000;
const NOME = 'Conta apagada';
const TEXTO_APAGADO = 'Mensagem apagada';

// O cartão tem todos os campos de uma conta comum, para nada que lê contas precisar saber dele.
const cartao = (u, agora) => ({
  id: u.id, ...store.defaultUserFields(), displayName: NOME, points: 0, createdAt: u.createdAt || 0,
  settings: { friendRequests: 'none' }, password: { hash: '', mode: 'fixed', expiresAt: 0, history: [] },
  apagada: true, apagadaEm: agora, apagarMensagens: !!u.apagarMensagens
});

const daPessoa = (m, uid) => m.authorId === uid && !m.isSystem && !m.isBot;

// Tira a pessoa de uma lista de mensagens. O que os outros escreveram nunca sai: se alguém respondeu
// no tópico de uma mensagem dela, a mensagem fica vazia no lugar e as respostas continuam.
function limparMensagens(lista, uid, apagar, mudou, soltar) {
  const ficam = [];
  for (const m of lista) {
    let mexeu = false;
    if (apagar && (m.thread || []).some(t => t.authorId === uid)) { m.thread = m.thread.filter(t => t.authorId !== uid); mexeu = true; }
    if (apagar && daPessoa(m, uid)) {
      soltar(m.attachments);
      if (!m.thread?.length) continue;
      Object.assign(m, { content: TEXTO_APAGADO, attachments: [], poll: null, replyTo: null, forwardedFrom: null, reactions: {}, editedAt: null });
      delete m.combinado; delete m.jogo;
      mexeu = true;
    }
    // o trecho citado em cima da resposta de outra pessoa é texto de quem saiu
    if (apagar && m.replyTo?.authorId === uid && !m.replyTo.botName) { m.replyTo.content = TEXTO_APAGADO; mexeu = true; }
    for (const [emoji, quem] of Object.entries(m.reactions || {})) {
      if (!quem.includes(uid)) continue;
      m.reactions[emoji] = quem.filter(x => x !== uid);
      if (!m.reactions[emoji].length) delete m.reactions[emoji];
      mexeu = true;
    }
    for (const o of m.poll?.options || []) if (o.votes?.includes(uid)) { o.votes = o.votes.filter(x => x !== uid); mexeu = true; }
    if (m.combinado?.respostas?.[uid]) { delete m.combinado.respostas[uid]; mexeu = true; }
    if (mexeu) mudou(m);
    ficam.push(m);
  }
  return ficam;
}

// Troca a conta pelo cartão e tira o número dela das listas. Só mexe no banco em memória.
// Devolve quem precisa ser avisado.
function apagarDados(db, uid, { agora = Date.now(), marcar = () => {}, soltar = () => {} } = {}) {
  const u = db.users[uid], apagar = !!u.apagarMensagens;
  const pessoas = new Set(), servidores = [], grupos = [];

  for (const [canal, lista] of Object.entries(db.messages)) {
    const ficam = limparMensagens(lista, uid, apagar, (m) => marcar(canal, m.id), soltar);
    if (ficam.length !== lista.length) db.messages[canal] = ficam;
  }
  // conversa em que os dois já saíram: ninguém mais consegue abrir
  for (const canal of Object.keys(db.messages)) {
    const par = canal.startsWith('dm:') ? canal.split(':').slice(1) : [];
    if (par.includes(uid) && par.every(p => p === uid || !db.users[p] || db.users[p].apagada)) { soltar(db.messages[canal].map(m => m.attachments)); delete db.messages[canal]; }
  }

  for (const o of Object.values(db.users)) {
    if (o.apagada || o.id === uid) continue;
    const tirar = (campo) => { if (o[campo].includes(uid)) { o[campo] = o[campo].filter(x => x !== uid); pessoas.add(o.id); } };
    tirar('friends'); tirar('incoming'); tirar('outgoing');
    // as mensagens que ficaram continuam escondidas de quem bloqueou
    if (apagar) tirar('blocked');
    // a conversa é da outra pessoa também: só sai da lista dela se não sobrou nada para ler
    if (!db.messages['dm:' + [uid, o.id].sort((a, b) => a - b).join(':')]?.length) tirar('dms');
    if (o.notes?.[uid] !== undefined) { delete o.notes[uid]; pessoas.add(o.id); }
  }

  for (const srv of db.servers) {
    for (const a of srv.auditLog || []) if (a.actorId === uid) a.actorName = NOME;
    if (srv.timeouts) delete srv.timeouts[uid];
    if (srv.members[uid]) { delete srv.members[uid]; servidores.push(srv); }
  }
  for (const g of [...db.groups]) {
    if (!g.members.includes(uid)) continue;
    g.members = g.members.filter(x => x !== uid);
    if (g.members.length) { if (g.ownerId === uid) g.ownerId = g.members[0]; grupos.push(g); }
    else { db.groups = db.groups.filter(x => x !== g); soltar((db.messages[g.id] || []).map(m => m.attachments)); delete db.messages[g.id]; }
  }

  for (const [k, s] of Object.entries(db.sessions)) if (s.uid === uid) delete db.sessions[k];
  db.tickets = db.tickets.filter(t => t.uid !== uid);
  if (db.meta?.pergunta?.respostas) delete db.meta.pergunta.respostas[uid];
  // no mural a ideia em que outros votaram continua, sem o nome de quem escreveu
  for (const i of db.ideias || []) { i.votos = i.votos.filter(v => v !== uid); if (i.uid === uid) { i.uid = null; i.sair = apagar && !i.votos.length; } }
  if (db.ideias) db.ideias = db.ideias.filter(i => !i.sair).map(({ sair, ...i }) => i);
  for (const t of db.temas || []) t.usos = t.usos.filter(u => u !== uid);
  if (db.temas) db.temas = db.temas.filter(t => t.uid !== uid);
  // banimento que ainda vale fica, senão apagar a conta seria um jeito de fugir dele. Pedidos Pix e
  // denúncias também ficam: são a prova de um pagamento e a segurança de outra pessoa.
  db.platformBans = db.platformBans.filter(b => b.uid !== uid || (b.active && (!b.expiresAt || b.expiresAt > agora)));
  db.users[uid] = cartao(u, agora); // por último: se algo falhar no meio, o pedido continua valendo e é refeito
  return { pessoas: [...pessoas], servidores, grupos, apagou: apagar };
}

// Um backup antigo traz de volta quem já tinha saído. Aqui o pedido de cada pessoa vai junto para o
// banco restaurado; a data de criação confere que é a mesma conta, e não outra com o mesmo número.
function levarPedidos(atual, novo) {
  for (const u of Object.values(atual.users)) {
    const n = novo.users[u.id];
    if (!n || n.apagada || n.createdAt !== u.createdAt) continue;
    if (u.apagada || u.apagarEm) {
      n.apagarEm = u.apagada ? 1 : u.apagarEm;
      n.apagarMensagens = !!u.apagarMensagens;
      for (const [k, s] of Object.entries(novo.sessions)) if (s.uid === u.id) delete novo.sessions[k];
    } else { delete n.apagarEm; delete n.apagarMensagens; } // desistiu depois do backup
  }
}

// ---------- levar os meus dados ----------
// Só entra o que é da pessoa. Senha, códigos, chave da verificação em duas etapas e o que os outros
// escreveram ficam de fora. É uma lista do que entra: campo novo não aparece sozinho.
function exportar(db, uid) {
  const u = db.users[uid];
  const quando = (ms) => (ms ? new Date(ms).toISOString() : null);
  const pessoa = (id) => ({ numero: id, nome: db.users[id]?.displayName || NOME });
  const anexo = (a) => ({ nome: a.name, tipo: a.type, tamanho: a.size, endereco: `/uploads/${a.id}` });
  const canais = new Map(db.servers.flatMap(s => s.channels.map(c => [c.id, `${s.name} > ${c.name}`])));
  const onde = (canal) => {
    if (canal.startsWith('dm:')) { const outro = pessoa(canal.split(':').slice(1).find(x => x !== uid)); return `Conversa com ${outro.nome} #${outro.numero}`; }
    return canais.get(canal) || (canal.startsWith('gdm-') ? `Grupo ${db.groups.find(g => g.id === canal)?.name || ''}`.trim() : canal);
  };
  const mensagens = [], respostas = [];
  for (const [canal, lista] of Object.entries(db.messages)) for (const m of lista) {
    if (daPessoa(m, uid)) mensagens.push({
      onde: onde(canal), data: quando(m.createdAt), texto: m.content || '',
      ...(m.editedAt ? { editadaEm: quando(m.editedAt) } : {}),
      ...(m.attachments?.length ? { anexos: m.attachments.map(anexo) } : {}),
      ...(m.poll ? { enquete: { pergunta: m.poll.question, opcoes: m.poll.options.map(o => o.text) } } : {})
    });
    for (const t of m.thread || []) if (t.authorId === uid) respostas.push({ onde: onde(canal), data: quando(t.createdAt), texto: t.content });
  }
  return {
    sobre: 'Seus dados no NiteGR. Os endereços de arquivos começam no endereço do servidor que você usa.',
    geradoEm: quando(Date.now()),
    perfil: {
      numero: u.id, nome: u.displayName, usuarioAntigo: u.legacyUsername || null, sobreMim: u.about, status: u.status, statusPersonalizado: u.customStatus,
      jogando: u.richPresence?.game || null, avatar: u.avatar || null, banner: u.banner || null, coresDoCartao: u.profileColors,
      contaCriadaEm: quando(u.createdAt), ultimoAcesso: quando(u.lastSeen), aceitouAsRegrasEm: quando(u.regras)
    },
    ajustes: u.settings,
    loja: { cristais: u.points, xp: u.xp, itens: u.inventory, equipados: u.equipped, plano: u.gr?.tier || 'none', planoVitalicio: !!u.gr?.lifetime, planoAte: quando(u.gr?.expiresAt), recompensaDiaria: u.daily },
    amigos: u.friends.map(pessoa),
    pedidosDeAmizade: { recebidos: u.incoming.map(pessoa), enviados: u.outgoing.map(pessoa) },
    bloqueados: u.blocked.map(pessoa),
    anotacoes: Object.entries(u.notes || {}).map(([id, texto]) => ({ sobre: pessoa(id), texto })),
    servidores: db.servers.filter(s => s.members[uid]).map(s => ({ nome: s.name, dono: s.ownerId === uid })),
    grupos: db.groups.filter(g => g.members.includes(uid)).map(g => ({ nome: g.name, dono: g.ownerId === uid })),
    mensagens, respostasEmTopicos: respostas,
    pedidosDeAjuda: db.tickets.filter(t => t.uid === uid).map(t => ({ tipo: t.kind, titulo: t.title, texto: t.text, situacao: t.status, data: quando(t.createdAt), conversa: t.replies.map(r => ({ quem: r.by === 'equipe' ? 'equipe' : 'você', texto: r.text, data: quando(r.at) })) })),
    ideiasNoMural: (db.ideias || []).filter(i => i.uid === uid).map(i => ({ titulo: i.titulo, texto: i.texto, votos: i.votos.length, situacao: i.situacao, data: quando(i.createdAt) })),
    temasPublicados: (db.temas || []).filter(t => t.uid === uid).map(t => ({ nome: t.nome, usos: t.usos.length, data: quando(t.createdAt) })),
    denunciasFeitas: db.reports.filter(r => r.reporterId === uid).map(r => ({ contra: `#${r.targetId}`, tipo: r.category, motivo: r.reason, data: quando(r.createdAt) })),
    pagamentosPix: (db.meta.pixOrders || []).filter(o => o.uid === uid).map(o => ({ codigo: o.txid, plano: o.tier, valor: o.amount, para: `#${o.to}`, situacao: o.status, data: quando(o.createdAt) })),
    acessos: {
      enderecosIp: u.ips, aparelhos: u.devices,
      sessoes: Object.values(db.sessions).filter(s => s.uid === uid).map(s => ({ aparelho: s.device, ip: s.ip, entrouEm: quando(s.createdAt), ultimoAcesso: quando(s.lastSeen) }))
    }
  };
}

// ---------- pedido, desistência e fim do prazo ----------
// s: { usuario(req), equipe(uid), marcar(canal, id), limpeza, gravar(), avisar(uid, resultado) }
function criar(db, s) {
  // os três primeiros nunca saem, nem se ADMIN_IDS disser outra coisa
  const protegida = (uid) => ['1', '2', '3'].includes(String(uid)) || s.equipe(String(uid));
  const donoDe = (uid) => db.servers.filter(x => x.ownerId === uid);

  // por que esta conta não pode ser apagada agora, ou null
  function impedimento(u) {
    if (protegida(u.id)) return 'Contas da equipe do NiteGR não podem ser apagadas.';
    const meus = donoDe(u.id);
    if (meus.length) return `Passe ou apague estes servidores antes: ${meus.map(x => x.name).join(', ')}.`;
    if (db.meta.pixOrders.some(o => o.uid === u.id && o.status === 'under_review')) return 'Você tem um pagamento em conferência. Espere a equipe responder antes de apagar a conta.';
    return null;
  }
  function pedir(u, apagarMensagens) {
    u.apagarEm = Date.now() + PRAZO;
    u.apagarMensagens = !!apagarMensagens;
    for (const [k, x] of Object.entries(db.sessions)) if (x.uid === u.id) delete db.sessions[k];
    return u.apagarEm;
  }
  function cancelar(uid) {
    const u = db.users[uid];
    if (!u?.apagarEm || u.apagada) return;
    delete u.apagarEm;
    delete u.apagarMensagens;
    u.notices = [...(u.notices || []).slice(-19), { text: 'Sua conta ia ser apagada. Cancelamos porque você voltou.', from: 'NiteGR', createdAt: Date.now() }];
  }
  function finalizar(agora = Date.now()) {
    let n = 0;
    for (const u of Object.values(db.users)) {
      if (!u.apagarEm || u.apagada || u.apagarEm > agora) continue;
      // virou da equipe depois do pedido
      if (protegida(u.id)) { delete u.apagarEm; delete u.apagarMensagens; continue; }
      if (donoDe(u.id).length) continue; // um servidor nunca fica sem dono
      const r = apagarDados(db, u.id, { agora, marcar: s.marcar, soltar: s.limpeza.soltar });
      s.avisar(u.id, r);
      // os arquivos só saem do disco depois de a mudança estar gravada
      if (s.gravar()) s.limpeza.apagarDaConta(u.id);
      console.log(`[conta] #${u.id} apagada a pedido da pessoa.`);
      n++;
    }
    return n;
  }

  // GET /api/minha-conta: uma vez por hora, contando só o download que chegou ao fim
  const ultimo = new Map();
  function rota(req, res) {
    const u = s.usuario(req);
    if (!u) return res.status(401).json({ error: 'Sessão inválida. Entre novamente.' });
    const t = Date.now();
    for (const [k, v] of ultimo) if (t - v > 3600000) ultimo.delete(k);
    if (ultimo.has(u.id)) return res.status(429).json({ error: 'Você já baixou seus dados há pouco. Tente de novo daqui a uma hora.' });
    ultimo.set(u.id, t);
    res.on('close', () => { if (!res.writableFinished) ultimo.delete(u.id); });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="nitegr-meus-dados-${u.id}.json"`);
    res.type('json').send(JSON.stringify(exportar(db, u.id), null, 2));
  }
  return { impedimento, pedir, cancelar, finalizar, rota };
}

module.exports = { criar, apagarDados, levarPedidos, exportar, NOME };
