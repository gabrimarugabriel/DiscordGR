// Denúncias guardadas pela 1.1 continuam aparecendo depois de atualizar.
const { preparar, sleep, ate } = require('./apoio');
const t = preparar('denuncias'), { checks, pedir, conta, vezes, conectar } = t;
t.rodar(async () => {
  await t.ligar();
  const dono = await conta('Dono'), ana = await conta('Ana'), rui = await conta('Rui');
  const srv = (await pedir(ana.s, 'server:create', { name: 'Casa' })).serverId;
  const code = (await pedir(ana.s, 'invite:create', { serverId: srv })).code;
  await pedir(rui.s, 'server:join', { code });
  let ult;
  for (let i = 0; i < 52; i++) { ult = await conta('P' + i); await pedir(ult.s, 'server:join', { code }); if (i < 50) ult.s.close(); }
  await sleep(3500);
  const de = (c) => vezes(c.s, 'server:update').filter(x => x.id === srv);
  const n = de(ana).length, novo = await conta('Final');
  const r = await pedir(novo.s, 'server:join', { code });
  checks.entraNaHora = r.ok && de(novo).at(-1)?.members[novo.id];
  checks.outrosDepois = de(ana).length === n && await ate(() => de(ana).at(-1).members[novo.id]);
  const canal = de(ana).at(-1).channels[0].id;
  await pedir(ana.s, 'message:send', { channelId: canal, content: 'olá' });
  checks.recebeMensagens = await ate(() => vezes(novo.s, 'message:new').some(x => x.message.content === 'olá'));
  await pedir(novo.s, 'server:leave', { serverId: srv });
  await pedir(ana.s, 'message:send', { channelId: canal, content: 'depois' });
  await sleep(200);
  checks.saiNaHora = vezes(novo.s, 'server:removed').length === 1 && !vezes(novo.s, 'message:new').some(x => x.message.content === 'depois');
  checks.outrosSabemDaSaida = await ate(() => !de(ana).at(-1).members[novo.id]);
  await pedir(novo.s, 'report:submit', { targetId: rui.id, category: 'Outro' });
  await pedir(ult.s, 'report:submit', { serverId: srv, targetId: rui.id, category: 'Outro' });
  await pedir(ana.s, 'server:transfer', { serverId: srv, toId: rui.id });
  checks.antes = (await pedir(dono.s, 'admin:hoje')).denuncias.length === 1;
  await sleep(1000); await t.desligar(); await t.ligar();
  const d = await conectar({ ip: dono.ip, device: dono.device }); await pedir(d, 'auth:resume', { token: dono.token });
  checks.migrou = (await pedir(d, 'admin:hoje')).denuncias.length === 2;
});
