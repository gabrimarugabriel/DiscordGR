// Sons próprios da soundboard: guardar, tocar para a sala, parar, remover e continuar lá depois de reiniciar.
const fs = require('fs'), path = require('path');
const { preparar, sleep, ate } = require('./apoio');
const t = preparar('sons');
const { pedir, checks, vezes } = t;

t.rodar(async () => {
  const extra = { NITEGR_LIMPEZA_ESPERA_S: '1' };
  await t.ligar(extra);
  const ana = await t.conta('Ana'), beto = await t.conta('Beto');
  const mp3 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sons', 'pum.mp3'));
  const enviar = async (c, corpo = mp3, tipo = 'audio/mpeg') => (await (await fetch(`${t.url}/api/upload?name=som.mp3&type=${encodeURIComponent(tipo)}`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}` }, body: corpo })).json()).id;

  const arquivo = await enviar(ana), r = await pedir(ana.s, 'sons:guardar', { arquivo, nome: 'Minha música' });
  const som = r.sons?.[0];
  checks.guarda = r.ok && som.nome === 'Minha música' && som.som === `/uploads/${arquivo}`;
  checks.contaRecebe = await ate(() => vezes(ana.s, 'me:update').pop()?.sons?.length === 1);
  checks.deOutraPessoa = !(await pedir(beto.s, 'sons:guardar', { arquivo, nome: 'x' })).ok;
  checks.naoEhSom = !(await pedir(ana.s, 'sons:guardar', { arquivo: await enviar(ana, 'isto é um texto comum'), nome: 'x' })).ok;
  checks.tipoErrado = !(await pedir(ana.s, 'sons:guardar', { arquivo: await enviar(ana, mp3, 'text/html'), nome: 'x' })).ok;
  checks.inventado = !(await pedir(ana.s, 'sons:guardar', { arquivo: '__proto__' })).ok;
  checks.grandeDemais = !(await pedir(ana.s, 'sons:guardar', { arquivo: await enviar(ana, Buffer.concat([mp3, Buffer.alloc(15 * 1048576)])), nome: 'x' })).ok;

  checks.foraDaSala = !(await pedir(ana.s, 'voice:soundboard', { soundId: som.id })).ok;
  await pedir(ana.s, 'friends:request', { id: beto.id }); await pedir(beto.s, 'friends:accept', { id: ana.id });
  const lig = await pedir(ana.s, 'call:start', { id: beto.id });
  await pedir(beto.s, 'call:accept', { id: lig.ligacao.id });
  for (const c of [ana, beto]) await pedir(c.s, 'voice:join', { channelId: lig.ligacao.canal });
  await pedir(ana.s, 'voice:soundboard', { soundId: som.id });
  checks.outroOuve = await ate(() => vezes(beto.s, 'voice:play-sound').some(d => d.som === som.som && d.uid === ana.id));
  checks.arquivoToca = (await fetch(t.url + som.som)).headers.get('content-type') === 'audio/mpeg';
  checks.soODono = !(await pedir(beto.s, 'voice:soundboard', { soundId: som.id })).ok;
  await pedir(beto.s, 'voice:soundboard', { soundId: 'sound-free' });
  checks.cornetaDeGraca = await ate(() => vezes(ana.s, 'voice:play-sound').some(d => d.soundId === 'sound-free'));
  await pedir(ana.s, 'voice:stop-sound');
  checks.para = await ate(() => vezes(beto.s, 'voice:stop-sound').some(d => d.uid === ana.id));

  for (let i = 0; i < 4; i++) await pedir(ana.s, 'sons:guardar', { arquivo: await enviar(ana), nome: 'mais ' + i });
  await sleep(1500);
  await t.desligar();
  await t.ligar(extra);
  const s = await t.conectar(ana), volta = await pedir(s, 'auth:resume', { token: ana.token });
  const eu = volta.me || volta.user || volta;
  checks.continuaSalvo = eu.sons?.length === 5 && (await fetch(t.url + som.som)).ok;
  await pedir(s, 'sons:tirar', { id: som.id });
  let fora = false;
  for (let i = 0; i < 40 && !fora; i++) { await sleep(150); fora = (await fetch(t.url + som.som)).status === 404; }
  checks.removerApagaOLink = fora;
  checks.outrosFicam = (await fetch(t.url + eu.sons[1].som)).ok;
  checks.umaVezSo = !(await pedir(s, 'sons:tirar', { id: som.id })).ok;
});
