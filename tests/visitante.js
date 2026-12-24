// Ajuda sem login: a pessoa banida consegue falar com a equipe, e ninguém descobre nada de uma conta por aqui.
const { preparar, ate } = require('./apoio');
const t = preparar('visitante'), { checks, pedir, conta, conectar, vezes } = t;
const TEXTO = 'Perdi a senha e os códigos, me ajudem por favor';

t.rodar(async () => {
  await t.ligar();
  const dono = await conta('Dono'), ana = await conta('Ana');
  const lista = async () => (await pedir(dono.s, 'admin:support-list')).tickets;

  // ---------- banida pede revisão e lê a resposta ----------
  const ban = await pedir(dono.s, 'admin:ban', { id: ana.id, scope: { account: true, ip: true, device: true }, minutes: 60, reason: 'teste' });
  await new Promise(r => (ana.s.connected ? ana.s.once('disconnect', r) : r()));
  const v = await conectar({ ip: ana.ip, device: ana.device });
  checks.banidaNaoEntra = !!(await pedir(v, 'auth:login', { id: ana.id, password: 'SenhaForte123' })).banned;
  checks.pedidoComumPedeLogin = /Entre na sua conta/.test((await pedir(v, 'support:send', { kind: 'ajuda', title: 'oi oi', text: TEXTO })).error);
  const p = await pedir(v, 'support:guest', { kind: 'banimento', idConta: '#' + ana.id, text: 'Foi engano, eu só mandei um meme', device: 'iPhone' });
  checks.codigo = p.ok && /^([A-HJKMNP-Z2-9]{4}-){2}[A-HJKMNP-Z2-9]{4}$/.test(p.protocolo) && Object.keys(p).sort().join() === 'ok,protocolo';
  let tk = (await lista())[0];
  checks.equipeVeSinais = tk.uid === null && tk.name === 'Sem login' && tk.visitante.aparelhoConhecido && tk.visitante.ipConhecido && tk.visitante.contaExiste && tk.visitante.daEquipe === false;
  checks.contaNoHoje = (await pedir(dono.s, 'admin:hoje')).pendencias.pedidos === 1 && (await pedir(dono.s, 'admin:hoje')).pedidos[0].name === null;
  const paraEquipe = JSON.stringify([tk, vezes(dono.s, 'support:changed')]);
  checks.equipeNaoRecebeSegredo = !/"protocolo"|"rede"|"aparelho"/.test(paraEquipe) && !paraEquipe.includes(p.protocolo);
  checks.equipeResponde = (await pedir(dono.s, 'admin:support-update', { id: tk.id, text: 'Vamos tirar o banimento' })).ok;
  let lido = await pedir(v, 'support:guest-read', { protocolo: p.protocolo.toLowerCase().replace(/-/g, ' ') });
  checks.leResposta = lido.ok && lido.pedido.replies[0].text === 'Vamos tirar o banimento' && lido.pedido.status === 'analisando';
  checks.visitanteNaoVeSinais = Object.keys(lido.pedido).sort().join() === 'createdAt,kind,replies,status,text,updatedAt' && !JSON.stringify([lido, v.recebidos]).includes(ana.ip);
  checks.visitanteEscreve = (await pedir(v, 'support:guest-reply', { protocolo: p.protocolo, text: 'Obrigada' })).ok && (await lista())[0].replies.length === 2;
  await pedir(dono.s, 'admin:support-update', { id: tk.id, status: 'feito' });
  await pedir(v, 'support:guest-reply', { protocolo: p.protocolo, text: 'Ainda não consegui' });
  checks.reabre = (await lista())[0].status === 'novo';
  checks.umPorDezMinutos = /10 minutos/.test((await pedir(v, 'support:guest', { kind: 'acesso', text: TEXTO })).error);
  await pedir(dono.s, 'admin:unban', { banId: ban.ban.id });

  // ---------- a resposta não revela se a conta existe ----------
  const pede = async (origem, dados) => { const s = await conectar(origem); const r = await pedir(s, 'support:guest', { kind: 'acesso', text: TEXTO, ...dados }); s.close(); return r; };
  const existe = await pede({}, { idConta: ana.id }), falta = await pede({}, { idConta: '987654' }), semNumero = await pede({}, { idConta: '' });
  const forma = (r) => JSON.stringify({ ...r, protocolo: r.protocolo.replace(/\w/g, 'x') });
  checks.mesmaResposta = forma(existe) === forma(falta) && forma(falta) === forma(semNumero);
  const s2 = await conectar();
  const leitura = async (r) => { const x = (await pedir(s2, 'support:guest-read', { protocolo: r.protocolo })).pedido; return JSON.stringify({ ...x, createdAt: 0, updatedAt: 0 }); };
  checks.mesmaLeitura = await leitura(existe) === await leitura(falta);
  tk = (await lista()).filter(x => x.visitante);
  checks.estranhoDesconhecido = tk.some(x => x.visitante.idConta === ana.id && !x.visitante.aparelhoConhecido && !x.visitante.ipConhecido)
    && tk.some(x => x.visitante.idConta === '987654' && !x.visitante.contaExiste) && tk.some(x => x.visitante.idConta === null);
  const daEquipe = await pede({}, { idConta: '1' });
  checks.avisaContaDaEquipe = daEquipe.ok && (await lista())[0].visitante.daEquipe === true;

  // ---------- validação e limites ----------
  const n = await conectar();
  checks.validacao = !(await pedir(n, 'support:guest', { kind: 'ideia', text: TEXTO })).ok && !(await pedir(n, 'support:guest', { kind: 'constructor', text: TEXTO })).ok
    && !(await pedir(n, 'support:guest', { kind: 'acesso', text: 'curto' })).ok && !(await pedir(n, 'support:guest', { kind: 'acesso', idConta: 'abc', text: TEXTO })).ok;
  // mesma rede inventando um aparelho novo a cada vez
  const seguidos = [];
  for (let i = 0; i < 6; i++) seguidos.push((await pede({ ip: '198.51.100.7' }, {})).ok);
  checks.cincoPorRede = seguidos.join() === 'true,true,true,true,true,false';
  const ipv6 = [];
  for (let i = 1; i < 7; i++) ipv6.push((await pede({ ip: `2804:14c:1:2::${i}` }, {})).ok);
  checks.ipv6ContaPorCasa = ipv6.filter(Boolean).length === 5;

  // ---------- chutar códigos trava ----------
  let travou = '';
  for (let i = 0; i < 14 && !travou; i++) {
    const s = await conectar({ ip: '198.51.100.9' }); // reconectar não ajuda
    const r = await pedir(s, 'support:guest-read', { protocolo: 'AAAA-BBBB-' + String(2222 + i) });
    if (/Muitas tentativas/.test(r.error)) travou = String(i);
    if (i === 10) checks.travadoNemComCodigoCerto = /Muitas tentativas/.test((await pedir(s, 'support:guest-read', { protocolo: p.protocolo })).error);
    s.close();
  }
  checks.travaDepoisDeDez = travou === '10' || checks.travadoNemComCodigoCerto === true;
  if (checks.travadoNemComCodigoCerto === undefined) {
    const s = await conectar({ ip: '198.51.100.9' });
    checks.travadoNemComCodigoCerto = /Muitas tentativas/.test((await pedir(s, 'support:guest-read', { protocolo: p.protocolo })).error);
  }
  const livre = await conectar();
  checks.outraRedeContinua = (await pedir(livre, 'support:guest-read', { protocolo: p.protocolo })).ok;

  // ---------- pedido comum continua igual, e tudo sobrevive ao reinício ----------
  const a2 = await conectar({ ip: ana.ip, device: ana.device });
  const login = await pedir(a2, 'auth:login', { id: ana.id, password: 'SenhaForte123' });
  await pedir(a2, 'auth:resume', { token: login.token });
  const comum = (await pedir(a2, 'support:send', { kind: 'duvida', title: 'Como mudo a foto', text: 'Não achei onde muda a foto' })).ticket;
  await pedir(dono.s, 'admin:support-update', { id: comum.id, text: 'Em Configurações' });
  const meus = (await pedir(a2, 'support:list')).tickets;
  checks.pedidoComum = meus.length === 1 && meus[0].replies[0].text === 'Em Configurações' && await ate(() => vezes(a2, 'support:changed').some(x => x.resposta));
  checks.contaNaoVeVisitantes = !vezes(a2, 'support:changed').some(x => x.ticket.visitante);
  await t.desligar();
  await t.ligar();
  const s3 = await conectar();
  lido = await pedir(s3, 'support:guest-read', { protocolo: p.protocolo });
  checks.sobreviveAoReinicio = lido.ok && lido.pedido.replies.length === 3;
});
