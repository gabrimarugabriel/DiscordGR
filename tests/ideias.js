// Mural de ideias: voto único, limites, quem pode mudar a situação, aviso do que ficou pronto,
// pedido particular que vira ideia, volta do disco e os textos do servidor de suporte.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-ideias-'));
process.env.NITEGR_DADOS = process.env.DISCORDGR_DADOS = path.join(DIR, 'modulo');
process.env.NITEGR_ANEXOS = path.join(DIR, 'modulo', 'anexos');
const store = require('../server/store');
const criarMural = require('../server/ideias');
const DADOS = path.join(DIR, 'servidor');
const PORT = 38000 + Math.floor(Math.random() * 900);
const URL = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'SenhaForte123';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const checks = {};

// ---------- regras do mural, sem rede e com relógio de mentira ----------
function semRede() {
  let hora = 1e6, n = 0;
  const db = { ideias: [], tickets: [], users: Object.fromEntries(['1', '4', '5', '6', '7'].map(id => [id, { id, displayName: 'Conta ' + id, createdAt: 1 }])) };
  const avisos = [], publicados = [], esperas = {}, ev = {}, mudancas = [];
  const m = criarMural({
    db: () => db, now: () => ++hora, str: (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').slice(0, max), nome: (v, max) => String(v ?? '').trim().slice(0, max),
    id: () => 'ide-' + (++n), espera: (k, ms) => { if (hora - (esperas[k] ?? -Infinity) < ms) return false; esperas[k] = hora; return true; }, salvar() {}, registrar() {},
    adm: (u) => u === '1', impedido: () => null, avisar: (u, t) => avisos.push([u, t]), publicar: (t) => publicados.push(t), pedidoMudou: (t) => mudancas.push(t), novidade() {}
  });
  const on = (nome, fn) => { ev[nome] = (uid, data = {}) => fn(data, db.users[uid]); };
  m.registrar(on, on);

  const primeira = ev['ideias:criar']('4', { titulo: 'Botões maiores na chamada' }).ideia;
  checks.dezMinutos = /10 minutos/.test(ev['ideias:criar']('4', { titulo: 'Outra logo em seguida' }).error);
  for (let i = 0; i < 4; i++) { hora += 600001; ev['ideias:criar']('4', { titulo: `Assunto número ${i}` }); }
  hora += 600001;
  checks.cincoAbertas = /5 ideias abertas/.test(ev['ideias:criar']('4', { titulo: 'A sexta ideia' }).error) && db.ideias.length === 5;
  checks.equipeSemLimite = ev['ideias:criar']('1', { titulo: 'Da equipe um' }).ok && ev['ideias:criar']('1', { titulo: 'Da equipe dois' }).ok;
  checks.parecidas = ev['ideias:parecidas']('5', { titulo: 'Quero um botao maior' }).ideias[0]?.id === primeira.id && ev['ideias:parecidas']('5', { titulo: 'Tema de natal' }).ideias.length === 0;

  // apagar: até 2 votos o autor pode, com 3 só a equipe
  ev['ideias:votar']('5', { id: primeira.id });
  const comDois = ev['ideias:list']('4').ideias.find(i => i.id === primeira.id).podeApagar;
  ev['ideias:votar']('6', { id: primeira.id });
  checks.autorNaoApagaComVotos = comDois && !ev['ideias:apagar']('4', { id: primeira.id }).ok && !ev['ideias:apagar']('5', { id: primeira.id }).ok;

  // título que tenta marcar todo mundo ou pôr link na mensagem do Sistema
  const ruim = db.ideias.find(i => i.titulo === 'Assunto número 0');
  ruim.titulo = '@everyone **oi** [x](https://mal.exemplo) <@5>';
  ev['admin:ideia-situacao']('1', { id: ruim.id, situacao: 'pronta' });
  checks.tituloSemMarcacao = !/@everyone|https:\/\/|<@|\[|\*\*oi/.test(publicados[0]) && publicados[0].includes('Conta 4');

  // pronta avisa quem votou, uma vez só, e encerra a votação
  avisos.length = 0;
  ev['admin:ideia-situacao']('1', { id: primeira.id, situacao: 'pronta', resposta: 'Já está no app.' });
  ev['admin:ideia-situacao']('1', { id: primeira.id, situacao: 'fazendo' });
  const doMeio = avisos.length;
  ev['admin:ideia-situacao']('1', { id: primeira.id, situacao: 'pronta' });
  checks.avisaUmaVez = avisos.slice(0, 3).map(a => a[0]).sort().join() === '4,5,6' && publicados.length === 2 && avisos.length === doMeio;
  checks.votacaoEncerrada = /encerrada/.test(ev['ideias:votar']('7', { id: primeira.id }).error);

  // pedido de quem não tem conta (uid nulo), pedido comum e pedido que não é ideia
  const ped = (id, uid, kind = 'ideia') => ({ id, uid, kind, title: 'Título do pedido', text: 'Texto particular', status: 'novo', replies: [] });
  db.tickets.push(ped('p1', null), ped('p2', '5'), ped('p3', '5', 'ajuda'));
  const visitante = ev['admin:ideia-de-pedido']('1', { ticketId: 'p1', titulo: 'Entrar sem senha', texto: 'Texto conferido' });
  const comum = ev['admin:ideia-de-pedido']('1', { ticketId: 'p2', titulo: 'Tema para o Natal', texto: '' });
  checks.pedidoSemConta = visitante.ok && visitante.ideia.votos === 0 && visitante.ideia.autor === null && db.tickets[0].replies.length === 1;
  checks.pedidoSemNome = comum.ok && comum.ideia.votos === 1 && comum.ideia.autor === null && !JSON.stringify(ev['ideias:list']('6')).includes('"5"');
  checks.pedidoUmaVez = !ev['admin:ideia-de-pedido']('1', { ticketId: 'p2', titulo: 'Tema para o Natal' }).ok && !ev['admin:ideia-de-pedido']('1', { ticketId: 'p3', titulo: 'Não é ideia' }).ok && mudancas.length === 2;

  // conta apagada: a ideia continua, sem autor
  delete db.users['4'];
  checks.contaApagada = ev['ideias:list']('5', { situacao: 'pronta' }).ideias.every(i => i.autor === null);

  // o mural tem teto: saem as encerradas, e cheio de abertas ele recusa
  while (db.ideias.length < 2000) db.ideias.push({ id: 'x' + db.ideias.length, uid: null, titulo: 'Enchendo', texto: '', votos: [], situacao: 'aberta', createdAt: 1 });
  const encerradas = db.ideias.filter(i => i.situacao === 'pronta').length;
  const cabe = Array.from({ length: encerradas + 1 }, (_, i) => ev['ideias:criar']('1', { titulo: 'Mais uma ' + i }).ok);
  checks.teto = db.ideias.length === 2000 && cabe.slice(0, -1).every(Boolean) && cabe.at(-1) === false;
  const pagina = ev['ideias:list']('5', { pular: 100 });
  checks.paginas = pagina.total === 2000 && pagina.ideias.length === 100;
}

// ---------- textos do servidor de suporte ----------
function suporteRevisado() {
  const novo = store.normalize(store.freshDB());
  const topico = (db, id) => db.servers[0].channels.find(c => c.id === id)?.topic;
  checks.suporteNovo = novo.meta.suporte === 2 && /Mural de ideias/.test(topico(novo, 'ch-ideias')) && novo.ideias.length === 0;
  // servidor montado pela versão anterior, sem ninguém ter mexido
  const antigo = (mexer) => {
    const db = store.normalize(store.freshDB());
    db.meta.suporte = 1;
    delete db.ideias;
    const c = (id) => db.servers[0].channels.find(x => x.id === id);
    c('ch-bem-vindo').topic = 'Para que serve este servidor'; c('ch-anuncios').topic = 'O que mudou no NiteGR'; c('ch-staff').topic = '';
    c('ch-ideias').topic = 'Uma ideia por mensagem. Reaja com 👍 nas que você também quer.'; c('ch-voz-2').name = 'Sala 2';
    mexer?.(db.servers[0], c);
    const antes = JSON.stringify(db.servers[0].channels);
    store.normalize(db);
    return { db, mudou: JSON.stringify(db.servers[0].channels) !== antes };
  };
  const intacto = antigo();
  checks.suporteAtualizado = intacto.mudou && JSON.stringify(intacto.db.servers[0].channels) === JSON.stringify(novo.servers[0].channels) && Array.isArray(intacto.db.ideias);
  checks.suportePersonalizado = [
    (s, c) => { c('ch-ajuda').name = 'socorro'; }, (s, c) => { c('ch-reclamacoes').topic = 'Meu texto'; }, (s) => { s.channels.reverse(); },
    (s) => { s.channels.pop(); }, (s) => { s.channels.push({ id: 'ch-meu', name: 'meu', type: 'text' }); }, (s, c) => { c('ch-ideias').slowmode = 0; }, (s, c) => { c('ch-staff').allowedRoles = ['role-admin']; }
  ].every(f => { const r = antigo(f); return !r.mudou && r.db.meta.suporte === 2; });
}

async function start() {
  const child = spawn(process.execPath, [process.env.NITEGR_TESTE_SERVIDOR || path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), NITEGR_DADOS: DADOS, DISCORDGR_DADOS: DADOS, NITEGR_ANEXOS: path.join(DADOS, 'anexos') }, stdio: ['ignore', 'pipe', 'pipe']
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
const stop = (child) => new Promise(r => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGKILL'); });
const call = (s, event, data = {}) => new Promise(r => s.emit(event, data, r));
function connect() {
  return new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false, auth: { device: 'teste-' + Math.random().toString(36).slice(2, 12) } });
    s.recebido = '';
    s.onAny((nome, dados) => { if (nome.startsWith('ideias:')) s.recebido += JSON.stringify([nome, dados]); });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
async function account(name) {
  const s = await connect();
  let reg;
  do { reg = await call(s, 'auth:register', { displayName: name, passwordMode: 'fixed', password: PASSWORD }); if (!reg.ok && /Aguarde/.test(reg.error)) await sleep(2600); }
  while (!reg.ok && /Aguarde/.test(reg.error));
  if (!reg.ok) throw new Error(reg.error);
  return { s, id: reg.id, token: reg.token, dados: await call(s, 'auth:resume', { token: reg.token }) };
}

(async () => {
  let child;
  try {
    semRede();
    suporteRevisado();

    child = await start();
    const { s: a } = await account('Dona'); // #1
    await account('Dois'); await account('Tres');
    const bia = await account('Bia'), rui = await account('Rui'); // contas comuns
    const { s: b } = bia, { s: r } = rui;
    const suporte = bia.dados.servers.find(s => s.id === 'srv-geral');

    // quem acabou de chegar: lê tudo, vota, mas só escreve e fala depois das regras
    checks.semCanalDaEquipe = !suporte.channels.some(c => c.id === 'ch-staff');
    checks.regrasAntes = /regras/.test((await call(b, 'ideias:criar', { titulo: 'Tema de São João' })).error)
      && /regras/.test((await call(b, 'message:send', { channelId: 'ch-ajuda', content: 'oi' })).error)
      && /regras/.test((await call(b, 'voice:join', { channelId: 'ch-voz-1' })).error);
    for (const s of [b, r]) await call(s, 'rules:accept');
    checks.soAEquipePublica = !(await call(b, 'message:send', { channelId: 'ch-anuncios', content: 'oi' })).ok && !(await call(b, 'message:send', { channelId: 'ch-regras', content: 'oi' })).ok
      && (await call(a, 'message:send', { channelId: 'ch-anuncios', content: 'oi' })).ok;
    checks.vozDepoisDasRegras = (await call(b, 'voice:join', { channelId: 'ch-voz-1' })).ok;
    await call(b, 'voice:leave');

    checks.textoCurto = !(await call(b, 'ideias:criar', { titulo: 'oi' })).ok && !(await call(b, 'ideias:criar', { titulo: { a: 1 } })).ok;
    const criada = await call(b, 'ideias:criar', { titulo: 'Tema de São João', texto: 'Com bandeirinhas <b>e</b> fogueira' });
    const id = criada.ideia?.id;
    checks.autorJaVota = criada.ok && criada.ideia.votos === 1 && criada.ideia.votei && criada.ideia.minha;

    // um voto por conta, mesmo com cinco toques ao mesmo tempo
    await Promise.all(Array.from({ length: 5 }, () => call(r, 'ideias:votar', { id, votar: true })));
    const visto = await call(r, 'ideias:list', { ordem: 'votos' });
    checks.votoUnico = visto.total === 1 && visto.ideias[0].votos === 2 && visto.ideias[0].votei && !visto.ideias[0].minha;
    checks.tirarVoto = (await call(r, 'ideias:votar', { id, votar: false })).ideia.votos === 1 && (await call(r, 'ideias:votar', { id })).ideia.votos === 2;
    checks.votosSecretos = visto.ideias.every(i => typeof i.votos === 'number') && !/"votos":\[/.test(JSON.stringify([visto, criada]));

    checks.contaComumNaoMuda = /equipe/.test((await call(b, 'admin:ideia-situacao', { id, situacao: 'pronta' })).error) && !(await call(r, 'admin:ideia-de-pedido', { ticketId: 'x' })).ok
      && !(await call(r, 'ideias:apagar', { id })).ok;
    checks.dadosTortos = !(await call(b, 'ideias:votar', { id: ['x'] })).ok && !(await call(a, 'admin:ideia-situacao', { id, situacao: 'constructor' })).ok && (await call(b, 'ideias:list', { pular: -5, situacao: '__proto__', ordem: {} })).ok;

    // silenciado pela equipe: vê, mas não publica nem vota
    await call(a, 'admin:mute', { id: rui.id, minutes: 5 });
    checks.silenciado = /silenciado/.test((await call(r, 'ideias:criar', { titulo: 'Ideia de quem está mudo' })).error) && /silenciado/.test((await call(r, 'ideias:votar', { id })).error) && (await call(r, 'ideias:list')).ok;
    await call(a, 'admin:mute', { id: rui.id, minutes: 0 });

    // pedido particular vira ideia, com e sem conta
    const env = await call(r, 'support:send', { kind: 'ideia', title: 'Figurinha de capivara', text: 'Queria muito uma capivara.' });
    const veio = await call(a, 'admin:ideia-de-pedido', { ticketId: env.ticket.id, titulo: 'Figurinha de capivara', texto: 'Uma capivara.' });
    const meu = (await call(r, 'support:list')).tickets[0];
    checks.pedidoNoMural = veio.ok && veio.ideia.autor === null && meu.ideiaId === veio.ideia.id && meu.replies.at(-1).by === 'equipe' && meu.status === 'analisando';

    // pronta: mensagem em novidades e bolinha. Rui está fora e recebe o aviso ao voltar
    r.close();
    await sleep(300);
    const naHora = new Promise(ok => { b.once('app:notify', ({ text }) => ok(text)); setTimeout(() => ok(''), 3000); });
    await call(a, 'admin:ideia-situacao', { id, situacao: 'pronta', resposta: 'Aparece em junho.' });
    checks.autorAvisado = /ficou pronta/.test(await naHora);
    const anuncio = (await call(b, 'channel:open', { channelId: 'ch-anuncios' })).messages?.at(-1);
    checks.anuncio = !!anuncio?.isSystem && /Saiu do mural: \*\*Tema de São João\*\*/.test(anuncio.content) && anuncio.content.includes('Bia') && anuncio.content.includes('junho');
    checks.bolinha = b.recebido.includes('ideias:novidade');
    await sleep(500);
    await stop(child);

    // de volta do disco, com um pedido sem conta no banco
    const banco = new DatabaseSync(path.join(DADOS, 'nitegr.db'));
    const linha = JSON.parse(banco.prepare('SELECT dados FROM pedidos_suporte LIMIT 1').get().dados);
    banco.prepare('INSERT INTO pedidos_suporte (chave, pos, dados) VALUES (?,?,?)').run('ped-visita', 1, JSON.stringify({ ...linha, id: 'ped-visita', uid: null, ideiaId: undefined, replies: [], title: 'Pedido sem conta' }));
    checks.tabela = banco.prepare('SELECT count(*) AS n FROM ideias').get().n === 2;
    banco.prepare('INSERT INTO ideias (chave, pos, dados) VALUES (?,?,?)').run('ide-torta', 9, JSON.stringify({ id: 'ide-torta', titulo: 'Torta', uid: 7, votos: 'x', situacao: 'zzz' }));
    banco.close();
    // o backup restaurado traz as ideias, e a que veio torta é consertada
    const doBackup = require('../server/restauracao').lerBanco(path.join(DADOS, 'nitegr.db')).db.ideias;
    checks.restauracao = doBackup.length === 3 && doBackup.find(i => i.id === id)?.votos.length === 2 && doBackup[2].situacao === 'aberta' && doBackup[2].votos.length === 0 && doBackup[2].uid === null;
    const limpar = new DatabaseSync(path.join(DADOS, 'nitegr.db'));
    limpar.exec("DELETE FROM ideias WHERE chave = 'ide-torta'");
    limpar.close();
    child = await start();
    const a2 = await connect(), r2 = await connect();
    const dona = await call(a2, 'auth:login', { id: '1', password: PASSWORD });
    if (!dona.ok) throw new Error('a dona não entrou: ' + dona.error);
    await call(a2, 'auth:resume', { token: dona.token });
    const volta = await call(r2, 'auth:resume', { token: rui.token });
    checks.voltaDoDisco = (await call(r2, 'ideias:list', { situacao: 'pronta' })).ideias[0]?.votos === 2;
    checks.avisoGuardado = volta.notices.some(n => /você votou/.test(n.text)) && volta.muralNovo === true;
    const novidades = await call(r2, 'ideias:novidades');
    r2.close();
    const r3 = await connect();
    checks.bolinhaSome = novidades.ideias.length === 1 && (await call(r3, 'auth:resume', { token: rui.token })).muralNovo === false;
    const semConta = await call(a2, 'admin:ideia-de-pedido', { ticketId: 'ped-visita', titulo: 'Pedido sem conta', texto: '' });
    checks.pedidoSemContaNoServidor = semConta.ok && semConta.ideia.votos === 0;
    checks.semErroNoServidor = !/\[socket:/.test(child.out);

    const failed = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    if (failed.length) { console.error('  ideias: FALHOU —', failed.join(', ')); process.exitCode = 1; }
    else console.log(`  ideias: OK (${Object.keys(checks).length} verificações)`);
  } catch (e) {
    console.error('  ideias: FALHOU —', e, child?.out?.slice(-800));
    process.exitCode = 1;
  } finally {
    if (child) await stop(child);
    for (let i = 0; i < 10; i++) { try { fs.rmSync(DIR, { recursive: true, force: true }); break; } catch { await sleep(200); } }
    process.exit();
  }
})();
