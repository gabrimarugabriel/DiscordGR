// O que chegou com o app fechado, até onde cada pessoa leu e o que ela silenciou:
// tudo fica na conta, vale em todos os aparelhos e sobrevive a reiniciar o servidor.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-naolidas-'));
const PORT = Number(process.env.NITEGR_TESTE_PORTA) || 35000 + Math.floor(Math.random() * 900);
const URL = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'SenhaForte123';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

async function start() {
  const child = spawn(process.execPath, [process.env.NITEGR_TESTE_SERVIDOR || path.join(ROOT, 'server.js')], {
    // como no Render, para cada conta nova vir de um endereço e não esperar a vez
    env: { ...process.env, RENDER: '1', RENDER_EXTERNAL_URL: '', ADMIN_IDS: '1', PORT: String(PORT), NITEGR_DADOS: DIR, DISCORDGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'anexos') }, stdio: ['ignore', 'pipe', 'pipe']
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
let ultimoIp = 10;
function connect() {
  return new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false, forceNew: true, auth: { device: 'teste-' + Math.random().toString(36).slice(2, 12) }, extraHeaders: { 'cf-connecting-ip': `203.0.113.${++ultimoIp}` } });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const call = (s, event, data = {}) => new Promise(r => s.emit(event, data, r));
async function entrar(token) {
  const s = await connect(), r = await call(s, 'auth:resume', { token });
  if (!r.ok) throw new Error(r.error);
  return { ...r, s, id: r.me.id, token };
}
async function account(displayName) {
  const s = await connect();
  const reg = await call(s, 'auth:register', { displayName, passwordMode: 'fixed', password: PASSWORD });
  s.close();
  if (!reg.ok) throw new Error(reg.error);
  return entrar(reg.token);
}

(async () => {
  let child = await start();
  try {
    await account('Dona'); // #1, ADM
    const ana = await account('Ana'), chato = await account('Chato');
    let beto = await account('Beto');
    const dmDe = (x, y) => 'dm:' + [x.id, y.id].sort((p, q) => p - q).join(':');
    for (const x of [ana, chato]) { await call(x.s, 'friends:request', { id: beto.id }); await call(beto.s, 'friends:accept', { id: x.id }); }
    await call(ana.s, 'friends:request', { id: chato.id }); await call(chato.s, 'friends:accept', { id: ana.id });
    const { serverId } = await call(ana.s, 'server:create', { name: 'Casa' });
    const { code } = await call(ana.s, 'invite:create', { serverId });
    for (const x of [beto, chato]) await call(x.s, 'server:join', { code });
    const canal = (await call(ana.s, 'channel:create', { serverId, name: 'papo' })).channelId;
    const segredo = (await call(ana.s, 'channel:create', { serverId, name: 'segredo', isPrivate: true, allowedRoles: [] })).channelId;
    const { groupId } = await call(ana.s, 'group:create', { name: 'Turma', members: [beto.id, chato.id] });
    await call(beto.s, 'user:block', { id: chato.id });
    const dm = dmDe(ana, beto), eu = `<@${beto.id}>`;

    // ---------- o que chega com o app fechado ----------
    const novasDe = (r, id) => r.naoLidas.find(x => x.channelId === id);
    beto.s.close();
    await sleep(200);
    for (const t of ['oi', 'tudo bem?', 'me liga']) await call(ana.s, 'message:send', { channelId: dm, content: t });
    await call(ana.s, 'message:send', { channelId: canal, content: `${eu} vem jogar` });
    await call(ana.s, 'message:send', { channelId: canal, content: '@everyone hoje às oito' });
    await call(ana.s, 'message:send', { channelId: segredo, content: `${eu} não pode ver` });
    await call(chato.s, 'message:send', { channelId: canal, content: `${eu} do bloqueado` });
    beto = await entrar(beto.token);
    checks.contaOQueChegou = novasDe(beto, dm)?.count === 3 && novasDe(beto, dm).mention === 3 && novasDe(beto, canal)?.count === 2 && novasDe(beto, canal).mention === 2;
    checks.separaMencaoDireta = novasDe(beto, dm).direta === 0 && novasDe(beto, canal).direta === 1;
    checks.canalPrivadoNaoAparece = !novasDe(beto, segredo) && !JSON.stringify(beto.naoLidas).includes(segredo);

    // ler num aparelho limpa o outro
    const outro = await entrar(beto.token);
    const avisado = new Promise(r => { outro.s.once('channel:read', x => r(x.channelIds)); setTimeout(() => r([]), 2000); });
    await call(beto.s, 'channel:open', { channelId: canal });
    checks.lerLimpaOOutroAparelho = (await avisado).join() === canal;
    outro.s.close();

    // ---------- silenciar ----------
    const meDe = async () => (await entrar(beto.token).then(r => { r.s.close(); return r; })).me.silenciados;
    const pub = (s) => new Promise(r => { s.once('me:update', r); setTimeout(() => r({}), 2000); });
    const espera = pub(beto.s);
    checks.silenciaTudo = (await Promise.all([[serverId, 60], [canal, 480], [dm, 0], [groupId, 0]].map(([alvo, minutos]) => call(beto.s, 'mute:set', { alvo, minutos })))).every(x => x.ok) && !!(await espera).silenciados;
    let s = await meDe();
    const perto = (v, min) => Math.abs(v - Date.now() - min * 60000) < 20000;
    checks.prazosCertos = perto(s[serverId], 60) && perto(s[canal], 480) && s[dm] === 0 && s[groupId] === 0;
    const ruins = [];
    for (const d of [{ alvo: segredo, minutos: 60 }, { alvo: dmDe(ana, chato), minutos: 60 }, { alvo: 'srv-nada', minutos: 60 }, { alvo: '__proto__', minutos: 0 }, { alvo: { a: 1 }, minutos: 0 },
      { alvo: canal, minutos: 5 }, { alvo: canal, minutos: '60' }, { alvo: canal }]) ruins.push((await call(beto.s, 'mute:set', d)).ok);
    checks.recusaOQueNaoVale = ruins.every(x => x === false);
    checks.silencioEParticular = !JSON.stringify((await entrar(ana.token).then(r => { r.s.close(); return r; })).profiles).includes('silenciados');
    await call(beto.s, 'mute:set', { alvo: canal, minutos: null });
    s = await meDe();
    checks.voltaAAvisar = !(canal in s) && serverId in s;
    // silenciado continua contando no servidor: é o app que decide o que mostrar
    await call(ana.s, 'message:send', { channelId: groupId, content: `${eu} e a pizza?` });
    await call(ana.s, 'message:send', { channelId: groupId, content: 'alguém?' });

    // ---------- reiniciar não esquece ----------
    await sleep(800);
    for (const x of [ana, beto, chato]) x.s.close();
    await stop(child);
    const banco = new DatabaseSync(path.join(DIR, 'nitegr.db'));
    const linha = banco.prepare('SELECT dados FROM usuarios WHERE id = ?').get(beto.id);
    const u = JSON.parse(linha.dados);
    u.silenciados[serverId] = Date.now() - 1000; // este já venceu
    banco.prepare('UPDATE usuarios SET dados = ? WHERE id = ?').run(JSON.stringify(u), beto.id);
    // a Ana vira uma conta de antes destas novidades
    const velha = JSON.parse(banco.prepare('SELECT dados FROM usuarios WHERE id = ?').get(ana.id).dados);
    delete velha.lidos; delete velha.silenciados; delete velha.settings.quemFala;
    banco.prepare('UPDATE usuarios SET dados = ? WHERE id = ?').run(JSON.stringify(velha), ana.id);
    banco.close();
    child = await start();
    beto = await entrar(beto.token);
    checks.leituraSobrevive = novasDe(beto, dm)?.count === 3 && !novasDe(beto, canal) && novasDe(beto, groupId)?.count >= 2 && novasDe(beto, groupId).direta === 1;
    checks.silencioSobreviveEVence = beto.me.silenciados[dm] === 0 && beto.me.silenciados[groupId] === 0 && !(serverId in beto.me.silenciados);
    const antiga = await entrar(ana.token);
    checks.contaAntigaAbreSemNovas = antiga.naoLidas.length === 0 && Object.keys(antiga.me.silenciados).length === 0 && (await call(antiga.s, 'mute:set', { alvo: canal, minutos: 0 })).ok;
    beto.s.close(); antiga.s.close();

    const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    if (failed.length) throw new Error('falharam: ' + failed.join(', '));
    console.log(`  não lidas: OK (${Object.keys(checks).length} verificações)`);
  } finally {
    await stop(child);
    fs.rmSync(DIR, { recursive: true, force: true });
  }
})().then(() => process.exit(process.exitCode || 0), e => { console.error('  não lidas: FALHOU —', e.message); process.exit(1); });
