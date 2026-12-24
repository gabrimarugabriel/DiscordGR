// Regras do servidor com contas de verdade: Pix (pedido, confirmação, aprovação, preços),
// permissões, convites, canais privados, busca e fixadas.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-regras-'));
const PORT = 37000 + Math.floor(Math.random() * 900);
const URL = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'SenhaForte123';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

async function start() {
  const child = spawn(process.execPath, [process.env.NITEGR_TESTE_SERVIDOR || path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), NITEGR_DADOS: DIR, DISCORDGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'anexos') }, stdio: ['ignore', 'pipe', 'pipe']
  });
  child.out = '';
  child.stdout.on('data', c => { child.out += c; });
  child.stderr.on('data', c => { child.out += c; });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(URL + '/api/health')).ok) return child; } catch {}
    if (child.exitCode !== null) break;
    await sleep(150);
  }
  throw new Error('servidor não subiu: ' + child.out.slice(-800));
}
const stop = (child) => new Promise(r => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGKILL'); });
function connect(shell) {
  return new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false, auth: { device: 'teste-' + Math.random().toString(36).slice(2, 12), shell } });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const call = (s, event, data = {}) => new Promise(r => s.emit(event, data, r));
async function account(name) {
  const s = await connect();
  let reg = await call(s, 'auth:register', { displayName: name, passwordMode: 'fixed', password: PASSWORD });
  while (!reg.ok && /Aguarde/.test(reg.error)) { await sleep(2600); reg = await call(s, 'auth:register', { displayName: name, passwordMode: 'fixed', password: PASSWORD }); }
  if (!reg.ok) throw new Error(reg.error);
  const me = await call(s, 'auth:resume', { token: reg.token });
  return { s, id: reg.id, token: reg.token, me: me.me, shop: me.shop };
}

