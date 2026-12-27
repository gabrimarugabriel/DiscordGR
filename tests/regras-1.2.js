// Regras do servidor que a 1.2 mudou: denúncias, reenvio, encaminhar, fotos sem localização, 2FA, voz e outras.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { preparar, sleep, ate } = require('./apoio');
const t = preparar('regras12'), { checks, pedir, conta, vezes, conectar } = t;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const totp = (seg) => { let b = ''; for (const c of seg) b += B32.indexOf(c).toString(2).padStart(5, '0'); const k = Buffer.from(b.match(/.{8}/g).map(x => parseInt(x, 2)));
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = crypto.createHmac('sha1', k).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
// JPEG com orientação 6 e GPS
function jpeg(ordem) {
  const w = Buffer.alloc(120), le = ordem === 'II';
  const u16 = (v, p) => (le ? w.writeUInt16LE(v, p) : w.writeUInt16BE(v, p)), u32 = (v, p) => (le ? w.writeUInt32LE(v, p) : w.writeUInt32BE(v, p));
  w.write(ordem, 0); u16(42, 2); u32(8, 4); u16(2, 8);
  u16(0x112, 10); u16(3, 12); u32(1, 14); u16(6, 18);
  u16(0x8825, 22); u16(4, 24); u32(1, 26); u32(40, 30);
  u16(2, 40); u16(1, 42); u16(2, 44); u32(2, 46); w.write('S\0', 50);
  u16(2, 54); u16(5, 56); u32(3, 58); u32(80, 62);
  for (let i = 80; i < 104; i++) w[i] = 0x77;
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), w]), xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude="23,1S"/>', 'latin1');
  const seg = (b) => { const c = Buffer.from([0xff, 0xe1, 0, 0]); c.writeUInt16BE(b.length + 2, 2); return Buffer.concat([c, b]); };
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(exif), seg(xmp), Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);
}
t.rodar(async () => {
  await t.ligar({ ADMIN_IDS: '1,2' });
  const dono = await conta('Dono'), adm2 = await conta('Segunda'), ana = await conta('Ana'), beto = await conta('Beto'), rui = await conta('Rui');
  for (const c of [ana, beto, rui]) await pedir(c.s, 'rules:accept');
  const amigos = async (a, b) => { await pedir(a.s, 'friends:request', { id: b.id }); await pedir(b.s, 'friends:accept', { id: a.id }); };
  const dm = (a, b) => 'dm:' + [a.id, b.id].sort((x, y) => x - y).join(':');
  await amigos(ana, beto);
  const srv = (await pedir(ana.s, 'server:create', { name: 'Casa' })).serverId;
  const code = (await pedir(ana.s, 'invite:create', { serverId: srv })).code;
  for (const c of [beto, rui]) await pedir(c.s, 'server:join', { code });
  const ver = (c) => vezes(c.s, 'server:update').filter(x => x.id === srv).at(-1);
  await ate(() => ver(rui)); await sleep(300);
  const geral = ver(ana).channels.find(c => c.type === 'text').id, voz = ver(ana).channels.find(c => c.type === 'voice').id;
  const cargo = async (c) => pedir(ana.s, 'member:toggle-role', { serverId: srv, targetId: c.id, roleId: 'role-mod' });
  await cargo(beto);

  // denúncias
  await pedir(rui.s, 'report:submit', { serverId: srv, targetId: beto.id, category: 'Outro' });
  await ate(() => ver(ana).reports.length);
  await sleep(200);
  const rep = ver(ana).reports[0];
  checks.donaVe = rep?.targetId === beto.id;
  checks.alvoNaoVe = ver(beto).reports.length === 0;
  checks.alvoNaoResolve = !(await pedir(beto.s, 'report:resolve', { reportId: rep.id })).ok;
  await pedir(beto.s, 'report:submit', { serverId: srv, targetId: ana.id, category: 'Outro' });
  checks.contraDonaVaiParaEquipe = (await pedir(dono.s, 'admin:hoje')).denuncias.some(d => d.targetId === ana.id);

  // canais
  checks.modNaoSeTranca = /Quem pode ver/.test((await pedir(beto.s, 'channel:create', { serverId: srv, name: 'x', isPrivate: true, allowedRoles: [] })).error || '');
  const priv = await pedir(beto.s, 'channel:create', { serverId: srv, name: 'priv', isPrivate: true, allowedRoles: ['role-mod'] });
  checks.modComCargo = priv.ok;
  checks.modNaoTranca = !(await pedir(beto.s, 'channel:update', { serverId: srv, channelId: priv.channelId, allowedRoles: [] })).ok;
  const novo = (await pedir(ana.s, 'channel:create', { serverId: srv, name: 'dois', slowmode: 60 })).channelId;
  await pedir(ana.s, 'channel:create', { serverId: srv, name: 'v2', type: 'voice' });
  const tres = (await pedir(ana.s, 'channel:create', { serverId: srv, name: 'tres' })).channelId;
  checks.moveOk = (await pedir(ana.s, 'channel:update', { serverId: srv, channelId: tres, move: 'up' })).ok;
  await sleep(200);
  checks.moveu = ver(ana).channels.filter(c => c.type !== 'voice').map(c => c.name).join() === 'geral,priv,tres,dois' && /^Moveu/.test(ver(ana).auditLog[0].action);
  checks.jaEPrimeiro = /primeiro/.test((await pedir(ana.s, 'channel:update', { serverId: srv, channelId: geral, move: 'up' })).error);
  checks.jaEUltimo = /último/.test((await pedir(ana.s, 'channel:update', { serverId: srv, channelId: novo, move: 'down' })).error);

  // modo lento
  await pedir(ana.s, 'bots:ligar', { serverId: srv, bot: 'xerife', ligado: true });
  const cfg = await pedir(ana.s, 'bots:configurar', { serverId: srv, bot: 'xerife', config: { palavras: ['chato'], links: true } });
  checks.cfg = cfg.ok;
  const manda = (c, channelId, content, m = {}) => pedir(c.s, 'message:send', { channelId, content, ...m });
  checks.barrada = !(await manda(rui, novo, 'que chato')).ok;
  checks.corrigidaPassa = (await manda(rui, novo, 'que legal')).ok;
  checks.seguinteEspera = /Modo lento: espere \d+s entre mensagens\./.test((await manda(rui, novo, 'mais uma')).error);

  // mensagens
  const m1 = await manda(rui, geral, 'segredo feio'), m2 = await manda(ana, geral, 'resposta', { replyToId: m1.id });
  await pedir(rui.s, 'message:delete', { channelId: geral, messageId: m1.id });
  const lista = async (c, id) => (await pedir(c.s, 'channel:open', { channelId: id })).messages || [];
  checks.citacaoSome = (await lista(ana, geral)).find(m => m.id === m2.id).replyTo.content === 'Mensagem apagada';
  const enq = await manda(rui, geral, '', { poll: { question: 'Qual?', options: ['A', 'B'] } });
  // encaminhar para quem está fora, com a conversa fechada
  await pedir(beto.s, 'dm:close', { id: ana.id });
  const vis = await conectar({ device: beto.device, ip: beto.ip });
  beto.s.close(); vis.close(); await sleep(200);
  checks.encaminha = (await pedir(ana.s, 'message:forward', { fromChannelId: geral, messageId: enq.id, toChannelId: dm(ana, beto) })).ok;
  const enc = (await lista(ana, dm(ana, beto))).at(-1);
  checks.enqueteVirouTexto = enc.content === '📊 **Qual?**\n• A\n• B';
  checks.encaminhadaNaoEdita = /encaminhada/.test((await pedir(ana.s, 'message:edit', { channelId: dm(ana, beto), messageId: enc.id, content: 'z' })).error);
  beto.s = await conectar({ device: beto.device, ip: beto.ip });
  const volta = await pedir(beto.s, 'auth:resume', { token: beto.token });
  checks.dmAparece = volta.me.dms[0] === ana.id && volta.naoLidas.some(n => n.channelId === dm(ana, beto) && n.count === 1);
  await pedir(beto.s, 'dm:close', { id: ana.id });
  checks.fecharLe = vezes(beto.s, 'channel:read').some(x => x.channelIds[0] === dm(ana, beto));
  const topo = await manda(ana, geral, 'topico');
  await pedir(rui.s, 'thread:send', { channelId: geral, messageId: topo.id, content: 'spam' });
  const citaRui = await manda(ana, geral, 're', { replyToId: enq.id });

  // imagem recusada não muda o nome
  checks.perfilErro = !(await pedir(rui.s, 'profile:update', { displayName: 'Outro Nome', avatar: 'data:text/plain;base64,AA' })).ok;
  checks.nomeFicou = (await pedir(ana.s, 'profiles:get', { ids: [rui.id] })).profiles[rui.id].displayName === 'Rui';
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  checks.perfilOk = (await pedir(dono.s, 'profile:update', { displayName: 'Dono Novo', avatar: 'data:image/png;base64,' + png })).ok;
  const pd = (await pedir(ana.s, 'profiles:get', { ids: ['1'] })).profiles['1'];
  checks.perfilMudou = pd.displayName === 'Dono Novo' && /^\/uploads\//.test(pd.avatar);

  // envio de arquivos
  const sobe = async (corpo, type, token = dono.token) => (await fetch(`${t.url}/api/upload?name=a&type=${encodeURIComponent(type)}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: corpo })).json();
  const PNG = Buffer.from(png, 'base64'), BMP = Buffer.from('BM' + 'x'.repeat(60));
  checks.pngFalso = (await sobe(PNG, 'image/bmp')).type === 'image/png' && (await sobe(PNG, 'image/bmp', ana.token)).type === 'image/png';
  checks.bmp = (await sobe(BMP, 'image/bmp')).type === 'application/octet-stream';
  checks.textoFica = (await sobe(Buffer.from('oi'), 'text/plain')).type === 'text/plain';
  for (const o of ['II', 'MM']) {
    const b = jpeg(o), r = await sobe(b, 'image/jpeg'), d = fs.readFileSync(path.join(t.dir, 'anexos', r.id));
    const ori = d.subarray(12); const p = 18;
    checks['gps' + o] = b.includes('GPSL') && b.includes(Buffer.alloc(24, 0x77)) && d.length === b.length && !d.includes('GPSL') && !d.includes(0x77) && (o === 'II' ? ori.readUInt16LE(p) : ori.readUInt16BE(p)) === 6 && d.subarray(-9).equals(b.subarray(-9));
  }
  const curto = jpeg('II').subarray(0, 60), rc = await sobe(curto, 'image/jpeg');
  checks.cortado = rc.type === 'image/jpeg' && fs.readFileSync(path.join(t.dir, 'anexos', rc.id)).equals(curto);

  // voz
  await pedir(rui.s, 'voice:join', { channelId: voz }); await pedir(ana.s, 'voice:join', { channelId: voz });
  await pedir(rui.s, 'voice:soundboard', { soundId: 'sound-free' });
  await pedir(dono.s, 'admin:mute', { id: rui.id, minutes: 10 });
  checks.silenciadoSai = await ate(() => vezes(rui.s, 'voice:left').length);
  checks.somPara = await ate(() => vezes(ana.s, 'voice:stop-sound').some(x => x.uid === rui.id));
  checks.silenciadoNaoEntra = !(await pedir(rui.s, 'voice:join', { channelId: voz })).ok;
  await pedir(dono.s, 'admin:mute', { id: rui.id, minutes: 0 });
  checks.voltaAEntrar = (await pedir(rui.s, 'voice:join', { channelId: voz })).ok;

  // limpeza do ADM
  await pedir(dono.s, 'admin:purge-messages', { id: rui.id });
  const depois = await lista(ana, geral);
  checks.topicoLimpo = depois.find(m => m.id === topo.id).thread.length === 0 && depois.find(m => m.id === citaRui.id).replyTo.content === 'Mensagem apagada';

  // ligação perdida
  await pedir(ana.s, 'voice:leave');
  const lig = await pedir(ana.s, 'call:start', { id: beto.id });
  await pedir(ana.s, 'call:hangup', { id: lig.ligacao?.id });
  const nl = async (c) => (await pedir(c.s, 'auth:resume', { token: c.token })).naoLidas.find(n => n.channelId === dm(ana, beto))?.count || 0;
  checks.perdidaSoParaQuemRecebe = await nl(ana) === 0 && await nl(beto) === 1;

  // sair e ser banido
  await pedir(rui.s, 'server:leave', { serverId: srv });
  checks.baneQuemSaiu = (await pedir(ana.s, 'member:ban', { serverId: srv, targetId: rui.id })).ok;
  checks.naoVolta = /banido/.test((await pedir(rui.s, 'server:join', { code })).error);

  // assistente
  const ia = (await pedir(ana.s, 'ia:abrir')).groupId, foto = await sobe(BMP, 'application/zip', ana.token);
  await pedir(ana.s, 'message:send', { channelId: ia, content: '', attachments: [{ id: foto.id }] });
  checks.iaFoto = (await lista(ana, ia)).at(-1).content.startsWith('Ainda não consigo ver fotos');
  await manda(ana, ia, '[figurinha:oi]');
  checks.iaFigurinha = await ate(() => vezes(ana.s, 'message:new').filter(x => x.message.isIA && x.channelId === ia).length === 2);
  console.log('   ', vezes(ana.s, 'message:new').filter(x => x.message.isIA).at(-1)?.message.content);

  // novo acesso
  const nov = await conectar(), l1 = await pedir(nov, 'auth:login', { id: ana.id, password: 'SenhaForte123' });
  const e1 = await pedir(nov, 'auth:resume', { token: l1.token });
  checks.avisoNoAntigo = await ate(() => vezes(ana.s, 'app:notice').some(n => /Novo acesso/.test(n.text)));
  checks.avisoNaoNoNovo = !e1.notices.length && !vezes(nov, 'app:notice').length;
  const ds = 'aparelho-zz-1', fora = await conectar({ device: ds });
  rui.s.close(); await sleep(200);
  const l2 = await pedir(fora, 'auth:login', { id: rui.id, password: 'SenhaForte123' }), e2 = await pedir(fora, 'auth:resume', { token: l2.token });
  checks.novoNaoRecebe = e2.notices.length === 0;
  rui.s = await conectar({ device: rui.device, ip: rui.ip });
  const e3 = await pedir(rui.s, 'auth:resume', { token: rui.token });
  checks.outroRecebe = e3.notices.length === 1 && !('exceto' in e3.notices[0]);

  // 2FA
  const u = await conta('Dois'); u.s.close();
  const s2 = await conectar(), reg = await pedir(s2, 'auth:register', { displayName: 'Fator', passwordMode: 'fixed', password: 'SenhaForte123' });
  await pedir(s2, 'auth:resume', { token: reg.token });
  const k1 = (await pedir(s2, 'security:totp-start')).secret;
  checks.liga2fa = (await pedir(s2, 'security:totp-enable', { code: totp(k1) })).ok;
  const [c1, c2] = reg.recoveryCodes;
  const entra = async (x) => pedir(await conectar(), 'auth:login', { id: reg.id, password: 'SenhaForte123', totp: x });
  checks.entraComCodigo = (await entra(c1)).ok;
  checks.codigoRepetido = !(await entra(c1)).ok;
  checks.desativa = (await pedir(s2, 'security:totp-disable', { password: 'SenhaForte123', code: c2 })).ok;
  const k2 = (await pedir(s2, 'security:totp-start')).secret;
  checks.chaveNova = k1 !== k2 && !(await pedir(s2, 'security:totp-enable', { code: totp(k1) })).ok;

  // pacote: já tem um item
  const cat = require('../server/catalog'), b = cat.BUNDLES[0], preco = (i) => cat.SHOP_ITEMS.find(x => x.id === i).price;
  await pedir(dono.s, 'admin:give-item', { id: ana.id, itemId: b.items[0] });
  await pedir(dono.s, 'admin:set-points', { id: ana.id, amount: 1e6 });
  await pedir(ana.s, 'shop:buy', { bundleId: b.id });
  const sobrou = vezes(ana.s, 'me:update').at(-1).points, esperado = 1e6 - Math.round(b.items.slice(1).reduce((a, i) => a + preco(i), 0) * (1 - b.discount));
  checks.pacote = Math.abs(sobrou - esperado) < 200;
  // GR vencido
  const gr = cat.SHOP_ITEMS.find(i => i.grOnly && cat.EQUIP_SLOTS.includes(i.category));
  await pedir(dono.s, 'admin:set-gr', { id: ana.id, tier: 'plus', days: 1 }); await pedir(dono.s, 'admin:give-item', { id: ana.id, itemId: gr.id });
  await pedir(ana.s, 'shop:equip', { itemId: gr.id });
  const eq = async () => (await pedir(beto.s, 'profiles:get', { ids: [ana.id] })).profiles[ana.id].equipped[gr.category];
  checks.comGr = await eq() === gr.id;
  await pedir(dono.s, 'admin:set-gr', { id: ana.id, tier: 'none' });
  checks.semGr = await eq() === null;
  await pedir(dono.s, 'admin:set-gr', { id: ana.id, tier: 'plus', days: 1 });
  checks.voltaGr = await eq() === gr.id;

  // dois banimentos
  await pedir(dono.s, 'admin:ban', { id: u.id, scope: { account: true }, minutes: 60 }); await pedir(dono.s, 'admin:ban', { id: u.id, scope: { account: true }, minutes: 90 });
  const bans = (await pedir(dono.s, 'admin:bans')).bans;
  await pedir(dono.s, 'admin:unban', { banId: bans[0].id });
  checks.desbane = (await pedir(await conectar(), 'auth:login', { id: u.id, password: 'SenhaForte123' })).ok;

  // pedido respondido com a pessoa fora
  const ped = (await pedir(rui.s, 'support:send', { kind: 'ajuda', title: 'Ajuda aqui', text: 'não consigo abrir a loja' })).ticket;
  fora.close(); rui.s.close(); await sleep(300);
  const v0 = vezes(beto.s, 'profile:update').length;
  for (const x of ['um', 'dois']) await pedir(dono.s, 'admin:support-update', { id: ped.id, text: x });
  rui.s = await conectar({ device: rui.device, ip: rui.ip });
  const e4 = await pedir(rui.s, 'auth:resume', { token: rui.token });
  checks.umAvisoSo = e4.notices.length === 1 && /respondeu o seu pedido "Ajuda aqui"/.test(e4.notices[0].text);
  await sleep(5300);
  checks.naoPisca = !vezes(beto.s, 'profile:update').slice(v0).some(p => p.id === rui.id && p.status === 'offline');

  // registro
  for (let i = 0; i < 45; i++) { // o limite por conta é 30 a cada 10 s
    if (i % 25 === 24) await sleep(10200);
    await pedir(beto.s, 'server:leave', { serverId: srv }); await pedir(beto.s, 'server:join', { code });
    if (i % 9 === 8) await sleep(4000);
  }
  await sleep(300);
  const log = ver(ana).auditLog;
  checks.registroGuardaBan = log.some(a => /^Baniu Rui/.test(a.action)) && log.filter(a => /(Entrou no|Saiu do) servidor/.test(a.action)).length === 30;

  // sessões por rede
  const ip = '198.51.100.7';
  const toks = []; for (let i = 0; i < 38; i++) { const r = await pedir(await conectar({ ip: `198.51.101.${i}`, device: 'aparelho-ana' }), 'auth:login', { id: beto.id, password: 'SenhaForte123' }); toks.push(r.token); }
  let ok = 0, ruins = 0; const abertas = [];
  for (const k of toks) { const c = await conectar({ ip, device: 'aparelho-ana' }); abertas.push(c); if ((await pedir(c, 'auth:resume', { token: k })).ok) ok++; }
  for (let i = 0; i < 40; i++) { const c = await conectar({ ip }); if (/rápido demais/.test((await pedir(c, 'auth:resume', { token: 'x' + i })).error)) ruins++; c.close(); }
  checks.sessoesVoltam = ok === 38; checks.inventadasBarradas = ruins >= 9;
  if (ok !== 38) console.log('ok', ok, toks.filter(Boolean).length);
  abertas.forEach(c => c.close());

  // reenvio depois de reiniciar; ADMIN_IDS
  const n1 = await manda(ana, geral, 'uma vez só', { clientNonce: 'abc-1' });
  await pedir(dono.s, 'admin:promote', { id: ana.id });
  await sleep(1500);
  for (let i = 0; i < 2; i++) { await t.desligar(); await t.ligar({ ADMIN_IDS: '1' }); }
  const re = async (c) => { c.s = await conectar({ device: c.device, ip: c.ip }); return pedir(c.s, 'auth:resume', { token: c.token }); };
  const ra = await re(ana), r2 = await re(adm2);
  checks.tiradoNaoVoltaAdm = r2.me.isPlatformAdmin === false;
  checks.promovidaContinua = ra.me.isPlatformAdmin === true;
  const n2 = await manda(ana, geral, 'uma vez só', { clientNonce: 'abc-1' });
  checks.semDuplicar = n2.id === n1.id && n2.duplicate && (await lista(ana, geral)).filter(m => m.content === 'uma vez só').length === 1;
});
