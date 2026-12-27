// Tela "Hoje" do dono: o que está esperando a equipe, quem apareceu nos últimos dias e a saúde do servidor.
// Aqui só se conta e se resume. Aprovar Pix, banir e responder continuam nos eventos de sempre.
const DIA = 86400000;
const DIAS = 14;
const FUSO = 3 * 3600000; // o dia vira à meia-noite de Brasília (sem horário de verão desde 2019)
const diaDe = (t) => Math.floor((t - FUSO) / DIA);

module.exports = function criarHoje({ db, now, online, nomeDoPlano, emitir }) {
  const nome = (uid) => db.users[uid]?.displayName || 'Conta que não existe mais';
  // também espera a equipe o pedido já lido em que a pessoa escreveu de novo
  const pedidoEspera = (t) => t.status === 'novo' || (t.status === 'analisando' && t.replies?.at(-1)?.by === 'pessoa');
  const pedidos = () => db.tickets.filter(pedidoEspera);
  const pix = () => db.meta.pixOrders.filter(o => o.status === 'under_review');
  // denúncias de conversas particulares também ficam no servidor de suporte
  const denuncias = () => db.reports.filter(r => r.serverId === 'srv-geral');
  const bloqueios = () => db.flags.filter(f => now() - f.createdAt < DIA);
  const antigos = (lista, quando = 'createdAt') => [...lista].sort((a, b) => a[quando] - b[quando]).slice(0, 5);

  const pendencias = () => ({ pedidos: pedidos().length, pix: pix().length, denuncias: denuncias().length, bloqueios: bloqueios().length });

  let ultima = '';
  // avisa a equipe só quando algum número mudou
  function mudou() {
    const p = pendencias(), texto = JSON.stringify(p);
    if (texto === ultima) return;
    ultima = texto;
    emitir('admin:pendencias', p);
  }

  // A denúncia analisada sai da lista. Fica só a conta, para saber se a pessoa já deu problema antes.
  function historico(uid) {
    const h = db.meta.denunciasDe?.[uid];
    return { vezes: Number(h?.n) || 0, agiu: Number(h?.agiu) || 0 };
  }
  function analisada(rep, agiu) {
    const tudo = db.meta.denunciasDe;
    if (!tudo || typeof tudo !== 'object' || Array.isArray(tudo)) db.meta.denunciasDe = {};
    const h = historico(rep.targetId);
    db.meta.denunciasDe[rep.targetId] = { n: h.vezes + 1, agiu: h.agiu + (agiu ? 1 : 0) };
  }

  function dias() {
    const hoje = diaDe(now());
    const lista = Array.from({ length: DIAS }, (_, i) => ({ em: (hoje - DIAS + 1 + i) * DIA + FUSO, contas: 0, visitas: 0 }));
    for (const u of Object.values(db.users)) {
      const criada = lista[diaDe(u.createdAt || 0) - hoje + DIAS - 1];
      if (criada) criada.contas++;
      const visita = lista[(online(u.id) ? hoje : diaDe(u.lastSeen || 0)) - hoje + DIAS - 1];
      if (visita) visita.visitas++;
    }
    return lista;
  }

  // ideia não é urgente, então não entra no número do painel
  function ideias() {
    const abertas = db.ideias.filter(i => i.situacao === 'aberta');
    return { abertas: abertas.length, topo: abertas.reduce((a, i) => (!a || i.votos.length > a.votos.length ? i : a), null)?.titulo || '' };
  }

  // naoVer: quem é alvo de uma denúncia não vê quem denunciou
  function resumo(naoVer = null) {
    return {
      pendencias: pendencias(),
      pedidos: antigos(pedidos(), 'updatedAt').map(t => ({ id: t.id, kind: t.kind, title: t.title, uid: t.uid, name: t.uid ? nome(t.uid) : null, createdAt: t.createdAt })),
      pix: antigos(pix(), 'paidAt').map(o => ({ id: o.id, uid: o.uid, name: nome(o.uid), amount: o.amount, plano: nomeDoPlano(o.tier), txid: o.txid, paidAt: o.paidAt })),
      denuncias: antigos(denuncias().filter(r => r.targetId !== naoVer)).map(r => ({
        id: r.id, targetId: r.targetId, targetName: nome(r.targetId), reporterId: r.reporterId, reporterName: nome(r.reporterId),
        category: r.category, reason: r.reason, messageContent: r.messageContent, createdAt: r.createdAt,
        abertas: db.reports.filter(x => x.targetId === r.targetId && x.id !== r.id).length, antes: historico(r.targetId)
      })),
      bloqueios: bloqueios().slice(0, 5).map(f => ({ id: f.id, uid: f.uid, name: nome(f.uid), verdict: f.verdict, createdAt: f.createdAt, banido: !!f.banId })),
      ideias: ideias(),
      dias: dias()
    };
  }

  return { pendencias, mudou, analisada, resumo };
};