(async () => {
  let child = await start();
  try {
    const adm = await account('Dona');     // #1
    const ana = await account('Ana');      // #2 (ADM fixo por padrão)
    await account('Tres');                 // #3
    const bia = await account('Bia');      // #4: conta comum
    const rui = await account('Rui');      // #5: conta comum
    const { s: a } = adm, { s: b } = bia, { s: r } = rui;

    // ---------- ligação de aviso ----------
    const toques = [], alheios = [];
    a.on('app:ligacao', l => toques.push(l)); b.on('app:ligacao', l => alheios.push(l));
    await call(a, 'admin:ligacao', { teste: true });
    await call(r, 'app:erro', { texto: 'tela quebrou' }); await call(b, 'app:erro', { texto: 'de novo' });
    const negado = await call(b, 'admin:ligacao', { teste: true });
    await sleep(200);
    checks.ligacaoSoParaODono = toques.length === 2 && alheios.length === 0 && negado.ok === false;
    checks.ligacaoNaoFalaTextoDeOutros = toques[1]?.detalhe.includes('tela quebrou') && !toques[1].fala.includes('tela quebrou');

    // ---------- Pix ----------
    for (const tier of ['constructor', '__proto__', 'none', {}]) {
      const x = await call(b, 'pix:create', { tier }), y = await call(b, 'gr:buy', { tier });
      if (x.ok || y.ok) checks['planoFalso_' + tier] = false;
    }
    await sleep(10100); // limite de ritmo dos pedidos
    const points = (await call(b, 'auth:resume', { token: bia.token })).me;
    checks.planoFalsoNaoMexeNosCristais = points.points === 2000 && points.grInfo.tier === 'none';
    checks.configSoParaCriador = !(await call(b, 'admin:pix-config')).ok && !(await call(ana.s, 'admin:pix-config')).ok;
    const cfg = await call(a, 'admin:pix-config');
    checks.configPadrao = cfg.config.name === 'Joao Gabriel A Sartori' && cfg.config.city === 'Unai' && cfg.config.prices.lite === 4.9 && cfg.config.prices.ultra === 24.9;
    checks.precoInvalido = !(await call(a, 'admin:pix-config', { save: true, name: 'X Y', city: 'Rio', prices: { lite: '0' } })).ok
      && !(await call(a, 'admin:pix-config', { save: true, name: 'X Y', city: 'Rio', prices: { lite: '1.999' } })).ok
      && !(await call(a, 'admin:pix-config', { save: true, name: '!!', city: 'Rio' })).ok;
    const old = await call(b, 'pix:create', { tier: 'lite' });
    const catalogPush = new Promise(res => b.once('shop:catalog', res));
    const saved = await call(a, 'admin:pix-config', { save: true, name: 'Loja São João', city: 'Belém', prices: { lite: '5,50', plus: 11, ultra: 30 } });
    checks.precoMudaNaLoja = saved.ok && saved.config.name === 'Loja Sao Joao' && (await catalogPush).grTiers.lite.priceBRL === 5.5;
    const neu = await call(b, 'pix:create', { tier: 'lite' });
    checks.pedidoUsaPrecoNovo = neu.amount === 5.5 && neu.payload.includes('54045.50') && neu.payload.includes('5913Loja Sao Joao') && neu.payload.includes('6005Belem');
    const mine = await call(b, 'pix:list-mine');
    checks.pedidoAntigoMantemValor = mine.orders.find(o => o.id === old.orderId).amount === 4.9;
    checks.pedidoDeOutroNaoAbre = !(await call(r, 'pix:confirm', { orderId: old.orderId })).ok && !(await call(r, 'pix:cancel', { orderId: old.orderId })).ok
      && !(await call(r, 'pix:list-mine')).orders.length && !(await call(r, 'admin:pix-approve', { orderId: old.orderId })).ok;
    checks.aprovarSoDepoisDoAviso = !(await call(a, 'admin:pix-approve', { orderId: old.orderId })).ok;
    await call(b, 'pix:confirm', { orderId: old.orderId });
    checks.naoCancelaDepoisDoAviso = !(await call(b, 'pix:cancel', { orderId: old.orderId })).ok;
    const [p1, p2] = await Promise.all([call(a, 'admin:pix-approve', { orderId: old.orderId }), call(ana.s, 'admin:pix-approve', { orderId: old.orderId })]);
    const after = (await call(b, 'auth:resume', { token: bia.token })).me;
    checks.aprovacaoDuplaContaUma = [p1, p2].filter(x => x.ok).length === 1 && after.points === 3000
      && Math.abs(after.grInfo.expiresAt - Date.now() - 30 * 86400000) < 60000;
    checks.aprovadoNaoRecusa = !(await call(a, 'admin:pix-reject', { orderId: old.orderId })).ok;

    // ---------- servidores e permissões ----------
    const srv = (await call(b, 'server:create', { name: 'Casa' })).serverId;
    const code = (await call(b, 'invite:create', { serverId: srv })).code;
    checks.idDoServidorNaoEConvite = !(await call(r, 'server:join', { code: srv })).ok;
    checks.conviteEntra = (await call(r, 'server:join', { code })).ok;
    const view = async (s, token) => (await call(s, 'auth:resume', { token })).servers.find(x => x.id === srv);
    const role = (await call(b, 'role:create', { serverId: srv, name: 'Gestor' })).roleId;
    const low = (await call(b, 'role:create', { serverId: srv, name: 'Baixo' })).roleId;
    await call(b, 'role:update', { serverId: srv, roleId: role, permissions: ['MANAGE_ROLES', 'MANAGE_CHANNELS', 'SEND_MESSAGES'] });
    await call(b, 'member:toggle-role', { serverId: srv, targetId: rui.id, roleId: role });
    await call(r, 'role:update', { serverId: srv, roleId: low, permissions: ['BAN_MEMBERS', 'KICK_MEMBERS', 'ADMINISTRATOR', 'MANAGE_CHANNELS'] });
    checks.naoConcedeOQueNaoTem = (await view(b, bia.token)).roles.find(x => x.id === low).permissions.join() === 'MANAGE_CHANNELS';
    const secret = (await call(b, 'channel:create', { serverId: srv, name: 'segredo', isPrivate: true, allowedRoles: [] })).channelId;
    checks.canalPrivadoProtegido = !(await call(r, 'channel:update', { serverId: srv, channelId: secret, isPrivate: false })).ok
      && !(await call(r, 'channel:delete', { serverId: srv, channelId: secret })).ok
      && !(await call(r, 'channel:open', { channelId: secret })).ok && !(await call(r, 'message:pins', { channelId: secret })).ok;

    // ---------- mensagens ----------
    const channel = (await view(b, bia.token)).channels.find(c => c.type === 'text' && !c.isPrivate).id;
    const sent = await call(r, 'message:send', { channelId: channel, content: 'Ação às três: ' + 'x'.repeat(400) + ' fim_do_texto' });
    checks.buscaSemAcentoETextoLongo = (await call(b, 'message:search', { channelId: channel, query: 'acao FIM_DO' })).results.some(m => m.id === sent.id);
    await call(b, 'message:pin', { channelId: channel, messageId: sent.id });
    checks.fixadas = (await call(r, 'message:pins', { channelId: channel })).messages.some(m => m.id === sent.id);
    await call(r, 'message:edit', { channelId: channel, messageId: sent.id, content: 'oi @everyone' });
    const edited = (await call(b, 'message:pins', { channelId: channel })).messages[0].content;
    checks.editarNaoMencionaTodos = edited.includes('everyone') && !edited.includes('@everyone');
    await call(b, 'message:send', { channelId: channel, content: '@everyone aviso' });
    const src = (await call(b, 'channel:open', { channelId: channel })).messages.find(m => m.content === '@everyone aviso');
    await call(r, 'message:forward', { fromChannelId: channel, messageId: src.id, toChannelId: channel });
    const fwd = (await call(b, 'channel:open', { channelId: channel })).messages.at(-1);
    checks.encaminharNaoMencionaTodos = !!fwd.forwardedFrom && !fwd.content.includes('@everyone');
    await call(b, 'member:timeout', { serverId: srv, targetId: rui.id, minutes: 5 });
    checks.castigoNaoEdita = !(await call(r, 'message:edit', { channelId: channel, messageId: sent.id, content: 'burlei' })).ok;
    await call(b, 'member:kick', { serverId: srv, targetId: rui.id });
    checks.expulsoNaoVoltaPeloId = !(await call(r, 'server:join', { code: srv })).ok;

    // ---------- quem pode começar uma conversa ----------
    const dmDe = (x, y) => 'dm:' + [x.id, y.id].sort((p, q) => p - q).join(':');
    const falar = (x, y, content = 'oi') => call(x.s, 'message:send', { channelId: dmDe(x, y), content });
    const barrou = (x) => x.ok === false && x.precisaAmizade === true;
    // Bia e Rui só têm em comum o servidor de suporte
    checks.estranhoNaoCaiNoPapo = barrou(await falar(rui, bia)) && barrou(await call(r, 'dm:open', { id: bia.id }));
    const doRui = (await call(r, 'server:create', { name: 'Do Rui' })).serverId;
    const canalDoRui = (await call(r, 'auth:resume', { token: rui.token })).servers.find(x => x.id === doRui).channels.find(c => c.type === 'text').id;
    const levar = await call(r, 'message:send', { channelId: canalDoRui, content: 'para levar' });
    checks.encaminharSegueARegra = levar.ok && barrou(await call(r, 'message:forward', { fromChannelId: canalDoRui, messageId: levar.id, toChannelId: dmDe(rui, bia) }));
    await call(b, 'profile:update', { friendRequests: 'mutual' });
    checks.suporteNaoContaNoPedido = !(await call(r, 'friends:request', { id: bia.id })).ok;
    await call(b, 'profile:update', { friendRequests: 'everyone', quemFala: 'qualquer coisa' });
    // um servidor de verdade em comum abre a porta, até a Bia escolher "só amigos"
    const nova = (await call(b, 'invite:create', { serverId: srv })).code;
    await call(r, 'server:join', { code: nova });
    const primeira = await falar(rui, bia, 'vi você no servidor');
    checks.servidorEmComumPassa = primeira.ok && (await call(r, 'dm:open', { id: bia.id })).ok;
    await call(b, 'profile:update', { quemFala: 'amigos' });
    checks.escolhaFicaGuardada = (await call(b, 'auth:resume', { token: bia.token })).me.settings.quemFala === 'amigos';
    checks.soAmigosBarra = barrou(await falar(rui, bia)) && barrou(await call(r, 'message:edit', { channelId: dmDe(rui, bia), messageId: primeira.id, content: 'mudei' }))
      && barrou(await call(r, 'thread:send', { channelId: dmDe(rui, bia), messageId: primeira.id, content: 'no tópico' }));
    checks.conversaAntigaContinuaLegivel = (await call(r, 'dm:open', { id: bia.id })).ok && (await call(r, 'channel:open', { channelId: dmDe(rui, bia) })).messages.some(m => m.id === primeira.id);
    checks.respostaAbreAPorta = (await falar(bia, rui, 'oi, Rui')).ok && (await falar(rui, bia, 'que bom')).ok;
    checks.ligacaoContinuaSoParaAmigos = !(await call(r, 'call:start', { id: bia.id })).ok;
    // ADM fala com qualquer pessoa, e quem recebeu pode responder
    checks.admSempreFala = (await falar(adm, bia, 'aviso da equipe')).ok && (await falar(bia, adm, 'entendi')).ok;
    // amigos conversam mesmo com "só amigos" e sem servidor em comum
    const leo = await account('Leo');
    await call(leo.s, 'profile:update', { quemFala: 'amigos' });
    checks.antesDaAmizade = barrou(await falar(bia, leo));
    await call(b, 'friends:request', { id: leo.id });
    await call(leo.s, 'friends:accept', { id: bia.id });
    checks.amigosConversam = (await falar(bia, leo)).ok && (await falar(leo, bia)).ok;

    // ---------- perfis: ao entrar chegam só as pessoas próximas ----------
    const entrar = (x, extra) => call(x.s, 'auth:resume', { token: x.token, ...extra });
    const todosPerfis = Object.keys((await entrar(leo)).profiles), perto = Object.keys((await entrar(leo, { perfis: 'aos-poucos' })).profiles);
    checks.appAntigoRecebeTodos = [adm, ana, bia, rui, leo].every(x => todosPerfis.includes(x.id));
    checks.appNovoRecebeSoOsProximos = perto.includes(bia.id) && perto.includes(leo.id) && perto.includes(adm.id) && !perto.includes(rui.id);
    const buscado = await call(leo.s, 'profiles:get', { ids: [rui.id, '99999', '__proto__', { a: 1 }, null] });
    checks.perfilBuscadoNaHora = buscado.ok && Object.keys(buscado.profiles).join() === rui.id && buscado.profiles[rui.id].displayName === 'Rui' && !('ips' in buscado.profiles[rui.id]);
    checks.perfisTortosNaoQuebram = (await call(leo.s, 'profiles:get', { ids: 'x' })).ok && (await call(leo.s, 'profiles:get')).ok;
    leo.s.close();

    // ---------- entrada ----------
    const bad = await connect('3.2.0');
    let locked = 0;
    for (const id of ['4', '#4', '04', ' 4', '004', '0004']) if (/Muitas tentativas/.test((await call(bad, 'auth:login', { id, password: 'errada12345' })).error)) locked++;
    checks.travaDeSenhaVale = locked >= 1;
    checks.appAntigoEntra = (await call(bad, 'auth:login', { id: rui.id, password: PASSWORD })).ok;
    bad.close();
    checks.versao2fa = /issuer=NiteGR&/.test((await call(b, 'security:totp-start')).uri);

    // ---------- pedido de versão antiga, com código fora do padrão ----------
    const late = await call(b, 'pix:create', { tier: 'plus' });
    for (const x of [a, b, r, ana.s]) x.close();
    await sleep(500);
    await stop(child);
    const c = new DatabaseSync(path.join(DIR, 'nitegr.db'));
    const list = JSON.parse(c.prepare("SELECT dados FROM config WHERE chave = 'pixOrders'").get().dados);
    const broken = list.find(o => o.id === neu.orderId);
    delete broken.txid;
    broken.payload = '00020101021226...velho';
    list.find(o => o.id === late.orderId).expiresAt = Date.now() - 3600000; // venceu há 1 h
    c.prepare("UPDATE config SET dados = ? WHERE chave = 'pixOrders'").run(JSON.stringify(list));
    c.close();
    child = await start();
    const again = await connect();
    await call(again, 'auth:resume', { token: bia.token });
    const orders = (await call(again, 'pix:list-mine')).orders;
    const fixed = orders.find(o => o.id === neu.orderId);
    checks.codigoAntigoRefeito = fixed.payload.startsWith('00020126450014br.gov.bcb.pix') && /^NITELITE[A-Z0-9]+$/.test(fixed.txid) && fixed.payload.includes('54045.50') && fixed.svg.includes('<svg');
    const expired = orders.find(o => o.id === late.orderId);
    checks.pagouNoLimiteAindaAvisa = expired.status === 'expired' && expired.canConfirm && (await call(again, 'pix:confirm', { orderId: late.orderId })).ok;
    again.close();

    const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    if (failed.length) throw new Error('falharam: ' + failed.join(', '));
    console.log(`  regras: OK (${Object.keys(checks).length} verificações)`);
  } finally {
    await stop(child);
    fs.rmSync(DIR, { recursive: true, force: true });
  }
})().then(() => process.exit(process.exitCode || 0), e => { console.error('  regras: FALHOU —', e.message); process.exit(1); });
