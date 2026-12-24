// Tela "Hoje": só a equipe vê, cada novidade muda o número certo e resolver baixa o número.
const { preparar, sleep, ate } = require('./apoio');
const t = preparar('hoje'), { checks, pedir, conta, vezes } = t;

t.rodar(async () => {
  await t.ligar();
  const dono = await conta('Dono'), ana = await conta('Ana'), beto = await conta('Beto');
  const hoje = () => pedir(dono.s, 'admin:hoje');
  const numeros = (p) => [p.pix, p.denuncias, p.pedidos].join();

  checks.entradaDoAdmTrazNumeros = numeros(dono.entrada.pendencias) === '0,0,0';
  checks.contaComumNaoRecebe = ana.entrada.pendencias === null;
  const negado = await pedir(ana.s, 'admin:hoje');
  checks.contaComumNaoAbre = !negado.ok && /Só a equipe/.test(negado.error) && !negado.pix;

  // chave do dono e saúde
  const saude = (await hoje()).saude;
  checks.avisaSemChave = saude.semChave === true && saude.ephemeral === true && saude.baixadoEm === 0;
  checks.avisaSemTurn = saude.turn === false && saude.gravando === true;

  // denúncia feita numa conversa particular
  await pedir(ana.s, 'friends:request', { id: beto.id });
  await pedir(beto.s, 'friends:accept', { id: ana.id });
  const dm = `dm:${ana.id}:${beto.id}`;
  const msg = await pedir(beto.s, 'message:send', { channelId: dm, content: 'xingamento <b>feio</b>' });
  checks.denuncia = (await pedir(ana.s, 'report:submit', { targetId: beto.id, channelId: dm, messageId: msg.id, category: 'Assédio ou ofensa', reason: 'me xingou' })).ok;
  checks.avisoDaDenuncia = await ate(() => vezes(dono.s, 'admin:novidade').some(x => x.tipo === 'denuncia' && !/xing|Ana|Beto/.test(x.texto)));
  checks.numeroDaDenuncia = await ate(() => vezes(dono.s, 'admin:pendencias').some(p => numeros(p) === '0,1,0'));
  let r = await hoje();
  const den = r.denuncias[0];
  checks.denunciaCompleta = den.messageContent === 'xingamento <b>feio</b>' && den.targetId === beto.id && den.reporterName === 'Ana' && den.antes.vezes === 0;

  // Pix: conferir continua sendo de uma pessoa
  const pedido = await pedir(beto.s, 'pix:create', { tier: 'lite' });
  await pedir(beto.s, 'pix:confirm', { orderId: pedido.orderId });
  checks.avisoDoPix = await ate(() => vezes(dono.s, 'admin:novidade').some(x => x.tipo === 'pix'));
  r = await hoje();
  checks.numeroDoPix = numeros(r.pendencias) === '1,1,0' && r.pix[0].id === pedido.orderId && r.pix[0].amount > 0;
  checks.pixNaoEntraSozinho = (await pedir(beto.s, 'auth:resume', { token: beto.token })).me.grInfo.tier === 'none';

  // pedido de ajuda: respondido sai da conta, a pessoa escreveu de novo volta
  const ajuda = (await pedir(ana.s, 'support:send', { kind: 'ajuda', title: 'Não abre', text: 'A loja não abre no meu celular' })).ticket;
  checks.numeroDoPedido = numeros((await hoje()).pendencias) === '1,1,1';
  await pedir(dono.s, 'admin:support-update', { id: ajuda.id, text: 'Vou olhar' });
  checks.respondidoSaiDaConta = numeros((await hoje()).pendencias) === '1,1,0';
  await pedir(ana.s, 'support:reply', { id: ajuda.id, text: 'Continua igual' });
  checks.respostaVoltaParaConta = numeros((await hoje()).pendencias) === '1,1,1';
  await pedir(dono.s, 'admin:support-update', { id: ajuda.id, status: 'feito' });
  await pedir(dono.s, 'admin:pix-reject', { orderId: pedido.orderId, reason: 'não caiu' });

  // resolver a denúncia
  checks.outraContaNaoResolve = !(await pedir(beto.s, 'report:resolve', { reportId: den.id, resultado: 'nada' })).ok;
  checks.resolve = (await pedir(dono.s, 'report:resolve', { reportId: den.id, resultado: 'agiu' })).ok;
  checks.tudoEmDia = numeros((await hoje()).pendencias) === '0,0,0' && await ate(() => numeros(vezes(dono.s, 'admin:pendencias').at(-1)) === '0,0,0');
  await ate(() => vezes(ana.s, 'app:notify').some(x => /denúncia/.test(x.text)));
  const aviso = vezes(ana.s, 'app:notify').map(x => x.text);
  checks.quemDenunciouSabe = aviso.includes('Obrigado por avisar. A equipe analisou a sua denúncia.') && !aviso.some(x => /silenci|banid|puni/i.test(x));

  // segunda denúncia: a equipe vê que já houve uma; quem denunciou está fora do app
  await sleep(15200); // intervalo entre denúncias da mesma pessoa
  const de2 = await pedir(ana.s, 'report:submit', { targetId: beto.id, category: 'Outro', reason: 'de novo' });
  if (!de2.ok) throw new Error('segunda denúncia: ' + de2.error);
  const outra = (await hoje()).denuncias[0];
  checks.lembraDaAnterior = outra?.antes.vezes === 1 && outra.antes.agiu === 1;
  ana.s.close();
  await sleep(300);
  // cliente antigo não manda resultado: continua resolvendo, sem aviso
  checks.contaComumNuncaRecebeu = [...vezes(ana.s, 'admin:pendencias'), ...vezes(beto.s, 'admin:pendencias'), ...vezes(beto.s, 'admin:novidade')].length === 0;
  checks.resolveDeNovo = (await pedir(dono.s, 'report:resolve', { reportId: outra.id, resultado: 'nada' })).ok;
  await pedir(beto.s, 'report:submit', { targetId: ana.id, category: 'Outro' });
  const antiga = (await hoje()).denuncias[0];
  checks.clienteAntigoResolve = (await pedir(dono.s, 'report:resolve', { reportId: antiga.id })).ok && !(await hoje()).denuncias.length && !vezes(beto.s, 'app:notify').some(x => /denúncia/.test(x.text));

  const dias = (await hoje()).dias;
  checks.quatorzeDias = dias.length === 14 && dias.at(-1).contas === 3 && dias.at(-1).visitas === 3 && dias.at(-1).em <= Date.now() && dias.at(-1).em > Date.now() - 86400000;

  // religa com a chave: o aviso some, o histórico e o recado para quem estava fora ficam
  await sleep(1500); // a gravação junta as mudanças por 300 ms
  await t.desligar();
  await t.ligar({ NITEGR_CHAVE_DONO: 'ChaveDoDono99' });
  const s = await t.conectar({ ip: dono.ip, device: dono.device });
  await pedir(s, 'auth:resume', { token: dono.token });
  checks.comChaveNaoAvisa = (await pedir(s, 'admin:hoje')).saude.semChave === false;
  const a2 = await t.conectar({ ip: ana.ip, device: ana.device });
  checks.recadoEspera = (await pedir(a2, 'auth:resume', { token: ana.token })).notices.some(n => /analisou a sua denúncia/.test(n.text));
  await pedir(a2, 'report:submit', { targetId: beto.id, category: 'Outro' });
  checks.historicoSobrevive = (await pedir(s, 'admin:hoje')).denuncias[0]?.antes.vezes === 2;

  // promovido vê os números na hora, mas não fica sabendo da falta da chave
  await sleep(1500);
  await t.desligar();
  await t.ligar();
  const d3 = await t.conectar({ ip: dono.ip, device: dono.device }), a3 = await t.conectar({ ip: ana.ip, device: ana.device });
  await pedir(d3, 'auth:resume', { token: dono.token });
  await pedir(a3, 'auth:resume', { token: ana.token });
  await pedir(d3, 'admin:promote', { id: ana.id });
  checks.promovidoRecebe = await ate(() => vezes(a3, 'admin:pendencias').at(-1)?.denuncias === 1);
  checks.soODonoSabeDaChave = (await pedir(a3, 'admin:hoje')).saude.semChave === false && (await pedir(d3, 'admin:hoje')).saude.semChave === true;
});
