// Pedido de ajuda de quem não consegue entrar: perdeu a senha e os códigos, esqueceu o número ou foi banido.
// Quem pede não tem conta aberta, então a única prova é um código que só aparece uma vez.
// O que o servidor sabe sobre a conta citada fica com a equipe e nunca volta para quem pediu:
// senão qualquer um descobriria se um número existe ou de onde o dono dele entra.
const crypto = require('crypto');
const { cota, redeIp } = require('./protecao');

const TIPOS = { acesso: 'Não consegue entrar', banimento: 'Pede revisão do banimento' };
const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L
const DEZ_MIN = 600000, HORA = 3600000;
const POR_APARELHO = 3, POR_REDE = 5, NO_TOTAL = 200;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const aberto = (t) => ['novo', 'analisando'].includes(t.status);

module.exports = function criarVisitante({ db, now, newId, guardar, avisar, ehAdm }) {
  const erro = (error) => ({ ok: false, error });
  const novoProtocolo = () => Array.from({ length: 12 }, () => LETRAS[crypto.randomInt(LETRAS.length)]).join('');
  const limpar = (p) => String(p).toUpperCase().replace(/[^A-Z0-9]/g, '');

  function enviar({ kind, idConta, semNumero, text, device }, { ip, aparelho }) {
    if (!Object.hasOwn(TIPOS, kind)) return erro('Escolha o que aconteceu.');
    if (!idConta && !semNumero) return erro('Esse número não parece certo. Se não lembra, deixe em branco.');
    if (text.length < 20) return erro('Conte um pouco mais, para a equipe entender.');
    const rede = sha('rede:' + redeIp(ip)), chave = sha('aparelho:' + (aparelho || redeIp(ip)));
    const abertos = db.tickets.filter(t => t.visitante && aberto(t));
    if (abertos.filter(t => t.visitante.aparelho === chave).length >= POR_APARELHO || abertos.filter(t => t.visitante.rede === rede).length >= POR_REDE) {
      return erro('Já existem pedidos feitos daqui esperando resposta. Use o código que você guardou para ver.');
    }
    if (abertos.length >= NO_TOTAL) return erro('A equipe está com pedidos demais agora. Tente de novo mais tarde.');
    // o número do aparelho vem de quem pede e pode ser inventado: a rede também conta
    if (!cota(`visita:${chave}`, 1, DEZ_MIN) || !cota(`visitarede:${rede}`, 10, HORA)) return erro('Você acabou de mandar um pedido. Espere 10 minutos para mandar outro.');
    const u = idConta && db.users[idConta];
    const protocolo = novoProtocolo();
    const t = {
      id: newId('ped'), uid: null, kind, title: TIPOS[kind], text, device, status: 'novo', replies: [], createdAt: now(), updatedAt: now(),
      visitante: {
        protocolo: sha(protocolo), aparelho: chave, rede, idConta: idConta || null, contaExiste: !!u, contaCriadaEm: u?.createdAt || 0,
        aparelhoConhecido: !!(u && aparelho && u.devices.includes(aparelho)),
        ipConhecido: !!(u && u.ips.some(x => redeIp(x) === redeIp(ip)))
      }
    };
    guardar(t);
    avisar(t, true);
    return { ok: true, protocolo: protocolo.match(/.{4}/g).join('-') };
  }

  const achar = (protocolo) => {
    const p = limpar(protocolo);
    const h = p.length === 12 && sha(p);
    return h ? db.tickets.find(t => t.visitante?.protocolo === h) : null;
  };
  // só o que a própria pessoa escreveu e o que a equipe respondeu
  const paraVisitante = (t) => ({ kind: t.kind, text: t.text, status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt, replies: t.replies.map(r => ({ by: r.by, text: r.text, at: r.at })) });

  function responder(t, text, ip) {
    if (!text) return erro('Escreva a resposta.');
    if (t.replies.length >= 100) return erro('Esta conversa ficou longa demais. Abra um pedido novo.');
    if (t.replies.length >= 5 && t.replies.slice(-5).every(r => r.by === 'pessoa')) return erro('Espere a equipe responder antes de mandar mais.');
    if (!cota(`visitaresposta:${redeIp(ip)}`, 20, HORA)) return erro('Você já escreveu bastante. Espere um pouco para mandar mais.');
    t.replies.push({ by: 'pessoa', text, at: now() });
    t.updatedAt = now();
    if (!aberto(t)) t.status = 'novo';
    avisar(t, false);
    return { ok: true, pedido: paraVisitante(t) };
  }

  // Como a equipe vê qualquer pedido: sem o resumo do código nem as marcas usadas nos limites.
  function paraEquipe(t) {
    if (!t.visitante) return { ...t, name: db.users[t.uid]?.displayName || '—' };
    const { idConta, contaExiste, contaCriadaEm, aparelhoConhecido, ipConhecido } = t.visitante;
    return { ...t, name: 'Sem login', visitante: { idConta, contaExiste, contaCriadaEm, aparelhoConhecido, ipConhecido, daEquipe: !!idConta && ehAdm(idConta) } };
  }

  return { enviar, achar, responder, paraVisitante, paraEquipe };
};
