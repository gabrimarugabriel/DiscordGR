// Segurança: o que um desconhecido (ou uma conta comum mal-intencionada) não pode conseguir.
// O servidor de teste sobe como no Render, para o endereço vir do cabeçalho do proxy.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-seg-'));
const PORT = Number(process.env.NITEGR_TESTE_PORTA) || 36000 + Math.floor(Math.random() * 900);
const URL = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'SenhaForte123';
const SERVIDOR = process.env.NITEGR_TESTE_SERVIDOR || path.join(ROOT, 'server.js');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

async function start(dir, extra = {}) {
  const child = spawn(process.execPath, [SERVIDOR], {
    env: { ...process.env, RENDER: '1', RENDER_EXTERNAL_URL: '', PORT: String(PORT), NITEGR_DADOS: dir, DISCORDGR_DADOS: dir, NITEGR_ANEXOS: path.join(dir, 'anexos'), ...extra },
    stdio: ['ignore', 'pipe', 'pipe']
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
const novoIp = () => `203.0.113.${++ultimoIp}`;
const abertos = [];
function connect({ ip = novoIp(), device = 'teste-' + Math.random().toString(36).slice(2, 12), xff, transports = ['websocket'] } = {}) {
  return new Promise((resolve, reject) => {
    // sem o cabeçalho da Cloudflare falso, o servidor antigo lia só o X-Forwarded-For
    const s = io(URL, { transports, reconnection: false, forceNew: true, auth: { device }, extraHeaders: { 'cf-connecting-ip': ip, 'x-forwarded-for': `${xff || ip}, ${ip}` } });
    abertos.push(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const call = (s, event, data = {}) => new Promise(r => { const t = setTimeout(() => r({ ok: false, error: 'sem resposta' }), 8000); s.emit(event, data, x => { clearTimeout(t); r(x); }); });
// repete quando o servidor pede calma: aqui interessa a regra, não o ritmo
async function insist(s, event, data) {
  for (;;) { const r = await call(s, event, data); if (r.ok || !/^Calma/.test(r.error)) return r; await sleep(1200); }
}
async function account(displayName, password = PASSWORD) {
  const s = await connect();
  const reg = await call(s, 'auth:register', { displayName, passwordMode: 'fixed', password });
  if (!reg.ok) throw new Error(`${displayName}: ${reg.error}`);
  const me = await call(s, 'auth:resume', { token: reg.token });
  return { s, id: reg.id, token: reg.token, me: me.me, servers: me.servers };
}
function upload(token, name, type, body, { chunked = false, hold = false } = {}) {
  return new Promise((resolve) => {
    const req = http.request(`${URL}/api/upload?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type, ...(chunked ? {} : { 'Content-Length': hold ? 1000 : body.length }) }
    }, (res) => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch {} resolve({ status: res.statusCode, ...j }); }); });
    req.on('error', () => resolve({ status: 0 }));
    if (hold) { req.write('x'); resolve(req); } else req.end(body);
  });
}

(async () => {
  let child = await start(DIR);
  try {
    const dona = await account('Dona');       // #1
    await account('Dois'); await account('Tres'); // #2 e #3: ADMs fixos
    const mau = await account('Mau');         // #4
    const vit = await account('Vitima');      // #5
    const { s: a } = dona, { s: m } = mau, { s: v } = vit;
    const dm = `dm:${mau.id}:${vit.id}`;

    // ---------- endereço de quem conecta ----------
    const ip = novoIp();
    const f1 = await connect({ ip, xff: '198.51.100.1' }), f2 = await connect({ ip, xff: '198.51.100.2' });
    await call(f1, 'auth:register', { displayName: 'Um', passwordMode: 'fixed', password: PASSWORD });
    const r2 = await call(f2, 'auth:register', { displayName: 'Outro', passwordMode: 'fixed', password: PASSWORD });
    checks.ipFalsoNaoEscapaDoLimite = !r2.ok && /Aguarde/.test(r2.error);

    // ---------- conexão anônima ----------
    const anon = await connect(), vazou = [];
    anon.onAny((e) => vazou.push(e));
    await call(v, 'profile:update', { customStatus: 'segredo' });
    await call(a, 'admin:notice', { id: 'all', text: 'aviso interno' });
    await sleep(200);
    checks.anonimoNaoRecebePerfisNemAvisos = vazou.length === 0;
    const caiu = new Promise(r => { anon.once('disconnect', () => r(true)); setTimeout(() => r(false), 3000); });
    anon.emit('auth:login', { id: 'x'.repeat(300000) });
    checks.anonimoNaoMandaPacoteGrande = await caiu;
    const poll = await connect({ transports: ['polling'] });
    const caiuPoll = new Promise(r => { poll.once('disconnect', () => r(true)); setTimeout(() => r(false), 3000); });
    poll.emit('auth:login', { id: 'x'.repeat(300000) });
    checks.anonimoNaoMandaPacoteGrandePorPolling = await caiuPoll;
    // quem entrou continua conseguindo mandar uma imagem de perfil do tamanho máximo
    const foto = 'data:image/png;base64,' + Buffer.alloc(2.4 * 1024 * 1024, 1).toString('base64');
    checks.contaMandaFotoGrande = (await call(v, 'profile:update', { avatar: foto })).ok;

    // ---------- pedidos tortos não viram erro do servidor nem ligação para o dono ----------
    const toques = [];
    a.on('app:ligacao', l => toques.push(l.detalhe));
    const torto = { toString: 1, valueOf: 1 };
    await connect({ device: torto }).catch(() => {});
    const respostas = [];
    for (const [e, d] of [['profile:update', { displayName: torto }], ['channel:open', { channelId: `dm:${mau.id}:constructor` }], ['message:send', { channelId: torto, content: torto }],
      ['friends:lookup', { id: torto }], ['channel:open', { channelId: '__proto__' }], ['gr:buy', { tier: '__proto__' }], ['user:note', { targetId: '__proto__', note: 'x' }]]) respostas.push(await call(m, e, d));
    await call(m, 'message:send', { channelId: `dm:${mau.id}:constructor`, content: 'oi' });
    await call(await connect(), 'auth:recover', { id: torto, code: torto });
    await sleep(200);
    checks.pedidoTortoNaoLigaParaODono = toques.length === 0 && !/erro não tratado|\[socket:/.test(child.out) && respostas.every(r => r.ok === false);
    checks.enderecoMalformado = (await fetch(URL + '/uploads/%E0%A4%A')).status === 400;

    // ---------- nomes que enganam ----------
    const nomes = [];
    for (const displayName of ['Equipe NiteGR', 'S\u200bistema', '\u202e\u200b\u2066']) nomes.push(await call(m, 'profile:update', { displayName }));
    checks.nomeDeEquipeOuInvisivelRecusado = nomes.every(r => !r.ok);
    const up = await upload(mau.token, 'foto\u202egpj.exe', 'application/x-msdownload', 'MZ');
    checks.arquivoSemInversao = up.status === 200 && up.name === 'fotogpj.exe';
    const servido = await fetch(`${URL}/uploads/${up.id}`);
    checks.arquivoPerigosoSoBaixa = servido.headers.get('content-type') === 'application/octet-stream' && /^attachment/.test(servido.headers.get('content-disposition')) && servido.headers.get('x-content-type-options') === 'nosniff';
    for (const [n, t] of [['x.html', 'text/html'], ['x.svg', 'image/svg+xml']]) {
      const u = await upload(mau.token, n, t, '<svg onload=alert(1)>'), r = await fetch(`${URL}/uploads/${u.id}`);
      checks['naoAbreNoNavegador_' + n] = r.headers.get('content-type') === 'application/octet-stream';
    }
    const json = await upload(mau.token, 'dados.json', 'application/json', '{"a":1}');
    checks.anexoJsonChega = json.status === 200 && json.size === 7;
    const presos = [];
    for (let i = 0; i < 12; i++) presos.push(await upload(mau.token, 'a.txt', 'text/plain', '', { hold: true }));
    await sleep(300);
    const demais = await upload(mau.token, 'b.txt', 'text/plain', 'oi');
    presos.forEach(r => r.destroy());
    await sleep(300);
    const depois = await upload(mau.token, 'b.txt', 'text/plain', 'oi', { chunked: true });
    checks.enviosJuntosTemLimite = demais.status === 429 && depois.status === 200;

    // ---------- permissões ----------
    const fonte = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
    const eventosAdm = [...fonte.matchAll(/adminOn\('([^']+)'/g)].map(x => x[1]);
    const abertosAdm = [];
    for (const e of eventosAdm) if ((await insist(m, e, { id: vit.id, save: true })).ok) abertosAdm.push(e);
    checks.painelFechadoParaConta = eventosAdm.length > 25 && abertosAdm.length === 0;
    if (abertosAdm.length) console.log('  abertos:', abertosAdm);
    checks.rotasDeAdmFechadas = (await fetch(`${URL}/api/admin/backup`, { headers: { Authorization: `Bearer ${mau.token}` } })).status === 403 && (await fetch(`${URL}/api/admin/evidence/x?t=${mau.token}`)).status === 403;

    const staff = dona.servers.find(s => s.id === 'srv-geral').channels.find(c => c.isPrivate);
    const seg = await call(a, 'message:send', { channelId: staff.id, content: 'conversa da equipe' });
    const particular = [];
    for (const ch of [staff.id, 'dm:1:5']) for (const [e, d] of [['channel:open', {}], ['channel:history', { before: seg.id }], ['message:search', { query: 'conversa' }], ['message:pins', {}], ['message:context', { id: seg.id }],
      ['message:react', { messageId: seg.id, emoji: '👍' }], ['thread:send', { messageId: seg.id, content: 'oi' }], ['message:send', { content: 'oi' }]]) particular.push((await insist(m, e, { channelId: ch, ...d })).ok);
    // o destino é um canal do próprio Mau: só a origem fechada pode barrar
    const { serverId: meuId } = await call(m, 'server:create', { name: 'Do Mau' });
    const meu = (await call(m, 'auth:resume', { token: mau.token })).servers.find(s => s.id === meuId).channels.find(c => c.type === 'text').id;
    const meuPode = (await call(m, 'message:send', { channelId: meu, content: 'aqui pode' })).ok;
    particular.push((await insist(m, 'message:forward', { fromChannelId: staff.id, messageId: seg.id, toChannelId: meu })).ok);
    checks.canalPrivadoEDmAlheiaFechados = seg.ok && meuPode && particular.every(x => !x);
    checks.canalPrivadoNaoAparece = !JSON.stringify(mau.servers).includes(staff.id);

    // ---------- suporte ----------
    const ped = await call(v, 'support:send', { kind: 'ajuda', title: 'Meu pedido', text: 'Um texto particular aqui.' });
    const vistos = [];
    m.on('support:changed', x => vistos.push(x));
    const invasao = await call(m, 'support:reply', { id: ped.ticket.id, text: 'oi' });
    const minha = await call(m, 'support:list');
    let falas = 0, ultimo;
    for (let i = 0; i < 11; i++) { ultimo = await insist(v, 'support:reply', { id: ped.ticket.id, text: 'mais ' + i }); if (ultimo.ok) falas++; }
    checks.pedidoSoDoDono = !invasao.ok && minha.tickets.length === 0 && vistos.length === 0;
    checks.pedidoNaoViraEnxurrada = falas === 10 && !ultimo.ok;

    // ---------- privacidade: "só quem está em um servidor em comum" ----------
    await call(v, 'profile:update', { friendRequests: 'mutual' });
    checks.pedidoDeAmizadeRespeitaEscolha = !(await call(m, 'friends:request', { id: vit.id })).ok;

    // ---------- servidor próprio: castigo, sala que virou privada, avisos em série ----------
    const { serverId } = await call(v, 'server:create', { name: 'Casa' });
    const { code } = await call(v, 'invite:create', { serverId });
    await call(m, 'server:join', { code });
    const casa = (await call(v, 'auth:resume', { token: vit.token })).servers.find(s => s.id === serverId);
    const texto = casa.channels.find(c => c.type === 'text').id, voz = casa.channels.find(c => c.type === 'voice').id;
    for (let i = 0; i < 3; i++) { await call(m, 'server:leave', { serverId }); await call(m, 'server:join', { code }); }
    const entrou = (await call(v, 'channel:open', { channelId: texto })).messages.filter(x => /entrou no servidor/.test(x.content));
    checks.entrarESairNaoEncheOCanal = entrou.length === 1;

    await call(m, 'channel:open', { channelId: texto });
    checks.entrouNaVoz = (await call(m, 'voice:join', { channelId: voz })).ok;
    const saiu = new Promise(r => { m.once('voice:left', () => r(true)); setTimeout(() => r(false), 2000); });
    await call(v, 'channel:update', { serverId, channelId: voz, isPrivate: true });
    checks.salaPrivadaTiraQuemNaoPode = await saiu;
    await call(v, 'channel:update', { serverId, channelId: texto, isPrivate: true });
    let digitando = 0;
    m.on('typing', () => digitando++);
    await call(v, 'typing', { channelId: texto, on: true });
    await sleep(150);
    checks.canalPrivadoNaoMostraDigitando = digitando === 0;
    await call(v, 'channel:update', { serverId, channelId: texto, isPrivate: false });

    const alvo = await call(v, 'message:send', { channelId: texto, content: 'mensagem' });
    const enq = await call(v, 'message:send', { channelId: texto, poll: { question: 'Sim?', options: ['a', 'b'] } });
    await call(v, 'member:timeout', { serverId, targetId: mau.id, minutes: 5 });
    checks.castigoValeParaReagirEVotar = !(await call(m, 'message:react', { channelId: texto, messageId: alvo.id, emoji: '👍' })).ok && !(await call(m, 'poll:vote', { channelId: texto, messageId: enq.id, optionId: 'o0' })).ok;
    await call(v, 'member:timeout', { serverId, targetId: mau.id, minutes: 0 });

    // sinal de chamada só entre quem está na mesma sala
    const sinais = [];
    v.on('webrtc:signal', x => sinais.push(x));
    m.emit('webrtc:signal', { to: v.id, description: { type: 'offer', sdp: 'x' } });
    await sleep(150);
    checks.sinalSoNaMesmaSala = sinais.length === 0;

    // ---------- tópico não vira uma mensagem gigante ----------
    let aceitas = 0;
    for (let i = 0; i < 31; i++) { const r = await insist(m, 'thread:send', { channelId: texto, messageId: alvo.id, content: 'y'.repeat(2000) }); if (r.ok) aceitas++; }
    checks.topicoTemTamanhoMaximo = aceitas === 30;
    // ---------- texto demais de uma conta só ----------
    await call(a, 'admin:set-gr', { id: mau.id, tier: 'ultra', days: 1 });
    let barrado = null, enviados = 0;
    for (let i = 0; i < 34 && !barrado; i++) { const r = await insist(m, 'message:send', { channelId: texto, content: 'z'.repeat(12000) }); if (r.ok) enviados++; else barrado = r.error; }
    checks.contaNaoEncheAMemoria = /mensagens demais/.test(barrado || '') && enviados >= 25;

    // ---------- bloqueio ----------
    const antes = await call(v, 'message:send', { channelId: dm, content: 'oi' });
    await call(v, 'user:block', { id: mau.id });
    checks.bloqueadoNaoFixaNemReage = antes.ok && !(await call(m, 'message:pin', { channelId: dm, messageId: antes.id })).ok && !(await call(m, 'message:react', { channelId: dm, messageId: antes.id, emoji: '👍' })).ok;

    // ---------- senhas ----------
    const { secret } = await call(v, 'security:totp-start');
    const hotp = (n) => {
      const { createHmac } = require('crypto'), B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      const bits = [...secret].map(c => B.indexOf(c).toString(2).padStart(5, '0')).join('');
      const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n));
      const h = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2)))).update(b).digest(), o = h[19] & 15;
      return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
    };
    checks.ligou2fa = (await call(v, 'security:totp-enable', { code: hotp(Math.floor(Date.now() / 30000)) })).ok;
    const errado = String((Number(hotp(Math.floor(Date.now() / 30000))) + 500000) % 1e6).padStart(6, '0');
    let trava2fa = null;
    for (let i = 0; i < 7; i++) trava2fa = await call(await connect(), 'auth:login', { id: vit.id, password: PASSWORD, totp: errado }); // um endereço por tentativa
    checks.codigo2faNaoPodeSerChutado = /Muitas tentativas/.test(trava2fa.error);
    let travaSenha = null;
    for (let i = 0; i < 6; i++) travaSenha = await insist(m, 'security:recovery-codes', { current: 'errada' + i });
    checks.senhaDentroDaContaTrava = /Muitas tentativas/.test(travaSenha.error);
    const ipSpray = novoIp();
    const spray = await Promise.all([1, 2, 3, 4].map(() => connect({ ip: ipSpray })));
    let travaSpray = null;
    for (let i = 0; i < 42; i++) travaSpray = await insist(spray[i % 4], 'auth:login', { id: String(1000 + i), password: PASSWORD });
    checks.mesmaSenhaEmVariasContasTrava = /Muitas tentativas/.test(travaSpray.error);

    // sair encerra as outras abas da mesma sessão
    const aba = await connect();
    await call(aba, 'auth:resume', { token: mau.token });
    const abaCaiu = new Promise(r => { aba.once('disconnect', () => r(true)); setTimeout(() => r(false), 2000); });
    await call(m, 'auth:logout');
    checks.sairEncerraAsOutrasAbas = await abaCaiu;

    // ---------- conversas em massa ----------
    const spam = await account('Vendedor');
    const gente = [];
    for (let i = 0; i < 12; i++) gente.push(await account('Gente' + i));
    const espalhar = async () => {
      let abertas = 0;
      for (let i = 1; i < Number(spam.id) + 13; i++) if (String(i) !== spam.id && (await insist(spam.s, 'message:send', { channelId: 'dm:' + [i, Number(spam.id)].sort((x, y) => x - y).join(':'), content: 'compre' })).ok) abertas++;
      return abertas;
    };
    checks.estranhoNaoAlcancaNinguem = await espalhar() === 0;
    // num servidor com as 12 pessoas a mensagem passa, mas só para 10 conversas novas por hora
    const feira = (await call(spam.s, 'server:create', { name: 'Feira' })).serverId;
    const entrada = (await call(spam.s, 'invite:create', { serverId: feira })).code;
    for (const g of gente) await call(g.s, 'server:join', { code: entrada });
    checks.conversaNovaTemLimite = await espalhar() === 10;
    for (let i = 0; i < 9; i++) gente.push(await account('Mais' + i));
    let pedidos = 0, resposta;
    for (const g of gente) { resposta = await insist(spam.s, 'friends:request', { id: g.id }); if (resposta.ok) pedidos++; }
    checks.pedidosDeAmizadeTemLimite = gente.length === 21 && pedidos === 20 && !resposta.ok;

    checks.cabecalhos = await fetch(URL + '/').then(r => /script-src 'self'(;|$)/.test(r.headers.get('content-security-policy')) && r.headers.get('x-frame-options') === 'DENY' && !!r.headers.get('strict-transport-security'));
    checks.origemEstranhaSemCors = !(await fetch(URL + '/api/health', { headers: { Origin: 'https://malvado.example' } })).headers.get('access-control-allow-origin');
    checks.servidorDePe = child.exitCode === null && (await fetch(URL + '/api/health')).ok;

    // ---------- chave do dono: banco vazio não entrega o ADM ao primeiro que chegar ----------
    abertos.forEach(s => s.disconnect());
    await stop(child);
    const DIR2 = path.join(DIR, 'novo');
    fs.mkdirSync(DIR2);
    child = await start(DIR2, { NITEGR_CHAVE_DONO: 'ChaveDoDono2026' });
    const estranho = await account('Estranho'), dono = await account('Dono', 'ChaveDoDono2026'), outro = await account('Outro');
    checks.chaveDoDonoGuardaOsIds = estranho.id === '4' && !estranho.me.isPlatformAdmin && dono.id === '1' && dono.me.isPlatformAdmin && outro.id === '5';
  } catch (e) {
    checks.semErro = false;
    console.error(e, child.out.slice(-1500));
  } finally {
    abertos.forEach(s => s.disconnect());
    await stop(child);
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
  }

  // ---------- funções puras ----------
  if (fs.existsSync(path.join(ROOT, 'server', 'protecao.js'))) {
    const p = require('../server/protecao');
    checks.redeIpv6 = p.redeIp('2804:14c:1:2:aaaa::1') === p.redeIp('2804:14c:1:2::9') && p.redeIp('2804:14c:1:3::9') !== p.redeIp('2804:14c:1:2::9') && p.redeIp('::ffff:1.2.3.4') === '1.2.3.4' && p.redeIp('::1') === '0:0:0:0::/64';
    checks.ipSemProxyIgnoraCabecalho = p.clientIp({ 'x-forwarded-for': '1.1.1.1', 'cf-connecting-ip': '2.2.2.2' }, '::ffff:9.9.9.9') === '9.9.9.9';
    const conn = (n) => ({ writeBuffer: [{ data: 'x'.repeat(n) }], transport: { socket: { terminate() {} } }, close() { this.fechada = true; } });
    const lento = conn(11e6), normal = conn(1e6);
    checks.quemNaoLeERetirado = p.aliviar([normal, lento]) === 1 && lento.fechada && !normal.fechada;
    const muitos = Array.from({ length: 12 }, () => conn(9e6));
    p.aliviar(muitos);
    checks.somaDasFilasTemTeto = muitos.filter(c => !c.fechada).length <= 8;
  }
  // texto de outras pessoas nunca vira HTML
  const ctx = vm.createContext({ document: { body: { insertAdjacentHTML() {} } } });
  for (const a of ['figurinhas.js', 'markdown.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', 'js', a), 'utf8'), ctx);
  const ruins = ['<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '[<b>](https://a.b/"onmouseover="alert(1))', '`<script>`', '```"><svg onload=1>\n<script>```', 'https://a.b/"><img/onerror=1>', '**[a](https://x.y/*"*onclick=1)**', '\u00000\u0000<i>', '<@1>', '<#ch-geral>'];
  const nomeRuim = '"><img src=x onerror=alert(1)>';
  checks.markdownNaoInjeta = ruins.every(t => {
    const html = ctx.renderMarkdown(t, { profiles: { 1: { displayName: nomeRuim } }, channels: [{ id: 'ch-geral', name: nomeRuim }], myId: '2' });
    const tags = html.match(/<[^>]*>/g) || [];
    return tags.every(x => /^<\/?(a|b|br|code|pre|div|span|button|strong|em|u|del)\b/.test(x) && !/\son\w+\s*=/i.test(x.replace(/"[^"]*"/g, '""')) && !/javascript:/i.test(x));
  });

  const falhas = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  for (const k of falhas) console.error('  FALHOU', k);
  if (falhas.length) process.exit(1);
  console.log(`  seguranca: OK (${Object.keys(checks).length} verificações)`);
  process.exit(0);
})();
