// Apagar minha conta, levar meus dados e a limpeza dos anexos que ninguém mais usa.
// O que mais importa aqui: nada de outra pessoa some, e nenhum arquivo em uso é apagado.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-conta-'));
const ANEXOS = path.join(DIR, 'anexos');
process.env.NITEGR_DADOS = DIR; process.env.NITEGR_ANEXOS = ANEXOS; // os módulos abertos aqui não podem olhar para os dados de verdade
const PORT = Number(process.env.NITEGR_TESTE_PORTA) || 37000 + Math.floor(Math.random() * 900);
const URL = `http://127.0.0.1:${PORT}`;
const SENHA = 'SenhaForte123';
const DIA = 86400000;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

let servidor = null;
async function ligar(extra = {}) {
  const child = servidor = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, RENDER: '1', RENDER_EXTERNAL_URL: '', PORT: String(PORT), NITEGR_DADOS: DIR, DISCORDGR_DADOS: DIR, NITEGR_ANEXOS: ANEXOS, NITEGR_LIMPEZA_ESPERA_S: '0.3', NITEGR_LIMPEZA_DIAS: '7', ...extra },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', c => { child.out += c; });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(URL + '/api/health')).ok) return child; } catch {}
    if (child.exitCode !== null) break;
    await sleep(150);
  }
  throw new Error('servidor não subiu: ' + child.out.slice(-800));
}
const desligar = () => new Promise(r => { if (!servidor || servidor.exitCode !== null || servidor.signalCode) return r(); servidor.once('exit', r); servidor.kill('SIGKILL'); });

