// Transmissão da tela do iPhone: passe, público, sinais, queda e quem não pode entrar.
const { preparar, ate, sleep } = require('./apoio');
const { io } = require('socket.io-client');
const t = preparar('tela');
const { pedir, checks } = t;

t.rodar(async () => {
  await t.ligar({ NITEGR_QUEDA_S: '3' });
  const ana = await t.conta('Ana'), beto = await t.conta('Beto'), caio = await t.conta('Caio');
  await pedir(beto.s, 'friends:request', { id: caio.id }); await pedir(caio.s, 'friends:accept', { id: beto.id });
  let recusa = '';
  const extensao = (passe) => new Promise(r => {
    const s = io(t.url + '/tela', { transports: ['websocket'], reconnection: false, forceNew: true, auth: { passe }, extraHeaders: { 'cf-connecting-ip': '203.0.113.200' } });
    s.recebidos = [];
    s.onAny((e, d) => s.recebidos.push([e, d]));
    s.once('connect_error', (e) => { recusa = e.message; r(null); });
    s.on('inicio', () => r(s));
  });
  const ultimo = (s, e) => s.recebidos.filter(([x]) => x === e).map(([, d]) => d).pop();
  const q = { height: 1080, fps: 30, bitrate: 6000000 };

  checks.foraDaSala = !(await pedir(beto.s, 'tela:preparar', { qualidade: q })).ok;
  checks.passeErrado = (await extensao('inventado')) === null && /toque em Transmitir/.test(recusa);

  const lig = await pedir(beto.s, 'call:start', { id: caio.id });
  await pedir(caio.s, 'call:accept', { id: lig.ligacao.id });
  const canal = lig.ligacao.canal;
  checks.sala = (await pedir(beto.s, 'voice:join', { channelId: canal })).ok && (await pedir(caio.s, 'voice:join', { channelId: canal })).ok;
  checks.planoLimita = !(await pedir(beto.s, 'tela:preparar', { qualidade: { height: 1440, fps: 60, bitrate: 50000000 } })).ok;

  let p = await pedir(beto.s, 'tela:preparar', { qualidade: q, modo: 'smooth', som: true });
  checks.passe = p.ok && p.passe.length > 20;
  let ext = await extensao(p.passe);
  const inicio = ultimo(ext, 'inicio');
  checks.inicio = inicio.quem.join() === caio.s.id && inicio.iceServers.length > 0 && inicio.qualidade.height === 1080 && inicio.som === true;
  checks.donoSabe = await ate(() => ultimo(beto.s, 'tela:situacao')?.ativa === true);
  checks.aoVivo = await ate(() => ultimo(caio.s, 'voice:state')?.users.find(u => u.uid === beto.id)?.streaming === true);

  ext.emit('sinal', { para: caio.s.id, novo: true, description: { type: 'offer', sdp: 'v=0', extra: 1 } });
  checks.ofertaChega = await ate(() => ultimo(caio.s, 'tela:sinal')?.description?.sdp === 'v=0') && ultimo(caio.s, 'tela:sinal').novo === true && !('extra' in ultimo(caio.s, 'tela:sinal').description);
  ext.emit('sinal', { para: ana.s.id, description: { type: 'offer', sdp: 'v=0' } });
  caio.s.emit('tela:sinal', { id: p.id, description: { type: 'answer', sdp: 'resposta' } });
  checks.respostaChega = await ate(() => ultimo(ext, 'sinal')?.description?.sdp === 'resposta') && ultimo(ext, 'sinal').de === caio.s.id;
  ana.s.emit('tela:sinal', { id: p.id, description: { type: 'answer', sdp: 'intrusa' } });
  await sleep(300);
  checks.foraNaoRecebe = !ultimo(ana.s, 'tela:sinal') && ultimo(ext, 'sinal').description.sdp === 'resposta';

  await pedir(beto.s, 'tela:ajustar', { som: false, qualidade: { height: 720, fps: 30, bitrate: 2500000 } });
  checks.ajuste = await ate(() => ultimo(ext, 'ajuste')?.som === false && ultimo(ext, 'ajuste').qualidade.height === 720);
  checks.ajusteLimitado = !(await pedir(beto.s, 'tela:ajustar', { qualidade: { height: 1440, fps: 60, bitrate: 9e6 } })).ok;
  await pedir(beto.s, 'tela:marca', { ligada: true });
  checks.marca = await ate(() => ultimo(ext, 'marca')?.ligada === true);
  ext.emit('aviso', { tipo: 'voz' });
  checks.aviso = await ate(() => ultimo(beto.s, 'tela:situacao')?.aviso === 'voz');

  // quem assiste sai e volta: a extensão fica sabendo
  await pedir(caio.s, 'voice:join', { channelId: canal });
  checks.publicoAtualiza = ext.recebidos.some(([e, d]) => e === 'quem' && d.quem.length === 0) && await ate(() => ultimo(ext, 'quem')?.quem.length === 1);

  // queda curta da extensão: volta com o mesmo passe, sem avisar que acabou
  ext.disconnect(); await sleep(400);
  ext = await extensao(p.passe);
  checks.voltaDaQueda = !!ext && !caio.s.recebidos.some(([e]) => e === 'tela:fim');
  // queda longa: acaba sozinha
  ext.disconnect();
  checks.quedaLonga = await ate(() => ultimo(caio.s, 'tela:fim')?.id === p.id, 6000) && ultimo(beto.s, 'tela:situacao').motivo === 'caiu' && (await extensao(p.passe)) === null;

  // parar pelo app e parar pelo iPhone
  p = await pedir(beto.s, 'tela:preparar', { qualidade: q });
  ext = await extensao(p.passe);
  await pedir(beto.s, 'tela:parar');
  checks.parar = await ate(() => ultimo(ext, 'parar')?.motivo === 'pedido') && await ate(() => !ultimo(caio.s, 'voice:state').users.some(u => u.streaming));
  p = await pedir(beto.s, 'tela:preparar', { qualidade: q });
  ext = await extensao(p.passe);
  ext.emit('fim');
  checks.pararNoIphone = await ate(() => ultimo(beto.s, 'tela:situacao')?.motivo === 'iphone');

  // sair da chamada encerra na hora
  p = await pedir(beto.s, 'tela:preparar', { qualidade: q });
  ext = await extensao(p.passe);
  await pedir(beto.s, 'voice:leave');
  checks.sairEncerra = await ate(() => ultimo(ext, 'parar')?.motivo === 'saiu', 2000);
  for (const c of [ana, beto, caio]) c.s.close();
  ext.close();
});
