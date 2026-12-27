// Páginas públicas dos links de convite e de amizade: prévia para o WhatsApp, 404, e o que elas não podem contar.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { codigoDoConvite } = require('../server/convite');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-convite-'));
const PORT = Number(process.env.CONVITE_PORTA) || 38000 + Math.floor(Math.random() * 900);
const URL_APP = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

// http.get deixa escolher o Host, como o proxy do Render faz; o fetch não deixa
const pedir = (caminho, headers = {}) => new Promise((ok, erro) => {
  http.get({ host: '127.0.0.1', port: PORT, path: caminho, headers: { accept: 'text/html', ...headers } }, (r) => {
    const partes = [];
    r.on('data', c => partes.push(c)).on('end', () => { const corpo = Buffer.concat(partes); ok({ status: r.statusCode, tipo: r.headers['content-type'] || '', corpo, html: corpo.toString('utf8') }); });
  }).on('error', erro);
});
const og = (html, nome) => html.match(new RegExp(`<meta property="og:${nome}" content="([^"]*)"`))?.[1];
const call = (s, event, data = {}) => new Promise(r => s.emit(event, data, r));
const connect = () => new Promise((ok, erro) => {
  const s = io(URL_APP, { transports: ['websocket'], reconnection: false, auth: { device: 'teste-' + Math.random().toString(36).slice(2, 12) } });
  s.once('connect', () => ok(s)); s.once('connect_error', erro);
});
async function account(name) {
  const s = await connect();
  let reg;
  for (;;) {
    reg = await call(s, 'auth:register', { displayName: name, passwordMode: 'fixed', password: 'SenhaForte123' });
    if (reg.ok || !/Aguarde/.test(reg.error)) break;
    await sleep(2600);
  }
  if (!reg.ok) throw new Error(reg.error);
  await call(s, 'auth:resume', { token: reg.token });
  return { s, id: reg.id };
}

