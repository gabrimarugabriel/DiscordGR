// Espera do NiteGR.exe: minimizado, o programa fecha a página inteira para quase não gastar memória e
// a janela vazia pergunta aqui, de tempos em tempos, se chegou algo. A resposta leva só números: quantas
// mensagens merecem aviso e se há ligação chamando. Nada de nome nem de texto de mensagem.
const SEGURA_MS = 25000;   // a pergunta fica aberta até chegar algo, ou até este tempo
const FOLGA_MS = 20000;    // entre uma pergunta e outra a pessoa continua aparecendo como ausente
const MAX_ABERTAS = 1000, MAX_POR_CONTA = 5;

function criar({ db, now, cota, rede, usuario, banido, ligacaoChamando, naoLidas, silenciada, aoMudar, sessao = () => {}, segura = SEGURA_MS, folga = FOLGA_MS, passo = 2000 }) {
  const abertas = new Set();     // {uid, desde, fim, res, vista}
  const ausentes = new Map();    // uid -> até quando a janela vazia conta como presença
  let mudancas = 0;              // sobe a cada mensagem do servidor: sem mensagem nova não há o que recontar
  let relogio = null;

  const dormindo = (uid) => (ausentes.get(uid) || 0) > now();
  function marcar(uid, ate) {
    const antes = dormindo(uid);
    if (ate > now()) ausentes.set(uid, ate); else ausentes.delete(uid);
    if (antes !== dormindo(uid)) aoMudar(uid);
  }

  // As mesmas regras do aviso que a página mostra: silenciado e "não perturbe" não avisam.
  function resumo(u, desde) {
    const quieto = u.status === 'dnd';
    let novas = 0, mencoes = 0;
    for (const c of naoLidas(u, desde)) {
      novas += c.count;
      if (!quieto && !silenciada(u, c)) mencoes += c.channelId.startsWith('gdm-') ? c.count : c.mention;
    }
    return { novas, avisar: mencoes, ligacao: !quieto && ligacaoChamando(u.id) };
  }
  const responder = (p, r) => {
    abertas.delete(p);
    p.res.setHeader('Cache-Control', 'no-store');
    p.res.json({ ok: true, agora: p.vez, ...r });
  };
  function conferir(p) {
    const u = db.users[p.uid];
    // conta apagada, sessão encerrada ou banimento no meio da espera
    if (!u || !p.vale()) { abertas.delete(p); marcar(p.uid, 0); return p.res.status(401).json({ error: 'Sessão inválida.' }); }
    if (p.vista !== mudancas) { p.vista = mudancas; p.vez = now(); p.resumo = resumo(u, p.desde); }
    else p.resumo.ligacao = u.status !== 'dnd' && ligacaoChamando(u.id);
    if (p.resumo.avisar || p.resumo.ligacao || now() >= p.fim) responder(p, p.resumo);
  }
  function andar() {
    for (const p of Array.from(abertas)) { try { conferir(p); } catch (e) { abertas.delete(p); p.res.status(500).json({ error: 'Erro interno.' }); console.error('[espera]', e); } }
    // quem parou de perguntar (fechou o programa ou ficou sem internet) volta a aparecer offline
    for (const [uid, ate] of ausentes) if (ate <= now()) { ausentes.delete(uid); aoMudar(uid); }
    if (!abertas.size && !ausentes.size) { clearInterval(relogio); relogio = null; }
  }

  function rota(req, res) {
    if (!cota(`espera:${rede(req)}`, 600, 60000)) return res.status(429).json({ error: 'Muitos pedidos. Espere um minuto.' });
    const u = usuario(req);
    if (!u) return res.status(401).json({ error: 'Sessão inválida.' });
    if (banido(req, u)) return res.status(403).json({ error: 'Conta suspensa.' });
    if (!cota(`espera:u:${u.id}`, 60, 60000)) return res.status(429).json({ error: 'Muitos pedidos. Espere um minuto.' });
    sessao(req);
    const t = now(), pedido = Number(req.query.desde);
    // relógio adiantado ou número estragado: vale a hora daqui
    const desde = Number.isSafeInteger(pedido) && pedido > 0 && pedido <= t ? pedido : t;
    // sem "desde" é só a conferência antes de fechar a página: responde na hora
    const p = { uid: u.id, desde, fim: req.query.desde ? t + segura : t, res, vista: -1, vez: t, vale: () => usuario(req)?.id === u.id && !banido(req, u) };
    marcar(u.id, p.fim + folga);
    relogio ||= setInterval(andar, passo);
    relogio.unref?.();
    // quem fecha o programa no meio da espera não fica como ausente por muito tempo
    res.on('close', () => { if (abertas.delete(p) && !Array.from(abertas).some(x => x.uid === u.id)) marcar(u.id, Math.min(ausentes.get(u.id) || 0, now() + 5000)); });
    const minhas = Array.from(abertas).filter(x => x.uid === u.id);
    if (minhas.length >= MAX_POR_CONTA) responder(minhas[0], minhas[0].resumo);
    if (abertas.size >= MAX_ABERTAS) p.fim = t;
    abertas.add(p);
    conferir(p);
  }

  return {
    rota, dormindo,
    chegouMensagem: () => { mudancas++; },
    // ligação não espera a próxima volta do relógio
    tocar: (uid) => { for (const p of Array.from(abertas)) if (p.uid === uid) conferir(p); },
    // o servidor vai passar a vez para outro: ninguém fica pendurado
    soltar: () => { for (const p of Array.from(abertas)) responder(p, p.resumo); },
    abertas: () => abertas.size
  };
}

module.exports = { criar };