let ultimoIp = 10;
const abertos = [];
function conectar() {
  return new Promise((resolve, reject) => {
    const ip = `203.0.113.${++ultimoIp}`;
    const s = io(URL, { transports: ['websocket'], reconnection: false, forceNew: true, auth: { device: 'teste-' + crypto.randomBytes(6).toString('hex') }, extraHeaders: { 'cf-connecting-ip': ip, 'x-forwarded-for': `${ip}, ${ip}` } });
    abertos.push(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const pedir = (s, evento, dados = {}) => new Promise(r => { const t = setTimeout(() => r({ ok: false, error: 'sem resposta' }), 8000); s.emit(evento, dados, x => { clearTimeout(t); r(x); }); });
async function certo(s, evento, dados) {
  for (;;) {
    const r = await pedir(s, evento, dados);
    if (r.ok) return r;
    if (!/^Calma/.test(r.error)) throw new Error(`${evento}: ${r.error}`);
    await sleep(1200);
  }
}
async function criarConta(displayName) {
  const s = await conectar(), r = await certo(s, 'auth:register', { displayName, passwordMode: 'fixed', password: SENHA });
  const eu = await certo(s, 'auth:resume', { token: r.token });
  return { s, id: r.id, token: r.token, eu };
}
async function entrar(id) {
  const s = await conectar(), r = await certo(s, 'auth:login', { id, password: SENHA });
  const eu = await certo(s, 'auth:resume', { token: r.token });
  return { s, id, token: r.token, eu, avisos: [...(r.notices || []), ...(eu.notices || [])] };
}
async function enviar(token, nome, texto = 'conteúdo de ' + nome) {
  const r = await fetch(`${URL}/api/upload?name=${encodeURIComponent(nome)}&type=text/plain`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body: texto });
  const j = await r.json();
  if (!j.id) throw new Error('envio: ' + JSON.stringify(j));
  return j;
}
const anexo = (u) => [{ id: u.id }];
const link = async (id) => (await fetch(`${URL}/uploads/${id}`)).status;
const noDisco = (id) => fs.existsSync(path.join(ANEXOS, id));
const autorizado = (token) => ({ headers: { Authorization: `Bearer ${token}` } });
async function ate(que, fn, prazo = 9000) {
  for (const fim = Date.now() + prazo; Date.now() < fim; await sleep(80)) if (await fn()) return true;
  console.log('  não aconteceu:', que);
  return false;
}
// lê ou muda o banco com o servidor parado
function banco(fn) { const c = new DatabaseSync(path.join(DIR, 'nitegr.db')); try { return fn(c); } finally { c.close(); } }
const ler = (c, tabela, chave) => JSON.parse(c.prepare(`SELECT dados FROM ${tabela} WHERE chave = ?`).get(chave)?.dados || 'null');
const gravar = (c, tabela, chave, v) => c.prepare(`UPDATE ${tabela} SET dados = ? WHERE chave = ?`).run(JSON.stringify(v), chave);
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(200)]).toString('base64');

// ---------- só a limpeza, com um banco montado aqui ----------
function limpezaSozinha() {
  const { criar } = require('../server/limpeza');
  const pasta = path.join(DIR, 'so-limpeza');
  fs.mkdirSync(path.join(pasta, 'quarentena'), { recursive: true });
  let t = 1000 * DIA, gravou = true;
  const db = { messages: { c: [] }, uploads: {}, sessions: {}, users: {}, servers: [], shopItems: [], reports: [], tickets: [], flags: [], meta: {}, listaNova: [], version: 5 };
  const novo = (dono = '9', idade = 30) => { const id = crypto.randomBytes(12).toString('hex'); db.uploads[id] = { ownerId: dono, size: 3, createdAt: t - idade * DIA }; fs.writeFileSync(path.join(pasta, id), 'oi!'); return id; };
  const msg = (m) => { db.messages.c.push({ id: 'm' + db.messages.c.length, authorId: '9', content: '', attachments: [], thread: [], reactions: {}, ...m }); };
  const uso = {};
  msg({ attachments: [{ id: uso.mensagem = novo() }] });
  msg({ authorId: '8', attachments: [{ id: uso.encaminhada = novo() }] });
  msg({ content: `veja https://x.y/uploads/${uso.linkDoDono = novo()}` });
  msg({ thread: [{ id: 't', authorId: '9', content: `/uploads/${uso.linkNoTopico = novo()}` }] });
  msg({ figura: { arquivo: uso.campoNovoNaMensagem = novo() } });
  db.users['9'] = { id: '9', avatar: `/uploads/${uso.avatar = novo()}`, banner: `/uploads/${uso.banner = novo()}`, about: '' };
  db.servers.push({ id: 's', icon: `/uploads/${uso.icone = novo()}` });
  db.shopItems.push({ id: 'i', image: `/uploads/${uso.itemDaLoja = novo('0')}`, sound: `/uploads/${uso.somDaLoja = novo('0')}` });
  db.reports.push({ id: 'r', prova: { anexos: [uso.denuncia = novo()] } });
  db.flags.push({ id: 'flag-1', arquivo: uso.moderacao = novo() });
  db.listaNova.push({ qualquer: { coisa: `x/${uso.listaQueNaoExisteAinda = novo()}?y` } });
  uso.recemEnviado = novo('9', 0);
  const largado = novo(), copiado = novo('7'), deNovo = novo();
  msg({ content: `/uploads/${copiado}` }); // quem copiou o link não é o dono do arquivo
  fs.writeFileSync(path.join(pasta, 'quarentena', 'flag-1'), 'prova');
  fs.writeFileSync(path.join(pasta, 'sem-registro'), 'desconhecido');

  const l = criar(db, { gravar: () => gravou, agora: () => t, dias: 7, soPedidos: false, pasta });
  const ha = (id) => !!db.uploads[id] && fs.existsSync(path.join(pasta, id));
  const intactos = () => Object.values(uso).every(id => ha(id) && !db.uploads[id].semUso);
  l.conferir();
  checks.limpezaMarcaSoOQueSobrou = intactos() && [largado, copiado, deNovo].every(id => ha(id) && db.uploads[id].semUso);
  t += 6 * DIA; db.uploads[uso.recemEnviado].createdAt = t; l.conferir();
  checks.limpezaEsperaAntesDeApagar = intactos() && ha(largado);
  msg({ attachments: [{ id: deNovo }] }); // voltou a ser usado antes do prazo
  db.users['9'].about = `/uploads/${largado}`; // o texto do link não ressuscita
  t += 2 * DIA; db.uploads[uso.recemEnviado].createdAt = t; gravou = false; l.conferir();
  checks.limpezaSemGravarNaoApaga = ha(largado) && ha(copiado);
  gravou = true; l.conferir();
  checks.limpezaApagaDepoisDoPrazo = !db.uploads[largado] && !fs.existsSync(path.join(pasta, largado)) && !db.uploads[copiado] && ha(deNovo) && !db.uploads[deNovo].semUso;
  checks.limpezaNuncaMexeNoQueEstaEmUso = intactos();
  checks.limpezaDeixaProvasEDesconhecidos = fs.existsSync(path.join(pasta, 'quarentena', 'flag-1')) && fs.existsSync(path.join(pasta, 'sem-registro'));
  // cada uso, um por um: tirado do lugar, o arquivo sai; os outros ficam
  const nunca = criar(db, { gravar: () => true, agora: () => t, dias: 0, pasta });
  db.shopItems = []; nunca.conferir(); t += 400 * DIA;
  for (const id of Object.values(uso)) db.uploads[id].createdAt = t; // idade não importa para quem está em uso
  nunca.conferir();
  checks.limpezaZeroNuncaApaga = ha(uso.itemDaLoja) && !!db.uploads[uso.itemDaLoja].semUso;
  l.conferir();
  checks.limpezaItemApagadoSai = !ha(uso.itemDaLoja) && !ha(uso.somDaLoja) && ha(uso.avatar) && ha(uso.mensagem) && ha(uso.icone);
  // sem ajuste nenhum, só sai do disco o que alguém apagou de propósito
  const esquecido = novo(), pedido = novo(), padrao = criar(db, { gravar: () => true, agora: () => t, dias: 7, soPedidos: true, pasta });
  padrao.soltar([{ id: pedido }]); padrao.conferir(); t += 8 * DIA; padrao.conferir();
  checks.limpezaPadraoSoOQueFoiPedido = !ha(pedido) && ha(esquecido) && !!db.uploads[esquecido].semUso;
  // mural, combinados e jogo de quem sai
  const { apagarDados } = require('../server/conta');
  const gente = (id) => ({ id, displayName: id, friends: [], incoming: [], outgoing: [], blocked: [], dms: [], createdAt: 1, apagarMensagens: true });
  const d2 = { users: { 4: gente('4'), 5: gente('5') }, messages: { c: [{ id: 'm', authorId: '5', content: 'x', reactions: {}, thread: [], combinado: { respostas: { 4: 'vou', 5: 'vou' } } }] }, servers: [], groups: [], sessions: {}, tickets: [{ uid: null }], platformBans: [],
    ideias: [{ id: 'a', uid: '4', votos: ['4', '5'] }, { id: 'b', uid: '4', votos: ['4'] }, { id: 'c', uid: '5', votos: ['4', '5'] }] };
  apagarDados(d2, '4');
  checks.contaSaiDoMuralEDosCombinados = JSON.stringify(d2.ideias) === '[{"id":"a","uid":null,"votos":["5"]},{"id":"c","uid":"5","votos":["5"]}]' && JSON.stringify(d2.messages.c[0].combinado.respostas) === '{"5":"vou"}' && d2.tickets.length === 1;
}

// ---------- pedido de cada pessoa atravessa a restauração de um backup ----------
function restauracaoSozinha() {
  const { levarPedidos } = require('../server/conta');
  const u = (id, mais) => ({ id, createdAt: Number(id) * 10, ...mais });
  const atual = { users: { 4: u('4', { apagada: true, apagarMensagens: true }), 5: u('5', { apagarEm: 777 }), 6: u('6'), 7: u('7', { apagada: true }) } };
  const novo = { users: { 4: u('4'), 5: u('5'), 6: u('6', { apagarEm: 5 }), 7: u('7', { createdAt: 1 }), 8: u('8') }, sessions: { a: { uid: '4' }, b: { uid: '5' }, c: { uid: '6' } } };
  levarPedidos(atual, novo);
  checks.backupNaoTrazQuemSaiu = novo.users[4].apagarEm === 1 && novo.users[4].apagarMensagens === true && novo.users[5].apagarEm === 777 && !novo.users[6].apagarEm && !novo.users[7].apagarEm && !novo.users[8].apagarEm && Object.keys(novo.sessions).join() === 'c';
}

// um await que nunca volta esvazia o processo e sairia como se tudo tivesse passado
let terminou = false;
process.on('exit', (c) => { if (!c && !terminou) { console.error('  conta: parou no meio'); process.exitCode = 1; } });

(async () => {
  try {
    limpezaSozinha();
    restauracaoSozinha();
    await ligar();
    const dona = await criarConta('Dona'); // #1
    const dois = await criarConta('Dois'), tres = await criarConta('Tres');
    const sai = await criarConta('Saindo Embora'), fica = await criarConta('Fica');
    const some = await criarConta('Apaga Tudo'), chefe = await criarConta('Chefe');
    for (const [a, b] of [[sai, fica], [some, fica], [sai, some]]) { await certo(a.s, 'friends:request', { id: b.id }); await certo(b.s, 'friends:accept', { id: a.id }); }
    const dmSai = `dm:${sai.id}:${fica.id}`, dmSome = `dm:${fica.id}:${some.id}`;

    // ---------- quem não pode ----------
    const apagar = (c, mais) => pedir(c.s, 'account:delete', { password: SENHA, ...mais });
    checks.equipeNuncaApagada = true;
    for (const c of [dona, dois, tres]) if ((await apagar(c)).ok) checks.equipeNuncaApagada = false;
    checks.senhaErradaRecusada = /Senha/.test((await apagar(sai, { password: 'errada12345' })).error) && !(await apagar(sai, { password: undefined })).ok;
    await certo(chefe.s, 'server:create', { name: 'Casa do Chefe' });
    checks.donoDeServidorRecusado = /Passe ou apague estes servidores antes: Casa do Chefe/.test((await apagar(chefe)).error);

    // ---------- conteúdo ----------
    const f = {};
    for (const [nome, quem] of [['daDmSai', sai], ['encaminhado', some], ['daDmSome', some], ['doOutro', fica], ['apagado', fica], ['duplo', fica], ['rascunho', fica]]) f[nome] = await enviar(quem.token, nome + '.txt');
    for (const c of [sai, some, fica]) await certo(c.s, 'profile:update', { avatar: PNG, banner: PNG });
    const perfil = async (id) => (await certo(dona.s, 'friends:lookup', { id })).profile;
    const idDe = (url) => url.split('/').pop();
    const fotos = {};
    for (const [n, c] of [['sai', sai], ['some', some], ['fica', fica]]) { const p = await perfil(c.id); fotos[n] = [idDe(p.avatar), idDe(p.banner)]; }

    const m1 = await certo(sai.s, 'message:send', { channelId: dmSai, content: 'texto do Saindo', attachments: anexo(f.daDmSai) });
    await certo(fica.s, 'message:send', { channelId: dmSai, content: 'texto do Fica', attachments: anexo(f.doOutro) });
    await certo(sai.s, 'user:note', { targetId: fica.id, note: 'anotação do Saindo' });
    await certo(fica.s, 'user:note', { targetId: sai.id, note: 'anotação do Fica' });
    const comTopico = await certo(some.s, 'message:send', { channelId: dmSome, content: 'texto do Apaga', attachments: anexo(f.daDmSome) });
    const repassada = await certo(some.s, 'message:send', { channelId: dmSome, content: 'para repassar', attachments: anexo(f.encaminhado) });
    await certo(fica.s, 'thread:send', { channelId: dmSome, messageId: comTopico.id, content: 'resposta do Fica' });
    await certo(fica.s, 'message:forward', { fromChannelId: dmSome, messageId: repassada.id, toChannelId: dmSai });
    const minha = await certo(fica.s, 'message:send', { channelId: dmSome, content: 'minha com resposta', replyToId: comTopico.id });
    await certo(some.s, 'thread:send', { channelId: dmSome, messageId: minha.id, content: 'resposta do Apaga' });
    await certo(some.s, 'message:react', { channelId: dmSome, messageId: minha.id, emoji: '👍' });
    const enquete = await certo(fica.s, 'message:send', { channelId: dmSome, content: '', poll: { question: 'Vamos?', options: ['Sim', 'Não'] } });
    await certo(some.s, 'poll:vote', { channelId: dmSome, messageId: enquete.id, optionId: 'o0' });
    const grupo = await certo(sai.s, 'group:create', { name: 'Turma', members: [fica.id, some.id] });
    await certo(sai.s, 'support:send', { kind: 'ajuda', title: 'Pedido do Saindo', text: 'Um texto particular aqui.' });

    // ---------- anexo apagado para de abrir; o que ainda é usado continua ----------
    const ap = await certo(fica.s, 'message:send', { channelId: dmSai, content: 'vou apagar', attachments: anexo(f.apagado) });
    const d1 = await certo(fica.s, 'message:send', { channelId: dmSai, content: 'um', attachments: anexo(f.duplo) });
    await certo(fica.s, 'message:send', { channelId: dmSai, content: 'dois', attachments: anexo(f.duplo) });
    checks.anexoAbreAntes = await link(f.apagado.id) === 200;
    await certo(fica.s, 'message:delete', { channelId: dmSai, messageId: ap.id });
    await certo(fica.s, 'message:delete', { channelId: dmSai, messageId: d1.id });
    const avatarVelho = fotos.fica[0];
    await certo(fica.s, 'profile:update', { avatar: PNG });
    checks.linkApagadoParaDeAbrir = await ate('link do anexo apagado parar', async () => await link(f.apagado.id) === 404) && await ate('avatar trocado parar', async () => await link(avatarVelho) === 404);
    checks.arquivoEsperaNoDisco = noDisco(f.apagado.id);
    checks.usadoEmOutraMensagemContinua = await link(f.duplo.id) === 200;
    checks.rascunhoContinua = await link(f.rascunho.id) === 200;
    fotos.fica = [(await perfil(fica.id)).avatar, (await perfil(fica.id)).banner].map(idDe);

    // ---------- opção de imagens de outros sites ----------
    let atualizado = null;
    fica.s.on('me:update', (eu) => { atualizado = eu; });
    checks.imagensDeForaLigadasDeInicio = fica.eu.me.settings.imagensDeFora !== false;
    await certo(fica.s, 'profile:update', { imagensDeFora: false });
    checks.imagensDeForaDesliga = await ate('ajuste chegar', () => atualizado?.settings.imagensDeFora === false) && atualizado.settings.friendRequests === fica.eu.me.settings.friendRequests;

    // ---------- levar meus dados ----------
    checks.dadosPedemLogin = (await fetch(`${URL}/api/minha-conta`)).status === 401 && (await fetch(`${URL}/api/minha-conta?t=${sai.token}`)).status === 401;
    const r1 = await fetch(`${URL}/api/minha-conta`, autorizado(sai.token)), cru = await r1.text(), dados = JSON.parse(cru);
    checks.dadosTemOQueEDaPessoa = r1.status === 200 && dados.perfil.nome === 'Saindo Embora' && dados.amigos.some(a => a.numero === fica.id && a.nome === 'Fica') && dados.mensagens.some(m => m.texto === 'texto do Saindo' && m.anexos[0].nome === 'daDmSai.txt') && dados.pedidosDeAjuda[0].titulo === 'Pedido do Saindo' && dados.anotacoes[0].texto === 'anotação do Saindo' && !!dados.ajustes;
    checks.dadosUmaVezPorHora = (await fetch(`${URL}/api/minha-conta`, autorizado(sai.token))).status === 429;
    const deFica = await (await fetch(`${URL}/api/minha-conta`, autorizado(fica.token))).text();
    checks.dadosNaoTemTextoDosOutros = !/texto do Fica|anotação do Fica/.test(cru) && !/texto do Saindo|texto do Apaga|resposta do Apaga|anotação do Saindo/.test(deFica) && /resposta do Fica/.test(deFica);

    // ---------- verificação em duas etapas ----------
    const inicio = await certo(some.s, 'security:totp-start', {});
    const b32 = (t) => { let bits = ''; for (const c of t.replace(/=+$/, '')) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2))); };
    const totp = (passo = 0) => { const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + passo)); const h = crypto.createHmac('sha1', b32(inicio.secret)).update(n).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
    const ligado = await certo(some.s, 'security:totp-enable', { password: SENHA, code: totp() });
    const deSome = await (await fetch(`${URL}/api/minha-conta`, autorizado(some.token))).text();
    checks.semCodigoRecusada = /Código/.test((await apagar(some, { apagarMensagens: true })).error);

    // ---------- pedir, voltar atrás, pedir de novo ----------
    const caiu = new Promise(r => sai.s.once('disconnect', () => r(true)));
    const antes = Date.now(), pedido = await apagar(sai);
    checks.pedidoMarcaSeteDias = pedido.ok && Math.abs(pedido.apagarEm - antes - 7 * DIA) < 10000;
    checks.sessaoAcaba = await Promise.race([caiu, sleep(4000)]) === true && !(await pedir(await conectar(), 'auth:resume', { token: sai.token })).ok && (await fetch(`${URL}/api/minha-conta`, autorizado(sai.token))).status === 401;
    checks.contaContinuaNoPrazo = (await perfil(sai.id)).displayName === 'Saindo Embora';
    const voltou = await entrar(sai.id);
    checks.voltarCancela = voltou.avisos.some(a => a.text === 'Sua conta ia ser apagada. Cancelamos porque você voltou.');
    checks.pedidoDeNovo = (await apagar(voltou)).ok;
    const pedSome = await apagar(some, { apagarMensagens: true, totp: ligado.codes?.[0] || totp(1) });
    checks.pedidoComCodigo = pedSome.ok;
    await certo(dona.s, 'admin:ban', { id: some.id, scope: { account: true }, minutes: null, reason: 'teste' });

    // ---------- reinício: o prazo continua; nada acontece antes dele ----------
    await sleep(300);
    await desligar();
    const segredos = banco((c) => {
      const u = [sai.id, some.id].map(id => ler(c, 'usuarios', id));
      checks.prazoSobreviveAoReinicio = u.every(x => x.apagarEm > Date.now() + 6 * DIA) && u[1].apagarMensagens === true && !u[0].apagarMensagens;
      return u.flatMap(x => [x.password.hash, ...(x.recoveryCodes || []).map(String), x.totp?.secret, x.totp?.pendingSecret]).concat(inicio.secret, some.token, sai.token).filter(x => x && x.length > 5 && x !== '[object Object]');
    });
    checks.dadosSemSegredo = segredos.length >= 5 && segredos.every(x => !cru.includes(x) && !deSome.includes(x)) && !/"(hash|secret|token|recoveryCodes|totp|password)"/i.test(cru + deSome);
    await ligar({ NITEGR_LIMPEZA_INICIO_S: '1' });
    let d2 = await entrar('1');
    await sleep(4000); // a conferência depois de ligar já passou
    checks.antesDoPrazoNadaMuda = (await certo(d2.s, 'friends:lookup', { id: sai.id })).profile.displayName === 'Saindo Embora' && noDisco(f.apagado.id) && await link(f.apagado.id) === 404;
    await desligar();

    // ---------- prazo vencido (contas) e semana vencida (anexo) ----------
    let outros;
    banco((c) => {
      for (const id of [sai.id, some.id]) { const u = ler(c, 'usuarios', id); u.apagarEm = Date.now() - 1000; gravar(c, 'usuarios', id, u); }
      const a = ler(c, 'anexos', f.apagado.id); a.semUso = Date.now() - 8 * DIA; gravar(c, 'anexos', f.apagado.id, a);
      const flag = { id: 'flag-prova', uid: fica.id, verdict: 'gore', kind: 'imagem', mime: 'image/png', action: 'block', scores: {}, createdAt: Date.now(), banId: null };
      c.prepare('INSERT INTO moderacao (chave, pos, dados) VALUES (?, ?, ?)').run(flag.id, 0, JSON.stringify(flag));
      fs.mkdirSync(path.join(ANEXOS, 'quarentena'), { recursive: true });
      fs.writeFileSync(path.join(ANEXOS, 'quarentena', flag.id), 'prova guardada');
      outros = c.prepare('SELECT dados FROM mensagens').all().map(x => JSON.parse(x.dados)).filter(m => m.authorId === fica.id);
    });
    await ligar({ NITEGR_LIMPEZA_INICIO_S: '1' });
    checks.contasApagadas = await ate('as duas contas serem apagadas', () => servidor.out.includes(`#${sai.id} apagada`) && servidor.out.includes(`#${some.id} apagada`));
    d2 = await entrar('1');
    const f2 = await entrar(fica.id);
    checks.naoEntraMais = !(await pedir(await conectar(), 'auth:login', { id: sai.id, password: SENHA })).ok && !(await pedir(await conectar(), 'auth:login', { id: some.id, password: SENHA })).ok;
    checks.naoEAchada = !(await pedir(f2.s, 'friends:lookup', { id: sai.id })).ok && !(await pedir(f2.s, 'friends:request', { id: sai.id })).ok;
    const cartao = f2.eu.profiles?.[sai.id];
    checks.cartaoVazio = cartao?.displayName === 'Conta apagada' && cartao.apagada === true && !cartao.avatar && !cartao.about;
    const lista = await certo(d2.s, 'admin:users', { query: '' });
    checks.foraDoPainel = !lista.users.some(u => [sai.id, some.id].includes(u.id));
    checks.conversaFicaComOOutro = f2.eu.me.dms.includes(sai.id);
    const aberta = await certo(f2.s, 'channel:open', { channelId: dmSai });
    checks.mensagemFicaSemNome = aberta.messages.some(m => m.id === m1.id && m.content === 'texto do Saindo' && m.authorId === sai.id);
    checks.naoDaParaEscrever = /foi apagada/.test((await pedir(f2.s, 'message:send', { channelId: dmSai, content: 'oi' })).error);
    const nova = await criarConta('Conta Nova');
    checks.numeroNaoVolta = Number(nova.id) > Number(chefe.id);

    // arquivos
    checks.arquivoVencidoSaiu = await ate('o anexo vencido sair do disco', () => !noDisco(f.apagado.id));
    checks.fotosDeQuemSaiuSairam = [...fotos.sai, ...fotos.some, f.daDmSome.id].every(id => !noDisco(id));
    const ficam = { mensagemMantida: f.daDmSai.id, doOutro: f.doOutro.id, encaminhado: f.encaminhado.id, duplo: f.duplo.id, avatar: fotos.fica[0], banner: fotos.fica[1] };
    checks.arquivosEmUsoFicam = true;
    for (const [n, id] of Object.entries(ficam)) if (!noDisco(id) || await link(id) !== 200) { checks.arquivosEmUsoFicam = false; console.log('  sumiu:', n); }

    // prova da moderação: pelo cabeçalho, e pelo endereço só para apps antigos
    const prova = `${URL}/api/admin/evidence/flag-prova`;
    checks.provaPeloCabecalho = await (await fetch(prova, autorizado(d2.token))).text() === 'prova guardada';
    checks.provaNoAppAntigo = (await fetch(`${prova}?t=${d2.token}`)).status === 200;
    checks.provaFechada = (await fetch(prova)).status === 403 && (await fetch(prova, autorizado(f2.token))).status === 403;
    checks.semErroNoServidor = !/\[socket:|\[conta\] [A-Z]\w*Error|erro não tratado/.test(servidor.out);

    // ---------- o que ficou gravado ----------
    await sleep(500);
    await desligar();
    banco((c) => {
      const todos = (t) => c.prepare(`SELECT chave, dados FROM ${t}`).all().map(x => ({ chave: x.chave, ...JSON.parse(x.dados) }));
      const contas = todos('usuarios'), idos = [sai.id, some.id];
      const rastro = contas.filter(u => !u.apagada).flatMap(u => ['friends', 'incoming', 'outgoing'].flatMap(k => u[k].filter(x => idos.includes(x))).concat(Object.keys(u.notes || {}).filter(x => idos.includes(x))));
      checks.semRastroNasListas = rastro.length === 0 && contas.filter(u => u.apagada).length === 2;
      const velho = contas.find(u => u.id === sai.id);
      checks.cartaoSemDados = !velho.password.hash && !velho.totp?.secret && !velho.friends.length && !(velho.ips || []).length && !(velho.devices || []).length && !JSON.stringify(velho).includes('Saindo');
      checks.semSessoes = !todos('sessoes').some(s => idos.includes(s.uid));
      checks.foraDosServidores = todos('servidores').every(s => idos.every(id => !s.members[id]));
      const g = todos('grupos').find(x => x.id === (grupo.group?.id || grupo.groupId || grupo.channelId || x.id));
      checks.grupoPassaDeDono = g.ownerId === fica.id && g.members.join() === fica.id;
      checks.banimentoFica = todos('banimentos').some(b => b.uid === some.id && b.active);
      checks.pedidosDeAjudaSaem = !todos('pedidos_suporte').some(t => idos.includes(t.uid));
      const msgs = c.prepare('SELECT dados FROM mensagens').all().map(x => JSON.parse(x.dados));
      const cru2 = JSON.stringify(msgs);
      checks.mensagensApagadasSePediu = !/texto do Apaga|resposta do Apaga/.test(cru2) && !msgs.some(m => m.id === repassada.id) && msgs.find(m => m.id === minha.id).replyTo.content === 'Mensagem apagada' && cru2.includes('texto do Saindo');
      const vazia = msgs.find(m => m.id === comTopico.id);
      checks.respostaDoOutroFica = vazia?.content === 'Mensagem apagada' && !vazia.attachments.length && vazia.thread.length === 1 && vazia.thread[0].content === 'resposta do Fica';
      const daEnquete = msgs.find(m => m.id === enquete.id), minhaAgora = msgs.find(m => m.id === minha.id);
      checks.votoEReacaoSaem = daEnquete.poll.options.every(o => !o.votes.length) && !Object.keys(minhaAgora.reactions).length;
      // tudo o que a outra pessoa escreveu continua igual, letra por letra
      const agora = new Map(msgs.map(m => [m.id, m]));
      checks.nadaDosOutrosSome = outros.length === 5 && outros.every(o => { const m = agora.get(o.id); return m && m.content === o.content && JSON.stringify(m.attachments) === JSON.stringify(o.attachments) && m.createdAt === o.createdAt; });
      checks.servidorDoOutroFica = todos('servidores').some(s => s.name === 'Casa do Chefe' && s.ownerId === chefe.id);
    });
  } catch (e) {
    checks.semExcecao = false;
    console.error(e, servidor?.out.slice(-1500));
  } finally {
    abertos.forEach(s => s.close());
    await desligar();
    fs.rmSync(DIR, { recursive: true, force: true });
  }
  const ruins = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (ruins.length) { console.error('  conta: FALHOU em', ruins.join(', ')); process.exit(1); }
  terminou = true;
  console.log(`  conta: OK (${Object.keys(checks).length} conferências)`);
})();