(async () => {
  const child = spawn(process.execPath, [process.env.NITEGR_TESTE_SERVIDOR || path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), NITEGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'anexos'), RENDER: '' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let saida = '';
  for (const c of [child.stdout, child.stderr]) c.on('data', d => { saida += d; });
  const socks = [];
  try {
    let pronto = false;
    for (let i = 0; i < 80 && !pronto; i++) { try { pronto = (await fetch(URL_APP + '/api/health')).ok; } catch {} if (!pronto) await sleep(150); }
    if (!pronto) throw new Error('servidor não subiu: ' + saida.slice(-800));

    const ana = await account('Ana Segredo'), rui = await account('Rui');
    socks.push(ana.s, rui.s);
    const NOME = `Turma <img src=x onerror=alert(1)> "da" $& Ana`;
    const srv = await call(ana.s, 'server:create', { name: NOME, channels: [{ type: 'text', name: 'geral' }] });
    const { code } = await call(ana.s, 'invite:create', { serverId: srv.serverId });

    // ---------- convite ----------
    const c = await pedir(`/convite/${code}`);
    checks.conviteAbre = c.status === 200 && c.tipo.includes('text/html') && c.html.includes(`href="/?convite=${code}"`) && c.html.includes(`<b>${code}</b>`);
    checks.conviteEscapa = !c.html.includes('<img src=x') && c.html.includes('Turma &lt;img') && c.html.includes('&quot;da&quot;');
    checks.conviteSemScript = !/<script/i.test(c.html);
    checks.conviteContaMembros = c.html.includes('1 membro<') && !c.html.includes('Ana Segredo');
    checks.convitePrevia = og(c.html, 'title').startsWith('Entre em Turma') && !!og(c.html, 'description') && og(c.html, 'url') === `${URL_APP}/convite/${code}`;
    const ingles = await pedir(`/convite/${code}`, { 'accept-language': 'en-US,en;q=0.9' });
    checks.conviteNoIdiomaDaPessoa = c.html.includes('lang="pt-BR"') && ingles.html.includes('lang="en"') && ingles.html.includes('Join the server') && ingles.html.includes('Turma &lt;img') && og(ingles.html, 'title') === og(c.html, 'title');
    const semVale = await pedir('/convite/naoexiste');
    checks.convite404 = semVale.status === 404 && semVale.html.includes('Este convite não vale mais');
    checks.conviteEstranho404 = (await pedir('/convite/%3Cscript%3E')).status === 404;

    // ---------- endereço por trás do proxy ----------
    const proxy = await pedir(`/convite/${code}`, { host: 'nite.exemplo.com', 'x-forwarded-proto': 'https' });
    checks.enderecoDoProxy = og(proxy.html, 'image') === 'https://nite.exemplo.com/previa.png' && og(proxy.html, 'url') === `https://nite.exemplo.com/convite/${code}`;
    const inicio = await pedir('/', { host: 'nite.exemplo.com', 'x-forwarded-proto': 'https' });
    checks.previaDoSite = inicio.status === 200 && og(inicio.html, 'image') === 'https://nite.exemplo.com/previa.png' && inicio.html.includes('id="form-login"');
    const img = await pedir('/previa.png', { accept: 'image/*' });
    checks.imagemDeVerdade = img.status === 200 && img.tipo === 'image/png' && img.corpo.subarray(1, 4).toString() === 'PNG' &&
      img.corpo.readUInt32BE(16) === 1200 && img.corpo.readUInt32BE(20) === 630 && img.corpo.length < 300e3; // o WhatsApp ignora imagens maiores

    // ---------- amigo: a página não diz de quem é o número nem se ele existe ----------
    const existe = await pedir(`/amigo/${ana.id}`), inexistente = await pedir('/amigo/987654');
    checks.amigoAbre = existe.status === 200 && existe.html.includes(`href="/?amigo=${ana.id}"`) && og(existe.html, 'title') === `Me adiciona no NiteGR: #${ana.id}`;
    checks.amigoNaoContaNada = !existe.html.includes('Segredo') && inexistente.status === 200 &&
      existe.html.replace(/#\d+|amigo[=/]\d+|<b>\d+<\/b>/g, '') === inexistente.html.replace(/#\d+|amigo[=/]\d+|<b>\d+<\/b>/g, '');
    checks.amigoInvalido404 = (await pedir('/amigo/abc')).status === 404 && (await pedir('/amigo/0')).status === 404;

    // ---------- 404 ----------
    const nada = await pedir('/nao/tem/isto');
    checks.pagina404 = nada.status === 404 && nada.html.includes('Não tem nada neste endereço');
    const js = await pedir('/js/nao-existe.js', { accept: '*/*' });
    checks.arquivo404Simples = js.status === 404 && !js.html.includes('cartao');
    checks.api404Simples = !(await pedir('/api/nao-existe')).html.includes('cartao');

    // ---------- o link inteiro serve de código, no formato novo e no antigo ----------
    checks.lerCodigo = [code, `https://x.com/convite/${code}`, `https://x.com/convite/${code}/?fbclid=abc=1`, `x.com/?convite=${code}`, `https://x.com/?a=1&convite=${code}#z`, ` ${code} `].every(t => codigoDoConvite(t) === code);
    const visitante = await connect();
    socks.push(visitante);
    const info = await call(visitante, 'invite:info', { code: `${URL_APP}/convite/${code}` });
    checks.infoSemEntrar = info.ok && info.name === NOME && !info.joined;
    const entrou = await call(rui.s, 'server:join', { code: `${URL_APP}/convite/${code}?fbclid=1` });
    checks.entraPeloLink = entrou.ok && entrou.serverId === srv.serverId && (await pedir(`/convite/${code}`)).html.includes('2 membros');
    await call(ana.s, 'invite:revoke', { serverId: srv.serverId, code });
    checks.revogadoNaoAbre = (await pedir(`/convite/${code}`)).status === 404;

    // ---------- limite: o único teste que gasta a cota, por isso é o último ----------
    let ultimo = 0;
    for (let i = 0; i < 61 && ultimo !== 429; i++) ultimo = (await pedir('/amigo/5')).status;
    checks.limite = ultimo === 429 && (await pedir('/')).status === 200;
  } finally {
    socks.forEach(s => s.close());
    if (child.exitCode === null) { const fim = new Promise(r => child.once('exit', r)); child.kill('SIGKILL'); await fim; }
    fs.rmSync(DIR, { recursive: true, force: true });
  }
  const ruins = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (ruins.length) { console.error('  convite: FALHOU —', ruins.join(', ')); process.exit(1); }
  console.log(`  convite: OK (${Object.keys(checks).length} verificações)`);
})().catch((e) => { console.error('  convite: FALHOU —', e); process.exit(1); });
