// NiteGR — servidor (Express + Socket.IO)
const express = require('express');
const http = require('http');
const https = require('https');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const compression = require('compression');
const { Server } = require('socket.io');

const { env, ROOT, VERSION, APPS } = require('./server/ambiente');
const store = require('./server/store');
const catalog = require('./server/catalog');
const moderation = require('./server/moderation');
const pix = require('./server/pix');
const { normIp, clientIp, redeIp, cota, limparCotas, limitarPacote, aliviar } = require('./server/protecao');
const restauracao = require('./server/restauracao');
const convite = require('./server/convite');
const criarHoje = require('./server/hoje');
const criarVisitante = require('./server/visitante');
const criarMural = require('./server/ideias');
const criarTemas = require('./server/temas');
const { criar: criarCombinados } = require('./server/combinados');
const { criar: criarJogos } = require('./server/jogos');
const { criar: criarBots } = require('./server/bots');
const limpezaDeAnexos = require('./server/limpeza');
const saidaDeConta = require('./server/conta');
const { criar: criarEspera } = require('./server/espera');

const database = require('./server/database');
const cofreDeDados = require('./server/cofre');

// ====================== COFRE ======================
// Disco apagado pela hospedagem: antes de abrir o banco, um processo à parte busca tudo no cofre.
// (O resto deste arquivo liga de uma vez só, sem esperar rede.) Se não der, o servidor não abre vazio.
if (process.env.NITEGR_BUSCAR_COFRE === '1') {
  cofreDeDados.trazer(database).then(() => process.exit(0), (e) => { console.error('[cofre]', e.message); process.exit(1); });
  return;
}
{
  let ligado = null;
  try { ligado = cofreDeDados.configuracao(); } catch (e) { console.error('[cofre]', e.message); process.exit(1); }
  if (ligado && !fs.existsSync(database.DB_PATH)) {
    const r = require('child_process').spawnSync(process.execPath, [__filename], { env: { ...process.env, NITEGR_BUSCAR_COFRE: '1' }, stdio: 'inherit' });
    if (r.status !== 0) { console.error('[cofre] Não consegui buscar os dados guardados. O servidor não vai abrir vazio: confira o cofre e ligue de novo.'); process.exit(1); }
  }
}

// ====================== BANCO DE DADOS ======================
// As contas ficam num banco SQLite numa pasta fixa do PC (fora da pasta do projeto),
// então atualizar/substituir os arquivos do NiteGR não apaga ninguém.
const persistCtx = {
  isAdmin: (uid) => { try { return isPlatformAdmin(uid); } catch { return false; } },
  isBanned: (uid) => { try { return !!activeBan({ uid }); } catch { return false; } },
  aoGravar: (linhas) => cofre?.aoGravar(linhas)
};
let entregando = false; // passando tudo para o servidor novo: nada mais muda aqui
let cofre = null; // ligado mais abaixo, depois da primeira gravação

function bootDatabase() {
  const projectJson = path.join(ROOT, 'db.json');
  let persist = database.createPersistence(persistCtx);
  let loaded = null, from = null, pendingCols = [];
  if (persist) {
    if (persist.isEmpty()) {
      // primeira vez com o banco novo: importa o db.json antigo, se existir
      for (const file of [path.join(database.DATA_DIR, 'db.json'), projectJson]) {
        loaded = store.loadJsonFile(file);
        if (loaded) { from = file; break; }
      }
    } else {
      const r = persist.load();
      loaded = { db: store.normalize(r.db), migrated: null };
      if (!loaded.db.version) loaded.db.version = store.DB_VERSION;
      pendingCols = r.userColumns;
    }
  } else {
    persist = database.createJsonFallback();
    const raw = persist.load();
    if (raw) loaded = store.parseRawDB(raw, persist.path);
    else { loaded = store.loadJsonFile(projectJson); if (loaded) from = projectJson; }
    console.warn('[banco] AVISO: SQLite indisponível neste Node. Usando arquivo JSON em ' + persist.path +
      '. Atualize o Node.js para a versão 22 ou mais nova (ou rode "npm install") para usar o banco de dados.');
  }
  if (!loaded) loaded = { db: store.normalize(store.freshDB()), migrated: null };
  loaded.db.version = store.DB_VERSION;
  return { db: loaded.db, migrated: loaded.migrated, persist, importedFrom: from, pendingCols };
}

const boot = bootDatabase();
const { db, migrated, importedFrom, pendingCols } = boot;
let persist = boot.persist; // muda quando um backup é restaurado

let saveTimer = null, saveFailing = false, retryTimer = null;
let lastFullScan = 0;
const FULL_SCAN_EVERY = 10 * 60000;

// Idempotência de envio: se o acknowledgment se perder, o cliente reenvia com o
// MESMO clientNonce e recebe a mensagem original em vez de criar uma duplicata.
const sendNonces = new Map();
const SEND_NONCE_TTL = 5 * 60000;
function replaySend(uid, nonce) {
  if (!nonce) return null;
  const key = `${uid}|${nonce}`;
  const hit = sendNonces.get(key);
  if (!hit) return null;
  if (now() - hit.at > SEND_NONCE_TTL) { sendNonces.delete(key); return null; }
  return hit;
}
function rememberSend(uid, nonce, id) {
  if (!nonce) return;
  sendNonces.set(`${uid}|${nonce}`, { id, at: now() });
}
function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  clearTimeout(retryTimer);
  retryTimer = null;
  try {
    // de tempo em tempo, uma varredura completa serve de rede de segurança:
    // se algum ponto do app esquecer de avisar sobre uma mudança, ela ainda vai para o disco
    const full = Date.now() - lastFullScan > FULL_SCAN_EVERY;
    persist.save(db, { full });
    if (full) lastFullScan = Date.now();
    if (saveFailing) console.log('[banco] Gravação voltou ao normal.');
    saveFailing = false;
    return true;
  } catch (err) {
    if (!saveFailing) console.error('[banco] FALHA AO GRAVAR:', err.message, '— tentando de novo em 3 s.');
    if (!saveFailing) avisarDono('banco', err.message);
    saveFailing = true;
    retryTimer = setTimeout(writeNow, 3000);
    return false;
  }
}
// Grava imediatamente operações críticas (conta, senha, compras) antes de responder ao cliente.
function flushNow(label = 'crítico') {
  const okSave = writeNow();
  if (!okSave) console.error(`[banco] Não foi possível gravar a operação (${label}). Uma nova tentativa será feita em 3 s.`);
  return okSave;
}
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(writeNow, 300);
}

if (migrated) {
  const lines = [
    'NiteGR — migração para contas por ID',
    'Cada conta antiga recebeu um ID. Entre usando o ID e a senha de antes.',
    'Contas que não tinham senha receberam uma senha temporária (válida por 3 dias).',
    ''
  ];
  for (const r of migrated) {
    lines.push(`#${r.id}  ${r.displayName} (antigo @${r.uname})${r.tempPassword ? `  senha temporária: ${r.tempPassword}` : ''}`);
  }
  // tem senhas temporárias: fica junto do banco, nunca na pasta do programa
  const listFile = path.join(database.DATA_DIR, 'MIGRACAO-IDS.txt');
  fs.writeFileSync(listFile, lines.join('\n'));
  console.log('\n' + lines.join('\n') + `\n(Esta lista também foi salva em ${listFile})\n`);
}

// ====================== CONSTANTES ======================
const ALL_PERMISSIONS = [
  'ADMINISTRATOR', 'MANAGE_SERVER', 'MANAGE_CHANNELS', 'MANAGE_ROLES', 'MANAGE_MESSAGES',
  'SEND_MESSAGES', 'MENTION_EVERYONE', 'CONNECT_VOICE', 'STREAM_SCREEN',
  'KICK_MEMBERS', 'BAN_MEMBERS', 'TIMEOUT_MEMBERS', 'CREATE_INVITE'
];
const SYSTEM_ID = '0';
const SESSION_TTL = 30 * 86400000;
const TEMP_PASSWORD_TTL = 7 * 86400000;
// ADMs da plataforma (painel ADM). Dá para mudar com a variável ADMIN_IDS=1,2,3
// ADMs fixos da plataforma (não podem ser removidos). Outros podem ser promovidos pelo painel.
const FIXED_ADMINS = String(process.env.ADMIN_IDS || '1,2,3').split(',').map(x => x.trim()).filter(Boolean);
if (!Array.isArray(db.meta.extraAdmins)) db.meta.extraAdmins = [];
const OWNER_KEY = String(env('CHAVE_DONO') || '');
const MIN_SHELL_VERSION = '3.0.0'; // os apps Electron antigos (3.x) continuam entrando
const GAMES = ['Valorant', 'Counter-Strike 2', 'League of Legends', 'Minecraft', 'Fortnite', 'Roblox', 'EA FC', 'Spotify'];
const STATUSES = ['online', 'idle', 'dnd', 'invisible'];
const PAGE = 50;
// backup automático do banco: de quanto em quanto tempo (padrão: 2 h)
const BACKUP_HOURS = Math.max(1, Number(env('BACKUP_HORAS')) || 2);
// Hospedagens que jogam o disco fora no restart: o app avisa o ADM a baixar um backup.
const EPHEMERAL_HOST = !!(process.env.RENDER || process.env.FLY_APP_NAME || process.env.RAILWAY);
// Nessas hospedagens só um disco contratado, montado à parte, guarda os dados de verdade.
// NITEGR_DISCO=fixo ou NITEGR_DISCO=volatil decide na mão.
const DISCO_VOLATIL = cofreDeDados.configuracao() ? false : env('DISCO') ? env('DISCO') === 'volatil' : EPHEMERAL_HOST && (() => {
  try { return fs.statSync(database.DATA_DIR).dev === fs.statSync(ROOT).dev; } catch { return true; }
})();
// HTTPS opcional na LAN: NITEGR_HTTPS=1 gera um certificado autoassinado
const HTTPS_PORT = Number(env('HTTPS_PORTA')) || 3443;
const HTTPS_ENABLED = env('HTTPS') === '1' || !!(env('TLS_CERT') && env('TLS_KEY'));
let httpsListenerEnabled = false;

// ====================== HTTP ======================
const app = express();
app.disable('x-powered-by');
// Atrás do proxy do Render/Railway/Fly, o IP real vem em X-Forwarded-For.
// Sem isso, todo mundo compartilha o IP do proxy (rate-limit e banimentos por IP errados).
if (EPHEMERAL_HOST) app.set('trust proxy', 1);
const PROXY = { render: !!process.env.RENDER, fly: !!process.env.FLY_APP_NAME, proxy: EPHEMERAL_HOST };
const ipOf = (req) => clientIp(req.headers, req.socket?.remoteAddress, PROXY);
// Cabeçalhos de segurança para todas as respostas (HTML, API e anexos).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (EPHEMERAL_HOST) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()');
  const cspHost = String(req.headers.host || '').replace(/[^A-Za-z0-9.:[\]-]/g, '');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* ws://localhost:* wss://localhost:* ws://127.0.0.1:* wss://127.0.0.1:*${cspHost ? ` ws://${cspHost} wss://${cspHost}` : ''}`,
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; '));
  next();
});
// Origens extras liberadas (a própria origem da página e o app Electron são sempre aceitos).
// Ex.: NITEGR_ORIGENS="https://chat.exemplo.com,http://192.168.0.10:3000"
const ALLOWED_ORIGINS = String(env('ORIGENS') || '').split(',').map(s => s.trim()).filter(Boolean);
function originAllowed(origin, host) {
  if (!origin || origin === 'null' || origin.startsWith('file://')) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  try {
    const u = new URL(origin);
    if (host && u.host === host) return true;                       // mesma origem (inclusive IP na LAN)
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1') return true;
  } catch {}
  return false;
}
// gzip/brotli: o JS, o CSS e o HTML saem até ~75% menores (importante em 4G/LAN fraca)
app.use(compression({ threshold: 1024 }));
// CORS restrito: a página servida pelo próprio servidor e o app Electron funcionam,
// origens desconhecidas não recebem permissão.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && originAllowed(origin, req.headers.host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
  }
  next();
});
const PUBLIC_DIR = path.join(ROOT, 'public');
// A página leva a versão da interface no endereço de cada arquivo (?v=). Enquanto a versão for a
// mesma, o aparelho nem pergunta de novo; quando algo muda, o endereço muda junto.
const CACHE_FIXO = 'public, max-age=31536000, immutable';
const daVersaoAtual = (req) => req.query.v === APP_VERSION;
let pagina = { versao: null, html: '' };
app.get(['/', '/index.html'], (req, res, next) => {
  try {
    if (pagina.versao !== APP_VERSION) pagina = { versao: APP_VERSION, html: fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replace(/\?v=[^"]*/g, `?v=${APP_VERSION}`) };
  } catch (err) { return next(err); }
  res.setHeader('Cache-Control', 'no-cache');
  // sem isto, mandar só o endereço do site numa conversa aparece sem nome nem imagem
  res.type('html').send(pagina.html.replace('</head>', () => convite.etiquetas(req, { titulo: 'NiteGR', descricao: 'Conversas, chamadas e comunidades. Sua identidade é o seu número.', caminho: '/' }) + '</head>'));
});
app.use((req, res, next) => {
  // a página continua abrindo (ela mostra "reconectando"); o que lê ou muda dados espera o servidor novo
  if (!entregando || !/^\/(api|uploads)\//.test(req.path) || ['/api/health', '/api/version', '/api/passagem'].includes(req.path)) return next();
  res.setHeader('Retry-After', '5');
  res.status(503).json({ error: 'O NiteGR está atualizando. Volta em alguns segundos.' });
});
app.use(express.static(PUBLIC_DIR, {
  index: false,
  setHeaders: (res, file) => {
    if (daVersaoAtual(res.req)) res.setHeader('Cache-Control', CACHE_FIXO);
    else if (file.endsWith('.woff2')) res.setHeader('Cache-Control', 'public, max-age=2592000');
  }
}));
// cliente do Socket.IO: a cópia pronta em public/js, se existir, ou a de node_modules
app.get(['/js/socket.io.min.js', '/node_modules/socket.io-client/dist/socket.io.min.js'], (req, res, next) => {
  const file = [path.join(PUBLIC_DIR, 'js', 'socket.io.min.js'), path.join(ROOT, 'node_modules', 'socket.io-client', 'dist', 'socket.io.min.js')].find(f => fs.existsSync(f));
  if (!file) return next();
  res.sendFile(file, { dotfiles: 'allow', ...(daVersaoAtual(req) ? { maxAge: '365d', immutable: true } : {}) });
});

// conta apagada vira só um cartão com nome genérico: não entra, não é achada e não conta
const contaViva = (id) => { const u = db.users[id]; return u && !u.apagada ? u : null; };
function sessionUser(token) {
  const s = db.sessions[store.sha256(String(token || ''))];
  if (!s || s.expiresAt < Date.now() || !contaViva(s.uid)) return null;
  return db.users[s.uid];
}
function userFromBearer(req) {
  const h = String(req.headers.authorization || '');
  return sessionUser(h.startsWith('Bearer ') ? h.slice(7) : '');
}
const servidorDoConvite = (code) => (code && db.servers.find(s => s.invites.some(i => i.code === code))) || null;
const isFixedAdmin = (uid) => FIXED_ADMINS.includes(String(uid));
const isPlatformAdmin = (uid) => isFixedAdmin(uid) || db.meta.extraAdmins.includes(String(uid));
const platformAdmins = () => [...new Set([...FIXED_ADMINS, ...db.meta.extraAdmins])];
// limite por arquivo: definido pelo plano; ADMs da plataforma ficam no teto máximo
const MAX_FILE_LIMIT_MB = Math.max(...Object.values(catalog.GR_TIERS).map(t => t.uploadMB));
function fileLimitMB(u) {
  if (isPlatformAdmin(u.id)) return MAX_FILE_LIMIT_MB;
  const tier = grTier(u);
  if (tier === 'none') return catalog.FILE_LIMIT_MB;
  const configured = Number(catalog.GR_TIERS[tier]?.uploadMB);
  // plano sem uploadMB configurado cai no menor limite pago (seguro)
  return Number.isFinite(configured) ? configured : catalog.FILE_LIMIT_GR_MB;
}
const fmtLimit = (mb) => (mb >= 1024 ? `${(mb / 1024).toLocaleString('pt-BR')} GB` : `${mb} MB`);
// espaço livre no disco dos anexos — evita encher o servidor e derrubar tudo
function freeDiskBytes() {
  try { const s = fs.statfsSync(store.UPLOAD_DIR); return Number(s.bavail) * Number(s.bsize); } catch { return null; }
}
const GB = 1024 * 1024 * 1024;

// Upload de anexos: grava direto no disco (suporta arquivos de vários GB sem encher a memória)
const uploadWindow = new Map(); // uid -> {start, bytes, files, open}
const UPLOADS_POR_HORA = 300, UPLOADS_JUNTOS = 12;
function uploadUsage(uid) {
  const t = Date.now();
  let w = uploadWindow.get(uid);
  if (!w) uploadWindow.set(uid, w = { start: t, bytes: 0, files: 0, open: 0 });
  if (t - w.start > 3600000) { w.start = t; w.bytes = 0; w.files = 0; }
  return w;
}
// Imagem enviada pelo socket (avatar, banner, ícone): mesma cota e mesma folga de disco dos anexos.
function saveImage(u, parsed, name) {
  const w = uploadUsage(u.id), free = freeDiskBytes();
  if (free !== null && free < 2 * GB) return { error: 'O servidor está sem espaço em disco para receber este arquivo. Avise um ADM.' };
  if (w.files >= UPLOADS_POR_HORA || !cota(`imagem:${u.id}`, 30, 3600000)) return { error: 'Você enviou muitas imagens na última hora. Aguarde um pouco.' };
  w.files++;
  w.bytes += parsed.buffer.length;
  return { url: `/uploads/${store.saveUploadBuffer(db, u.id, parsed.buffer, parsed.mime, name)}` };
}
// O tipo que o app informa pode ser falso: vale o que os primeiros bytes dizem.
function tipoDaFoto(arquivo) {
  const b = Buffer.alloc(12);
  let fd = null;
  try { fd = fs.openSync(arquivo, 'r'); fs.readSync(fd, b, 0, 12, 0); } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
  if (b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const inicio = b.toString('latin1');
  if (/^GIF8[79]a/.test(inicio)) return 'image/gif';
  return inicio.startsWith('RIFF') && inicio.endsWith('WEBP') ? 'image/webp' : null;
}
// Zera as coordenadas dentro de um Exif (sem o cabeçalho "Exif\0\0"). Devolve se mudou algo.
const TAMANHO_EXIF = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
function zerarGps(b) {
  const ordem = b.toString('latin1', 0, 2);
  if (ordem !== 'II' && ordem !== 'MM') return false;
  const u16 = (p) => (ordem === 'II' ? b.readUInt16LE(p) : b.readUInt16BE(p)), u32 = (p) => (ordem === 'II' ? b.readUInt32LE(p) : b.readUInt32BE(p));
  const cabe = (p, n) => p >= 8 && p + n <= b.length;
  const ifd0 = u32(4);
  if (!cabe(ifd0, 2)) return false;
  let mudou = false;
  for (let i = 0, p = ifd0 + 2; i < u16(ifd0) && cabe(p, 12); i++, p += 12) {
    if (u16(p) !== 0x8825) continue;
    const gps = u32(p + 8);
    if (!cabe(gps, 2)) continue;
    const n = Math.min(u16(gps), 64), fim = Math.min(b.length, gps + 2 + n * 12); // o GPS tem no máximo 32 campos
    for (let e = gps + 2; e + 12 <= fim; e += 12) {
      const bytes = (TAMANHO_EXIF[u16(e + 2)] || 0) * u32(e + 4), onde = u32(e + 8);
      if (bytes > 4 && cabe(onde, bytes) && (onde >= fim || onde + bytes <= gps)) b.fill(0, onde, onde + bytes);
    }
    b.fill(0, gps, fim);
    mudou = true;
    break;
  }
  return mudou;
}
// Tira a localização de uma foto JPEG sem mexer na imagem, na orientação nem no tamanho do arquivo.
const EXIF = Buffer.from('Exif\0\0', 'latin1'), XMP = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1');
function tirarLocal(arquivo) {
  let fd = null;
  try {
    fd = fs.openSync(arquivo, 'r+');
    const total = fs.fstatSync(fd).size, cab = Buffer.alloc(4);
    // o limite de voltas não deixa um arquivo feito de propósito segurar o servidor
    for (let p = 2, voltas = 0; p + 4 <= total && voltas < 2000; voltas++) {
      fs.readSync(fd, cab, 0, 4, p);
      if (cab[0] !== 0xff) break;
      if (cab[1] === 0xff) { p++; continue; } // byte de enchimento
      const n = cab.readUInt16BE(2) - 2;
      if (cab[1] === 0xda || cab[1] === 0xd9 || n < 0 || p + 4 + n > total) break; // começou a imagem, ou o arquivo está cortado
      if (cab[1] === 0xe1) {
        const seg = Buffer.alloc(n);
        fs.readSync(fd, seg, 0, n, p + 4);
        let mudou = false;
        if (seg.subarray(0, EXIF.length).equals(EXIF)) mudou = zerarGps(seg.subarray(EXIF.length));
        else if (seg.subarray(0, XMP.length).equals(XMP) && seg.includes('GPSL')) { seg.fill(0x20, XMP.length); mudou = true; }
        if (mudou) fs.writeSync(fd, seg, 0, n, p + 4);
      }
      p += 4 + n;
    }
  } catch (e) { console.error('[upload] não deu para tirar a localização:', e.message); } finally { if (fd !== null) fs.closeSync(fd); }
}
const uploadKeys = new Map();   // uid|Idempotency-Key -> {id, at}
const UPLOAD_KEY_TTL = 10 * 60000;
app.post('/api/upload', (req, res) => {
  const u = userFromBearer(req);
  if (!u) return res.status(401).json({ error: 'Sessão inválida. Entre novamente.' });
  const ban = activeBan({ uid: u.id, ip: ipOf(req) });
  if (ban) return res.status(403).json({ error: banMessage(ban), banned: true });
  // retry depois de uma resposta perdida devolve o MESMO anexo, sem criar órfão no disco
  const idem = String(req.headers['idempotency-key'] || '').slice(0, 120);
  if (idem) {
    const key = `${u.id}|${idem}`;
    const hit = uploadKeys.get(key);
    if (hit && Date.now() - hit.at < UPLOAD_KEY_TTL && db.uploads[hit.id]) {
      const meta = db.uploads[hit.id];
      req.resume();
      return res.json({ id: hit.id, name: meta.name, type: meta.mime, size: meta.size, duplicate: true });
    }
    if (hit) uploadKeys.delete(key);
  }
  const limitMB = fileLimitMB(u);
  const limit = limitMB * 1024 * 1024;
  const declared = Number(req.headers['content-length'] || 0);
  // responde primeiro e só depois fecha a conexão (senão o app não recebe o aviso)
  const tooBig = () => {
    if (res.headersSent) return;
    res.on('finish', () => setTimeout(() => req.destroy(), 50));
    res.status(413).set('Connection', 'close').json({ error: `O limite é ${fmtLimit(limitMB)} por arquivo${limitMB < MAX_FILE_LIMIT_MB ? ` (com GR Ultra são ${fmtLimit(MAX_FILE_LIMIT_MB)})` : ''}.` });
  };
  const tooMany = () => { if (!res.headersSent) res.status(429).json({ error: 'Você enviou muitos arquivos na última hora. Aguarde um pouco.' }); };
  if (declared > limit) { req.resume(); return tooBig(); }
  // não aceita o envio se o disco não tem folga para o arquivo (2 GB de margem)
  const free = freeDiskBytes();
  if (free !== null && free < 2 * GB + Math.min(declared || 0, limit)) {
    return res.status(507).json({ error: 'O servidor está sem espaço em disco para receber este arquivo. Avise um ADM.' });
  }
  // anti-abuso: até 4x o limite por hora
  const w = uploadUsage(u.id);
  if (w.bytes + declared > limit * 4 || w.files >= UPLOADS_POR_HORA || w.open >= UPLOADS_JUNTOS) return tooMany();

  let name = 'arquivo';
  try { name = decodeURIComponent(String(req.query.name || 'arquivo')); } catch {}
  name = store.safeFileName(name);
  let mime = String(req.query.type || 'application/octet-stream').toLowerCase().slice(0, 100);
  const id = crypto.randomBytes(12).toString('hex');
  const file = path.join(store.UPLOAD_DIR, id);
  const out = fs.createWriteStream(file);
  let bytes = 0, failed = false, closed = false;
  // conta enquanto chega: vários envios juntos (ou sem dizer o tamanho) não passam da cota
  w.open++; w.files++;
  const release = () => { if (!closed) { closed = true; w.open--; } };
  res.on('close', release);
  const cleanup = () => { if (!failed) w.bytes = Math.max(0, w.bytes - bytes); failed = true; release(); out.destroy(); fs.unlink(file, () => {}); };
  req.on('data', (chunk) => {
    if (failed) return;
    bytes += chunk.length;
    w.bytes += chunk.length;
    if (bytes > limit) { req.unpipe(out); cleanup(); req.resume(); tooBig(); }
    else if (w.bytes > limit * 4) { req.unpipe(out); cleanup(); req.resume(); tooMany(); }
  });
  req.on('aborted', cleanup);
  req.on('error', cleanup);
  out.on('error', (err) => { if (!failed) { cleanup(); console.error('[upload]', err.message); res.status(500).json({ error: 'Falha ao gravar o arquivo no servidor.' }); } });
  req.pipe(out);
  out.on('finish', async () => {
    if (failed) return;
    if (bytes === 0) { fs.unlink(file, () => {}); return res.status(400).json({ error: 'Arquivo vazio.' }); }
    // moderação automática de imagens: o arquivo é lido do disco pelo sharp (sem
    // carregar o anexo inteiro na RAM do servidor) e os modelos só sobem se preciso
    const foto = tipoDaFoto(file);
    if (mime.startsWith('image/')) mime = foto || 'application/octet-stream';
    if (foto && bytes <= 150 * 1024 * 1024) {
      const verdict = await checkImage(u, file, { kind: 'anexo', name, file, mime: foto });
      if (verdict) return res.status(403).json(verdict);
    }
    if (foto === 'image/jpeg') tirarLocal(file);
    db.uploads[id] = { ownerId: u.id, mime, name, size: bytes, createdAt: Date.now() };
    if (idem) uploadKeys.set(`${u.id}|${idem}`, { id, at: Date.now() });
    scheduleSave();
    res.json({ id, name, type: mime, size: bytes });
  });
});

app.get('/uploads/:id', async (req, res) => {
  const id = String(req.params.id);
  const meta = db.uploads[id];
  if (!/^[0-9a-f]{24}$/.test(id) || !meta || meta.semUso) return res.status(404).end();
  let file = store.uploadPath(id);
  // servidor recém-ligado: o arquivo ainda pode estar só no cofre
  if (!file && cofre) { try { await cofre.buscarArquivo('anexos/' + id); file = store.uploadPath(id); } catch {} }
  if (!file) return res.status(404).end();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  if (store.ALLOWED_INLINE.test(meta.mime)) {
    res.setHeader('Content-Type', meta.mime);
  } else {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(String(meta.name).toWellFormed())}`);
  }
  res.sendFile(file, { dotfiles: 'allow' });
});

// Baixar o banco pelo painel ADM. Em hospedagens com disco volátil (Render e
// afins) os backups do servidor desaparecem no restart: este endpoint deixa a
// pessoa guardar uma cópia verificada fora do servidor, sem shell e sem token na URL.
app.get('/api/admin/backup', (req, res) => {
  const u = userFromBearer(req);
  if (!u || !isFixedAdmin(u.id)) return res.status(403).json({ error: 'Só os ADMs fixos podem baixar backups.' });
  // VACUUM INTO é caro: evita que um ADM (ou um script) gere backups em loop.
  if (!cooldown(`backup:${u.id}`, 20000)) return res.status(429).json({ error: 'Aguarde alguns segundos antes de baixar outro backup.' });
  try {
    writeNow();
    const name = persist.backup('download');
    if (!name) return res.status(500).json({ error: 'O modo JSON não conseguiu gerar um backup.' });
    const file = path.join(persist.backupDir, name);
    if (!fs.existsSync(file)) return res.status(500).json({ error: 'O backup não foi encontrado no disco.' });
    adminLog(u.id, 'Baixou um backup do banco de dados');
    // no-transform: sem gzip, a barra de progresso e a conferência do tamanho continuam valendo
    res.setHeader('Cache-Control', 'no-store, no-transform');
    // só conta como baixado quando o arquivo saiu inteiro
    res.on('finish', () => { if (res.statusCode === 200) { db.meta.backupBaixadoEm = now(); scheduleSave(); } });
    if (req.query.completo === undefined || persist.driver === 'json') {
      return res.download(file, name, { dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) res.status(500).json({ error: 'Falha ao enviar o backup.' }); });
    }
    const pacote = restauracao.montarCompleto(db, file);
    res.setHeader('Content-Type', 'application/x-tar');
    res.setHeader('Content-Length', pacote.tamanho);
    res.setHeader('Content-Disposition', `attachment; filename="${name.replace('nitegr-', 'nitegr-completo-').replace(/-download\.db$/, '.tar')}"`);
    res.setHeader('X-NiteGR-Anexos', pacote.anexos);
    res.setHeader('X-NiteGR-Anexos-Fora', pacote.fora);
    pacote.fluxo.on('error', (e) => { console.error('[backup]', e.message); res.destroy(); });
    res.on('close', () => pacote.fluxo.destroy());
    pacote.fluxo.pipe(res);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ error: 'Não foi possível gerar o backup: ' + e.message });
  }
});

// ---------- restaurar um backup ----------
// O lembrete é só para o dono e só em hospedagem que perde o disco.
const inicioDosDados = () => db.meta.backupBaixadoEm || db.meta.createdAt || 0;
const lembreteBackup = (uid) => (uid === '1' && DISCO_VOLATIL && now() - inicioDosDados() > 86400000 ? { baixadoEm: db.meta.backupBaixadoEm || 0 } : null);
setInterval(() => { const l = lembreteBackup('1'); if (l && isOnline('1')) emitToUser('1', 'app:backup', l); }, 3600000).unref();

// Põe um banco já conferido no lugar do atual. Roda de uma vez só, sem nenhum await: ninguém
// consegue escrever no meio. Se algo falhar, o banco de antes continua em uso.
function trocarBanco(novo, resumo, { vazio }) {
  if (!writeNow()) throw new Error('o banco atual não está gravando');
  const copia = persist.backup('antes-de-restaurar');

  // Sessões: quem estava conectado no dia do backup continua. As de agora saem, porque o mesmo ID
  // pode ser de outra pessoa. E a sessão que alguém encerrou depois do backup não volta a valer.
  if (!vazio) for (const [k, s] of Object.entries(novo.sessions)) {
    const agora = db.users[s.uid];
    if (agora && agora.createdAt === novo.users[s.uid].createdAt && !db.sessions[k]) delete novo.sessions[k];
  }
  if (!Array.isArray(novo.meta.extraAdmins)) novo.meta.extraAdmins = [];
  novo.meta.backupBaixadoEm = resumo.ultimaAtividade || 0;
  saidaDeConta.levarPedidos(db, novo);
  novo.adminLog.unshift({ id: msgId(), actorId: '1', action: `Restaurou um backup (${resumo.contas} contas, ${resumo.mensagens} mensagens)`, targetId: null, createdAt: now() });

  const bans = novo.platformBans;
  const pronto = database.writeLoose(novo, {
    isAdmin: (uid) => isFixedAdmin(uid) || novo.meta.extraAdmins.includes(String(uid)),
    isBanned: (uid) => bans.some(b => banIsActive(b) && b.account && b.uid === uid)
  });
  const abrir = () => { persist = database.createPersistence(persistCtx); return persist.load().db; };
  let lido;
  try {
    persist.swapFile(pronto);
    lido = store.normalize(abrir());
    if (Object.keys(lido.users).length !== resumo.contas) throw new Error('o banco novo não abriu com todas as contas');
  } catch (e) {
    console.error('[restauração] falhou, voltando ao banco de antes:', e.message);
    persist.close();
    // se o arquivo pronto ainda existe, a troca não chegou a acontecer e o banco de antes está no lugar
    if (!fs.existsSync(pronto)) {
      for (const ext of ['-wal', '-shm']) fs.rmSync(database.DB_PATH + ext, { force: true });
      fs.copyFileSync(path.join(persist.backupDir, copia), pronto);
      fs.renameSync(pronto, database.DB_PATH);
    }
    abrir();
    throw e;
  }

  // os módulos e as funções guardam a referência de "db": troca o conteúdo, não o objeto
  for (const k of Object.keys(db)) delete db[k];
  Object.assign(db, lido, { version: store.DB_VERSION });
  if (!Array.isArray(db.meta.extraAdmins)) db.meta.extraAdmins = [];
  db.meta.admsFixos = [...FIXED_ADMINS];
  for (const m of [presence, voiceRooms, expiredTickets, sendNonces, uploadKeys, uploadWindow]) m.clear();
  idleUsers.clear();
  for (const l of ligacoes.values()) clearTimeout(l.timer);
  ligacoes.clear();
  combinados.refazer();
  jogos.refazer();
  bots.refazer();
  lastFullScan = 0;
  writeNow();
  cofre?.recomecar();

  // ninguém continua logado com a identidade antiga: o app recarrega e entra de novo sozinho
  for (const sock of io.sockets.sockets.values()) {
    sock.data.uid = sock.data.sessionKey = null;
    for (const sala of sock.rooms) if (sala !== sock.id) sock.leave(sala);
    sock.emit('app:version', { version: APP_VERSION, force: true });
  }
  // só quem estava conectado antes da troca: quem entrou nesses 400 ms já está no banco novo
  const antigos = [...io.sockets.sockets.values(), ...botNamespace.sockets.values()];
  setTimeout(() => { for (const sock of antigos) sock.disconnect(true); }, 400);
  return { contas: Object.keys(db.users).length, servidores: db.servers.length, mensagens: Object.values(db.messages).reduce((a, l) => a + l.length, 0) };
}
restauracao.rotas(app, {
  usuario: userFromBearer,
  ip: (req) => redeIp(ipOf(req)),
  contas: () => Object.keys(db.users).length,
  hashDoDono: () => db.users['1']?.password?.hash,
  livre: freeDiskBytes,
  podeRestaurar: () => persist.driver !== 'json',
  // servidor vazio: sem isto, um backup forjado daria a conta #1 a qualquer um
  pedeChave: !!OWNER_KEY,
  chaveCerta: (v) => !OWNER_KEY || equalText(plain(v), OWNER_KEY),
  trocar: trocarBanco
});

// prova guardada pela moderação automática (só ADMs)
app.get('/api/admin/evidence/:id', (req, res) => {
  // Bearer é o preferido; ?t= só existe para apps antigos, porque a chave da sessão fica no endereço
  const u = userFromBearer(req) || sessionUser(req.query.t);
  if (!u || !isPlatformAdmin(u.id)) return res.status(403).end();
  const flag = db.flags.find(f => f.id === String(req.params.id));
  const file = flag && store.uploadPath(path.join('quarentena', flag.id));
  if (!file) return res.status(404).end();
  res.setHeader('Content-Type', flag.mime || 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(file, { dotfiles: 'allow' });
});

app.get('/api/minha-conta', (req, res) => conta.rota(req, res));
app.get('/api/espera', (req, res) => espera.rota(req, res)); // o NiteGR.exe minimizado pergunta se chegou algo

// ---------- versão do app (sistema de atualização) ----------
// Muda quando o conteúdo da interface muda (não só a data dos arquivos)
function computeVersion() {
  const h = crypto.createHash('sha1').update(VERSION);
  const walk = (dir, base = '') => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full, base + name + '/');
      else h.update(`${base}${name}|`).update(fs.readFileSync(full));
    }
  };
  try { walk(PUBLIC_DIR); } catch {}
  return h.digest('hex').slice(0, 10);
}
let APP_VERSION = computeVersion();
// NiteGR.exe para baixar: em dist/ (compilado aqui) ou em download/ (servidor empacotado)
const APP_EXE = 'NiteGR.exe';
function latestInstaller() {
  return ['dist', path.join('dist', 'NiteGR'), 'download'].map(d => path.join(ROOT, d, APP_EXE)).find(f => fs.existsSync(f)) || null;
}
const IPA = path.join(ROOT, 'download', 'NiteGR-iPhone.ipa');
const APK = path.join(ROOT, 'download', 'NiteGR-Android.apk');
// SHA-256 do arquivo: o app (e quem baixa) confere se ele não foi trocado no caminho
const hashes = new Map();
function hashDe(file) {
  if (!file) return null;
  try {
    const st = fs.statSync(file), key = `${st.size}:${st.mtimeMs}`;
    if (hashes.get(file)?.key !== key) hashes.set(file, { key, hash: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') });
    return hashes.get(file).hash;
  } catch { return null; }
}
const installerHash = () => hashDe(latestInstaller());
// o que dá para baixar deste servidor, com a versão de cada um
function appsParaBaixar() {
  const out = {};
  for (const [tipo, file, url] of [['pc', latestInstaller(), '/download'], ['android', APK, '/download/android'], ['iphone', IPA, '/download/iphone']]) {
    const hash = hashDe(file);
    if (hash) out[tipo] = { versao: APPS[tipo], url, hash };
  }
  return out;
}
app.get('/api/version', (req, res) => res.json({ version: APP_VERSION, release: VERSION, minShell: MIN_SHELL_VERSION, installer: latestInstaller() ? '/download' : null, installerHash: installerHash(), apps: appsParaBaixar() }));
app.get('/download.sha256', (req, res) => {
  const hash = installerHash();
  if (!hash) return res.status(404).send('O NiteGR.exe ainda não está neste servidor.');
  res.type('text/plain').send(`${hash}  ${APP_EXE}\n`);
});
app.get('/download', (req, res) => {
  const file = latestInstaller();
  if (!file) return res.status(404).send('O NiteGR.exe ainda não está neste servidor. Coloque o arquivo na pasta download, ao lado do servidor.');
  res.download(file, APP_EXE, { dotfiles: 'allow' });
});

// app do iPhone: vai para o computador, que instala pelo Sideloadly
app.get('/download/iphone', (req, res) => {
  if (!fs.existsSync(IPA)) return res.status(404).send('O app do iPhone ainda não está neste servidor.');
  res.download(IPA, 'NiteGR-iPhone.ipa', { dotfiles: 'allow' });
});
app.get('/download/android', (req, res) => {
  if (!fs.existsSync(APK)) return res.status(404).send('O app do Android ainda não está neste servidor.');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.download(APK, 'NiteGR-Android.apk', { dotfiles: 'allow' });
});

// ---------- voz: STUN/TURN (sem TURN, chamadas entre redes diferentes falham) ----------
const DEFAULT_STUN = 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302';
const STUN_URLS = String(env('STUN') ?? DEFAULT_STUN).split(',').map(s => s.trim()).filter(Boolean);
const TURN_URLS = String(env('TURN_URLS') || '').split(',').map(s => s.trim()).filter(Boolean);
function iceServersFor(uid = 'anon') {
  const out = STUN_URLS.map(urls => ({ urls }));
  if (!TURN_URLS.length) return out;
  const secret = env('TURN_SECRET');
  if (secret) {
    // modo use-auth-secret do coturn: usuário e senha valem só por pouco tempo, por conta
    const ttl = Math.max(60, Number(env('TURN_TTL')) || 3600);
    const username = `${Math.floor(Date.now() / 1000) + ttl}:${uid}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    out.push({ urls: TURN_URLS, username, credential, credentialType: 'password' });
  } else if (env('TURN_USER') && env('TURN_PASS')) {
    out.push({ urls: TURN_URLS, username: env('TURN_USER'), credential: env('TURN_PASS'), credentialType: 'password' });
  } else out.push({ urls: TURN_URLS });
  return out;
}
app.get('/combinado/:arquivo', (req, res) => {
  if (!cota(`ics:${redeIp(ipOf(req))}`, 60, 60000)) return res.status(429).type('text/plain').send('Muitos pedidos. Espere um minuto.');
  combinados.calendario(req, res);
});
app.get('/api/voice', (req, res) => {
  const u = sessionUser(req.query.t) || userFromBearer(req);
  res.setHeader('Cache-Control', 'no-store');
  if (!u) return res.status(401).json({ error: 'Sessão inválida.' });
  // campos novos e aditivos: clientes antigos leem só iceServers.
  res.json({ iceServers: iceServersFor(u.id), stream: tierInfo(u).stream, capabilitiesVersion: 2 });
});

app.get('/api/health', (req, res) => res.json({
  ok: true,
  name: 'NiteGR',
  version: APP_VERSION,
  release: VERSION,
  uptime: Math.round(process.uptime()),
  ia: ia.modo(),
  cofre: !!cofre,
  instancia: cofre?.instancia,
  online: presence.size,
  https: httpsListenerEnabled,
  turn: TURN_URLS.length > 0,
  // campos novos (os antigos continuam iguais): ajudam o app a diferenciar
  // "servidor fora" de "disco/DB com problema".
  saving: !saveFailing,
  ws: io.engine.clientsCount,
  db: persist.driver || 'json',
  ephemeral: DISCO_VOLATIL
}));

convite.instalar(app, { acharServidor: servidorDoConvite, ipOf, temInstalador: () => !!latestInstaller() });

app.use((err, req, res, next) => {
  // endereço malformado é erro de quem pediu, não do servidor
  if (err.status >= 400 && err.status < 500 && !res.headersSent) return res.status(err.status).json({ error: 'Pedido inválido.' });
  console.error('[http]', err);
  if (!res.headersSent) res.status(500).json({ error: 'Erro interno.' });
});

const server = http.createServer(app);
server.requestTimeout = 0; // uploads grandes podem demorar
const io = new Server(server, {
  maxHttpBufferSize: 8e6,
  // reconectar não serve para driblar a origem: a checagem vale por conexão
  allowRequest: (req, cb) => cb(null, !entregando && originAllowed(req.headers.origin, req.headers.host) && connectionAllowed(req)),
  cors: { origin: (origin, cb) => cb(null, originAllowed(origin, null)), methods: ['GET', 'POST'] }
});

// ---------- limites por conexão ----------
const MAX_CONEXOES = 1500, MAX_CONEXOES_REDE = 100, MAX_CONEXOES_CONTA = 25;
const PACOTE_VISITANTE = 64e3, PACOTE_CONTA = 8e6;
const conexoes = new Set();
const conexoesRede = new Map(); // rede -> quantas
function connectionAllowed(req) {
  if (/[?&]sid=/.test(req.url || '')) return true; // conexão que já existe
  const ip = ipOf(req);
  return conexoes.size < MAX_CONEXOES && (LOOPBACK_IPS.has(ip) || (conexoesRede.get(redeIp(ip)) || 0) < MAX_CONEXOES_REDE);
}
function watchEngine(engine) {
  engine.on('connection', (conn) => {
    const rede = redeIp(ipOf(conn.request));
    conexoes.add(conn);
    conexoesRede.set(rede, (conexoesRede.get(rede) || 0) + 1);
    limitarPacote(conn, PACOTE_VISITANTE);
    conn.on('upgrading', (transport) => limitarPacote(conn, conn.limitePacote, transport));
    conn.on('upgrade', () => limitarPacote(conn, conn.limitePacote));
    conn.once('close', () => {
      conexoes.delete(conn);
      const n = (conexoesRede.get(rede) || 1) - 1;
      if (n > 0) conexoesRede.set(rede, n); else conexoesRede.delete(rede);
    });
  });
}
watchEngine(io.engine);
setInterval(() => {
  const n = aliviar(conexoes);
  if (n) console.warn(`[memória] ${n} conexão(ões) lenta(s) demais encerrada(s).`);
}, 2000).unref();

// quando os arquivos do app mudam, avisa todo mundo que tem atualização
try {
  let t = null;
  fs.watch(PUBLIC_DIR, { recursive: true }, () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const v = computeVersion();
      if (v !== APP_VERSION) {
        APP_VERSION = v;
        console.log(`[atualização] nova versão do app: ${v}. Avisando quem está online.`);
        io.emit('app:version', { version: v });
      }
    }, 1500);
  });
} catch (err) { console.warn('[atualização] não foi possível observar a pasta public:', err.message); }

// ====================== ESTADO EM MEMÓRIA ======================
const presence = new Map();       // uid -> Set(socketId)
const idleUsers = new Set();      // ausentes automaticamente
const voiceRooms = new Map();     // channelId -> Map(socketId -> {uid, muted, deafened, streaming, streamId}); ligação privada usa o id da conversa
const cooldowns = new Map();
const loginAttempts = new Map();  // chave -> {fails, until}
const expiredTickets = new Map(); // ticket -> {uid, exp}
const globalRates = new Map();    // "u:id|evento" -> {start, count} — sobrevive a reconexões

// ====================== HELPERS ======================
const now = () => Date.now();
// só texto e número viram texto: um objeto malicioso faria String() estourar
const plain = (v) => (typeof v === 'string' ? v : ['number', 'boolean'].includes(typeof v) ? String(v) : '');
const str = (v, max = 200) => plain(v).slice(0, max * 4 + 100).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max);
// sem caracteres invisíveis nem os que invertem a leitura (serviam para imitar o nome de outra pessoa)
const cleanName = (v, max = 32) => {
  const n = str(v, max * 2).replace(store.HIDDEN_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max).toWellFormed();
  return /[^\s\u200c\u200d\ufe0f]/.test(n) ? n : '';
};
const parseId = (v) => { const m = /^#?\s*(\d{1,9})$/.exec(plain(v).trim()); return m ? String(Number(m[1])) : null; };
const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
function cooldown(key, ms) {
  const last = cooldowns.get(key) || 0;
  if (now() - last < ms) return false;
  cooldowns.set(key, now());
  return true;
}
// limite global por conta/IP: o mapa por socket era zerado ao reconectar
function globalRateOk(key, limitPer10s) {
  const t = now();
  const r = globalRates.get(key) || { start: t, count: 0 };
  if (t - r.start > 10000) { r.start = t; r.count = 0; }
  r.count++;
  globalRates.set(key, r);
  return r.count <= limitPer10s;
}
// só chaves de verdade do objeto: 'constructor' ou '__proto__' vindos do cliente não valem
const own = (obj, key) => (typeof key === 'string' && Object.hasOwn(obj, key) ? obj[key] : undefined);
// comparação de texto sem acento e sem diferença de maiúsculas
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// nomes que passariam por aviso do app ou pela equipe
const OFFICIAL_NAME = /^(sistema|nitegr|assistente|assistente(do|da|de)?nitegr|(equipe|suporte|staff|adm|admin|administracao|moderacao|dono)(do|da|de)?nitegr)$/;
const nameError = (uid, name) => (!isPlatformAdmin(uid) && OFFICIAL_NAME.test(fold(name).replace(/[^a-z0-9]/g, '')) ? 'Esse nome é reservado para a equipe do NiteGR.' : null);
const fmtNumBR = (n) => Number(n || 0).toLocaleString('pt-BR');
const msgId = () => `${now()}${crypto.randomBytes(3).toString('hex')}`;

// ====================== 2FA (TOTP — RFC 6238) ======================
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buffer) {
  let bits = '', out = '';
  for (const b of buffer) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function base32Decode(text) {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const c of clean) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function equalText(a, b) {
  const aa = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function verifyTotp(secret, input, window = 1) {
  const code = String(input || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(code) || !secret) return false;
  const key = base32Decode(secret);
  const step = Math.floor(Date.now() / 30000);
  for (let d = -window; d <= window; d++) {
    if (step + d < 0) continue;
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(step + d));
    const h = crypto.createHmac('sha1', key).update(buf).digest();
    const off = h[h.length - 1] & 15;
    const candidate = String((h.readUInt32BE(off) & 0x7fffffff) % 1000000).padStart(6, '0');
    if (equalText(candidate, code)) return true;
  }
  return false;
}
function issue2faCodes(u) {
  const codes = store.generateRecoveryCodes(8);
  u.totp.codes = codes.map(c => ({ hash: store.sha256(c.replace('-', '')), used: false }));
  return codes;
}
function use2faCode(u, input) {
  const code = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const entry = code && (u.totp?.codes || []).find(c => !c.used && c.hash === store.sha256(code));
  if (!entry) return false;
  entry.used = true;
  return true;
}

function grTier(u) {
  if (!u || !u.gr) return 'none';
  if (u.gr.lifetime) return u.gr.tier || 'plus';
  return u.gr.expiresAt > now() ? u.gr.tier : 'none';
}
const tierInfo = (u) => catalog.GR_TIERS[grTier(u)] || catalog.GR_TIERS.none;
const grantTierBonus = catalog.grantTierBonus;

// Ativação de GR usada tanto na compra com cristais quanto na aprovação de um Pix.
// O gr:buy continua com exatamente as mesmas validações, débito, bônus e mensagens de antes.
function activateGR(buyer, target, tier, { chargePoints = true } = {}) {
  const err = (error) => ({ ok: false, error });
  if (!tier || tier.id === 'none') return err('Plano inválido.');
  if (target.gr.lifetime) return err(target.id === buyer.id ? 'Você já tem GR vitalício.' : `${target.displayName} já tem GR vitalício.`);
  const current = grTier(target);
  const rank = Object.fromEntries(catalog.GR_TIER_ORDER.map((id, i) => [id, i]));
  if ((rank[current] ?? 0) > (rank[tier.id] ?? 0)) return err('Já existe um plano GR maior ativo. Ele precisa acabar antes.');
  if (chargePoints) {
    if (buyer.points < tier.price) return err(`Faltam ${(tier.price - buyer.points).toLocaleString('pt-BR')} cristais.`);
    buyer.points -= tier.price;
  }
  const start = current === 'none' ? now() : target.gr.expiresAt;
  const prevBonusTier = target.gr.bonusTier;
  target.gr = { tier: tier.id, expiresAt: start + catalog.GR_DURATION_MS, lifetime: false };
  // o marcador de bônus já concedido viaja com a assinatura: renovar o mesmo
  // plano não paga o bônus de cristais de novo (subir de plano paga o do novo)
  if (prevBonusTier) target.gr.bonusTier = prevBonusTier;
  const bonus = grantTierBonus(target, tier);
  if (bonus) emitToUser(target.id, 'app:notify', { text: `Você recebeu ${bonus.toLocaleString('pt-BR')} cristais de bônus do ${tier.name}!` });
  scheduleSave();
  pushMe(buyer.id); pushMe(target.id); pushProfile(target.id);
  if (target.id !== buyer.id) emitToUser(target.id, 'app:notify', { text: `${buyer.displayName} te deu ${tier.name} por 30 dias!` });
  const date = new Date(target.gr.expiresAt).toLocaleDateString('pt-BR');
  const text = target.id === buyer.id
    ? `${tier.name} ativo até ${date}.${bonus ? ` +${bonus.toLocaleString('pt-BR')} cristais de bônus!` : ''}`
    : `Você deu ${tier.name} para ${target.displayName}.`;
  return { ok: true, text, bonus };
}

const levelFromXp = (xp) => Math.floor(Math.sqrt((xp || 0) / 40)) + 1;
const isOnline = (uid) => presence.has(uid) && presence.get(uid).size > 0;

function visibleStatus(u) {
  if (u.status === 'invisible') return 'offline';
  // o programa minimizado para economizar memória: a pessoa está no computador, mas não na conversa
  if (!isOnline(u.id)) return !espera.dormindo(u.id) ? 'offline' : u.status === 'online' ? 'idle' : u.status;
  if (u.status === 'online' && idleUsers.has(u.id)) return 'idle';
  return u.status;
}

// sem GR, o que é exclusivo dele não aparece; a escolha fica guardada e volta ao renovar
const SO_COM_GR = new Set(catalog.SHOP_ITEMS.filter(i => i.grOnly).map(i => i.id));
const soComGr = (id) => !!id && (SO_COM_GR.has(id) || db.shopItems.some(i => i.id === id && i.grOnly));
function equipados(u) {
  if (grTier(u) !== 'none' || !Object.values(u.equipped || {}).some(soComGr)) return u.equipped;
  return Object.fromEntries(Object.entries(u.equipped).map(([lugar, id]) => [lugar, soComGr(id) ? null : id]));
}

function publicProfile(u) {
  if (!u) return null;
  return {
    id: u.id,
    displayName: u.displayName,
    avatar: u.avatar || '',
    banner: u.banner || '',
    about: u.about || '',
    status: visibleStatus(u),
    customStatus: u.customStatus || '',
    richPresence: u.richPresence || null,
    equipped: equipados(u),
    gr: grTier(u),
    isCreator: !!u.isCreator,
    level: levelFromXp(u.xp),
    createdAt: u.apagada ? 0 : u.createdAt || 0,
    profileColors: tierInfo(u).customTheme ? u.profileColors : null,
    ...(u.apagada ? { apagada: true } : {})
  };
}

const systemProfile = () => ({ id: SYSTEM_ID, displayName: 'Sistema', avatar: '', banner: '', about: 'Mensagens automáticas do NiteGR.', status: 'online', customStatus: '', equipped: {}, gr: 'none', isCreator: false, level: 0, isSystem: true });

function allProfiles() {
  const map = { [SYSTEM_ID]: systemProfile() };
  for (const u of Object.values(db.users)) map[u.id] = publicProfile(u);
  return map;
}

// Ao entrar vão só as pessoas com quem a conta tem algo a ver. As outras o app pede quando
// precisa mostrar (profiles:get). App antigo, que não sabe pedir, continua recebendo todas.
function perfisDe(u) {
  const ids = new Set([u.id, ...platformAdmins(), ...u.friends, ...u.incoming, ...u.outgoing, ...u.blocked, ...u.dms]);
  const autores = (id) => { for (const m of (db.messages[id] || []).slice(-PAGE)) { ids.add(m.authorId); if (m.replyTo) ids.add(m.replyTo.authorId); } };
  for (const g of db.groups) if (g.members.includes(u.id)) { g.members.forEach(m => ids.add(m)); autores(g.id); }
  for (const s of db.servers) {
    if (!s.members[u.id] || s.bans.includes(u.id)) continue;
    // no servidor de suporte está todo mundo: dele vai só quem tem cargo e quem escreveu há pouco
    for (const [m, cargos] of Object.entries(s.members)) if (s.id !== 'srv-geral' || cargos.length > 1) ids.add(m);
    for (const c of s.channels) if (c.type !== 'voice' && canViewChannel(s, c, u.id)) autores(c.id);
  }
  for (const sala of Object.values(voiceStatesForUser(u.id))) for (const v of sala) ids.add(v.uid);
  const map = { [SYSTEM_ID]: systemProfile() };
  for (const id of ids) if (own(db.users, id)) map[id] = publicProfile(db.users[id]);
  return map;
}

// silêncios que ainda valem
const silenciosDe = (u) => Object.fromEntries(Object.entries(u.silenciados || {}).filter(([, ate]) => ate === 0 || ate > now()));

function privateUser(u) {
  return {
    ...publicProfile(u),
    status: u.status,
    points: u.points,
    xp: u.xp,
    inventory: u.inventory,
    sons: u.sons || [],
    friends: u.friends,
    incoming: u.incoming,
    outgoing: u.outgoing,
    blocked: u.blocked,
    notes: u.notes,
    dms: u.dms,
    daily: u.daily,
    settings: u.settings,
    silenciados: silenciosDe(u),
    regras: u.regras || 0,
    profileColors: u.profileColors,
    grInfo: { tier: grTier(u), expiresAt: u.gr.expiresAt, lifetime: !!u.gr.lifetime },
    limits: tierInfo(u),
    fileLimitMB: fileLimitMB(u),
    isPlatformAdmin: isPlatformAdmin(u.id),
    isFixedAdmin: isFixedAdmin(u.id),
    globalMuteUntil: u.globalMuteUntil || 0,
    password: { mode: u.password?.mode || 'fixed', expiresAt: u.password?.expiresAt || 0 },
    recoveryCodesLeft: (u.recoveryCodes || []).filter(c => !c.used).length,
    totpEnabled: !!(u.totp && u.totp.enabled),
    totpCodesLeft: ((u.totp && u.totp.codes) || []).filter(c => !c.used).length,
    legacyUsername: u.legacyUsername || null
  };
}

// ---------------- ligação de aviso: o app "liga" para o dono (#1) quando algo quebra ----------------
// A fala é sempre um destes textos prontos. O detalhe técnico só aparece escrito,
// para ninguém conseguir colocar palavras na voz da ligação.
const LIGACOES = {
  banco: ['O banco não está gravando', 'Oi! Aqui é o NiteGR. O banco de dados não está conseguindo gravar. As mensagens novas podem se perder se o servidor fechar agora. Confira se o disco está cheio. Eu continuo tentando sozinho.', 10],
  integridade: ['O banco pode estar danificado', 'Oi! Aqui é o NiteGR. A conferência do banco de dados encontrou um problema. Baixe um backup no painel e confira o disco do servidor.', 720],
  servidor: ['Erro no servidor', 'Oi! Aqui é o NiteGR. Aconteceu um erro no servidor. Ele continua ligado, mas alguma função pode ter falhado. O detalhe está escrito na tela.', 10],
  cliente: ['O app falhou para alguém', 'Oi! Aqui é o NiteGR. O aplicativo deu erro na tela de uma pessoa. O detalhe está escrito na tela.', 60],
  ia: ['A IA completa parou', 'Oi! Aqui é o NiteGR. A IA completa do canal de dúvidas parou. Confira a chave e os créditos na Anthropic. Enquanto isso, a IA simples continua respondendo.', 720],
  teste: ['Ligação de teste', 'Oi! Aqui é o NiteGR. Isto é só um teste. Quando o app der algum erro, eu ligo assim para te contar.', 0]
};
const ultimaLigacao = {};
function avisarDono(tipo, detalhe = '') {
  try {
    const dono = db.users['1'], [titulo, fala, espera] = LIGACOES[tipo];
    if (!dono || (tipo !== 'teste' && db.meta.ligarNoErro === false)) return false;
    if (Date.now() - (ultimaLigacao[tipo] || 0) < espera * 60000) return false;
    ultimaLigacao[tipo] = Date.now();
    const texto = String(detalhe || '').split('\n')[0].slice(0, 200);
    if (isOnline('1')) emitToUser('1', 'app:ligacao', { titulo, fala, detalhe: texto, em: Date.now() });
    else { dono.notices.push({ id: msgId(), text: `Ligação perdida: ${titulo}.${texto ? '\n' + texto : ''}`, createdAt: now(), from: 'NiteGR' }); dono.notices = dono.notices.slice(-20); scheduleSave(); }
    return true;
  } catch (e) { console.error('[ligação]', e.message); return false; }
}
const emitToUser = (uid, event, payload) => io.to(`user:${uid}`).emit(event, payload);
function pushMe(uid) { const u = db.users[uid]; if (u) emitToUser(uid, 'me:update', privateUser(u)); }
// só quem entrou numa conta recebe: uma conexão anônima não acompanha quem está online
const emitToAll = (event, payload) => io.to('contas').emit(event, payload);
function pushProfile(uid) { const u = db.users[uid]; if (u) emitToAll('profile:update', publicProfile(u)); }

// Liga/desliga o painel ADM de alguém na hora (sem precisar sair e entrar)
function applyAdminChange(uid, byName = null) {
  const admin = isPlatformAdmin(uid);
  if (admin) emitToUser(uid, 'admin:pendencias', hoje.pendencias());
  for (const sid of presence.get(uid) || []) {
    const sock = io.sockets.sockets.get(sid);
    if (sock) admin ? sock.join('platform-admins') : sock.leave('platform-admins');
  }
  pushMe(uid);
  pushProfile(uid);
  const notice = { text: admin ? 'Você agora é ADM do NiteGR. A aba "ADM" (com o losango) apareceu na barra lateral.' : 'Você não é mais ADM do NiteGR.', from: byName || 'Equipe', createdAt: now() };
  if (isOnline(uid)) emitToUser(uid, 'app:notice', notice);
  else if (db.users[uid]) db.users[uid].notices.push(notice);
}

// ====================== BANIMENTOS DA PLATAFORMA ======================
const QUARANTINE_DIR = path.join(store.UPLOAD_DIR, 'quarentena');
if (!fs.existsSync(QUARANTINE_DIR)) fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', 'localhost', 'local', '']);

function banIsActive(b) { return b.active && (!b.expiresAt || b.expiresAt > now()); }

function activeBan({ uid, ip, device }) {
  const rede = ip && redeIp(ip);
  return db.platformBans.find(b => banIsActive(b) && (
    (b.account && uid && b.uid === uid) ||
    (b.ip && rede && redeIp(b.ip) === rede) ||
    (b.device && device && b.device === device)
  )) || null;
}

function banMessage(b) {
  const why = b.reason ? ` Motivo: ${b.reason}` : '';
  return b.expiresAt
    ? `Você está banido do NiteGR até ${new Date(b.expiresAt).toLocaleString('pt-BR')}.${why}`
    : `Você foi banido permanentemente do NiteGR.${why}`;
}
const banPublic = (b) => ({ message: banMessage(b), expiresAt: b.expiresAt, reason: b.reason, auto: !!b.auto });

// IPs e seriais de ADMs nunca entram num banimento (evita trancar a própria equipe)
function protectedIdentity(kind, value) {
  if (!value) return true;
  if (kind === 'ip' && LOOPBACK_IPS.has(value)) return true;
  return platformAdmins().some(a => db.users[a] && (kind === 'ip' ? db.users[a].ips.some(x => redeIp(x) === redeIp(value)) : db.users[a].devices.includes(value)));
}

function kickBanned(ban) {
  if (ban.account && ban.uid) for (const [k, s] of Object.entries(db.sessions)) if (s.uid === ban.uid) delete db.sessions[k];
  for (const sock of io.sockets.sockets.values()) {
    const d = sock.data;
    if ((ban.account && ban.uid && d.uid === ban.uid) || (ban.ip && d.ip && redeIp(d.ip) === redeIp(ban.ip)) || (ban.device && d.device === ban.device)) {
      sock.emit('auth:banned', banPublic(ban));
      setTimeout(() => sock.disconnect(true), 100);
    }
  }
}

function createPlatformBan({ uid = null, ip = null, device = null, scope = { account: true }, minutes = null, reason = '', byId, auto = false, flagId = null }) {
  const u = uid ? db.users[uid] : null;
  if (scope.ip && !ip && u) ip = u.ips[0] || null;
  if (scope.device && !device && u) device = u.devices[0] || null;
  if (ip && protectedIdentity('ip', ip)) ip = null;
  if (device && protectedIdentity('device', device)) device = null;
  const ban = {
    id: store.newId('ban'), uid: u ? u.id : null, account: !!(scope.account && u),
    ip: scope.ip ? ip : null, device: scope.device ? device : null,
    reason: str(reason, 200), byId, auto, flagId, createdAt: now(),
    expiresAt: minutes ? now() + minutes * 60000 : null, active: true
  };
  db.platformBans.unshift(ban);
  db.platformBans = db.platformBans.slice(0, 2000);
  kickBanned(ban);
  scheduleSave();
  return ban;
}

// ---------------- o que espera a equipe (tela "Hoje") e pedidos de quem não consegue entrar ----------------
const hoje = criarHoje({
  db, now, online: isOnline, nomeDoPlano: (id) => catalog.GR_TIERS[id]?.name || id,
  emitir: (evento, dados) => io.to('platform-admins').emit(evento, dados)
});
setInterval(hoje.mudou, 60000).unref(); // os bloqueios de imagem saem da conta depois de 24 h
// texto pronto, sem nada escrito por quem enviou: aparece como aviso no computador da equipe
const novidadeAdm = (tipo, texto, menos) => io.to('platform-admins').except(`user:${menos}`).emit('admin:novidade', { tipo, texto });
const visitante = criarVisitante({
  db, now, newId: store.newId, guardar: guardarPedido, ehAdm: isPlatformAdmin,
  avisar: (t, novo) => { scheduleSave(); io.to('platform-admins').emit('support:changed', { ticket: visitante.paraEquipe(t), novo }); hoje.mudou(); }
});
function guardarPedido(t) {
  db.tickets.unshift(t);
  // guarda os abertos; só os encerrados mais antigos saem quando passa de 2000
  while (db.tickets.length > 2000) {
    const i = db.tickets.findLastIndex(x => ['feito', 'recusado'].includes(x.status));
    if (i < 0) break;
    db.tickets.splice(i, 1);
  }
}

function adminLog(actorId, action, targetId = null) {
  db.adminLog.unshift({ id: msgId(), actorId, action: str(action, 240), targetId, createdAt: now() });
  db.adminLog = db.adminLog.slice(0, 1000);
}

// Moderação automática: retorna null se a imagem passou, ou a resposta de erro.
// source pode ser um Buffer (avatar/banner/ícone) ou o caminho de um arquivo (anexo).
async function checkImage(u, source, { kind = 'imagem', file = null, mime = 'image/jpeg' } = {}) {
  if (isPlatformAdmin(u.id)) return null;
  const r = await moderation.scanImage(source, db.meta.automod);
  if (r.verdict === 'ok') return null;
  const flag = {
    id: store.newId('flag'), uid: u.id, verdict: r.verdict, kind, mime, action: r.action,
    scores: { sexual: r.scores?.sexual ?? null, gore: r.scores?.gore ?? null }, createdAt: now(), banId: null
  };
  const quarantine = path.join(QUARANTINE_DIR, flag.id);
  try {
    if (Buffer.isBuffer(source)) fs.writeFileSync(quarantine, source);
    else if (source) fs.copyFileSync(source, quarantine);
  } catch (err) { console.error('[moderação] não foi possível guardar a evidência:', err.message); }
  if (file) fs.unlink(file, () => {});
  db.flags.unshift(flag);
  db.flags = db.flags.slice(0, 500);
  hoje.mudou();
  const what = r.verdict === 'sexual' ? 'conteúdo sexual' : 'violência gráfica (gore)';
  for (const a of platformAdmins()) emitToUser(a, 'admin:flag', { text: `Moderação automática bloqueou ${what} de ${u.displayName} #${u.id}.` });
  if (r.action === 'ban') {
    const ban = createPlatformBan({ uid: u.id, scope: { account: true, device: true }, reason: `Moderação automática: ${what}`, byId: 'auto', auto: true, flagId: flag.id });
    flag.banId = ban.id;
    adminLog('auto', `Baniu ${u.displayName} #${u.id} automaticamente (${what})`, u.id);
    scheduleSave();
    return { error: `Imagem bloqueada pela moderação automática (${what}). Sua conta foi banida.`, banned: true };
  }
  adminLog('auto', `Bloqueou uma imagem de ${u.displayName} #${u.id} (${what})`, u.id);
  scheduleSave();
  return { error: `Imagem bloqueada pela moderação automática (${what}).` };
}

// ====================== ANEXOS SEM USO E CONTAS APAGADAS ======================
const limpeza = limpezaDeAnexos.criar(db, { gravar: () => flushNow('anexos'), salvarDepois: scheduleSave });
const soltarAnexos = (mensagens) => limpeza.soltar((mensagens || []).flatMap(m => [m.attachments, m.content?.includes('/uploads/') ? m.content : '']));
const conta = saidaDeConta.criar(db, {
  equipe: isPlatformAdmin, limpeza,
  usuario: (req) => { const u = userFromBearer(req); return u && !activeBan({ uid: u.id, ip: ipOf(req) }) ? u : null; },
  marcar: (canal, id) => persist.markMessage(canal, id),
  gravar: () => flushNow('conta apagada'),
  avisar(uid, { pessoas, servidores, grupos, apagou }) {
    for (const [k, t] of expiredTickets) if (t.uid === uid) expiredTickets.delete(k);
    pushProfile(uid);
    if (apagou) emitToAll('messages:purged', { uid });
    for (const id of pessoas) pushMe(id);
    for (const srv of servidores) { addAudit(srv, uid, 'Saiu do servidor'); srv.auditLog[0].actorName = saidaDeConta.NOME; pushServer(srv); }
    for (const g of grupos) {
      for (const id of g.members) emitToUser(id, 'groups:update', db.groups.filter(x => x.members.includes(id)));
      systemMessage(resolveChannel(g.id), 'Uma pessoa apagou a conta e saiu do grupo.');
    }
  }
});

// ====================== CATÁLOGO DA LOJA (itens fixos + itens criados pelos ADMs) ======================
function allItems() {
  const hidden = new Set(db.meta.hiddenItems);
  return [
    ...catalog.SHOP_ITEMS.map(i => ({ ...i, builtIn: true, hidden: hidden.has(i.id) })),
    ...db.shopItems.map(i => ({ ...i, builtIn: false }))
  ];
}
const findItem = (id) => allItems().find(i => i.id === id) || null;
// ---------- Pix: dados do recebedor e preços (editáveis pelo #1 no painel) ----------
const PIX_ACTIVE = ['awaiting_payment', 'under_review'];
function pixConfig() {
  const c = db.meta.pix || {};
  const prices = {};
  for (const id of catalog.GR_TIER_ORDER) if (id !== 'none') prices[id] = Number(c.prices?.[id]) || catalog.GR_TIERS[id].priceBRL;
  return { name: c.name || pix.MERCHANT_NAME, city: c.city || pix.MERCHANT_CITY, key: pix.PIX_KEY, prices };
}
function grTiersView() {
  const { prices } = pixConfig();
  return Object.fromEntries(Object.entries(catalog.GR_TIERS).map(([id, t]) => [id, prices[id] ? { ...t, priceBRL: prices[id] } : t]));
}
function pixPayloadFor(order) {
  const { name, city } = pixConfig();
  return pix.buildPayload({ name, city, amount: order.amount, txid: order.txid });
}
// Códigos gerados por versões antigas saíam fora do padrão do Banco Central e nenhum banco
// aceitava: refaz o código dos pedidos que ainda podem ser pagos, com o mesmo valor.
function repairPixOrders() {
  let n = 0;
  for (const o of db.meta.pixOrders) {
    if (![...PIX_ACTIVE, 'expired'].includes(o.status) || (pix.validTxid(o.txid) && String(o.payload).includes(pix.GUI))) continue;
    try { o.txid = pix.makeTxid(o.tier); o.payload = pixPayloadFor(o); n++; } catch (e) { console.error(`[pix] pedido ${o.id}: ${e.message}`); }
  }
  if (n) console.log(`[pix] ${n} código(s) de pagamento antigo(s) refeito(s) no padrão do Banco Central.`);
}
// guarda todos os pedidos em aberto e os 1000 encerrados mais recentes
function trimPixOrders() {
  // os cancelados contam à parte: criar e cancelar em série não pode apagar pedido pago
  let done = 0, cancelled = 0;
  db.meta.pixOrders = db.meta.pixOrders.filter(o => PIX_ACTIVE.includes(o.status) || (o.status === 'cancelled' ? ++cancelled <= 200 : ++done <= 1000));
}
repairPixOrders();

function shopPayload() {
  const items = allItems();
  const feat = catalog.featuredItems();
  return {
    items, bundles: catalog.BUNDLES, categories: catalog.CATEGORIES, rarities: catalog.RARITIES,
    featured: { ...feat, items: feat.items.filter(id => !items.find(i => i.id === id)?.hidden) }, grTiers: grTiersView()
  };
}
const pushCatalog = () => emitToAll('shop:catalog', shopPayload());

// ====================== SERVIDORES / PERMISSÕES ======================
const findServer = (id) => db.servers.find(s => s.id === id);
const roleIndex = (srv, rid) => srv.roles.findIndex(r => r.id === rid);

function getPerms(srv, uid) {
  if (!srv || !uid) return new Set();
  if (srv.ownerId === uid) return new Set(ALL_PERMISSIONS);
  const mine = srv.members[uid];
  if (!mine) return new Set();
  const perms = new Set();
  for (const r of srv.roles) if (r.id === 'role-everyone' || mine.includes(r.id)) r.permissions.forEach(p => perms.add(p));
  return perms.has('ADMINISTRATOR') ? new Set(ALL_PERMISSIONS) : perms;
}
const hasPerm = (srv, uid, perm) => getPerms(srv, uid).has(perm);
function topRolePos(srv, uid) {
  if (srv.ownerId === uid) return Infinity;
  let top = 0;
  for (const rid of (srv.members[uid] || [])) top = Math.max(top, roleIndex(srv, rid));
  return top;
}
// hierarquia: só age sobre quem está abaixo (antes um moderador podia expulsar o admin)
function outranks(srv, actor, target) {
  if (target === srv.ownerId || actor === target) return false;
  return topRolePos(srv, actor) > topRolePos(srv, target);
}
function canManageRole(srv, uid, roleId) {
  if (roleId === 'role-everyone') return hasPerm(srv, uid, 'ADMINISTRATOR');
  const idx = roleIndex(srv, roleId);
  return idx >= 0 && hasPerm(srv, uid, 'MANAGE_ROLES') && topRolePos(srv, uid) > idx;
}

function canViewChannel(srv, ch, uid) {
  if (!srv.members[uid]) return false;
  if (!ch.isPrivate) return true;
  if (hasPerm(srv, uid, 'ADMINISTRATOR')) return true;
  const mine = srv.members[uid] || [];
  return (ch.allowedRoles || []).some(r => mine.includes(r));
}

// entradas e saídas contam à parte: num servidor movimentado elas não empurram os banimentos para fora
const ehEntrada = (a) => /^(Entrou no|Saiu do) servidor$/.test(a.action);
function recortar(lista, pessoas, acoes) {
  return lista.filter(a => (ehEntrada(a) ? pessoas-- : acoes--) > 0);
}

const isTimedOut = (srv, uid) => (srv.timeouts?.[uid] || 0) > now();

function serverView(srv, uid) {
  const perms = getPerms(srv, uid);
  const admin = perms.has('ADMINISTRATOR');
  const mod = admin || perms.has('BAN_MEMBERS') || perms.has('KICK_MEMBERS');
  return {
    id: srv.id,
    name: srv.name,
    icon: srv.icon || '',
    ownerId: srv.ownerId,
    roles: srv.roles,
    members: srv.members,
    timeouts: srv.timeouts,
    channels: srv.channels.filter(ch => canViewChannel(srv, ch, uid)),
    myPerms: Array.from(perms),
    bans: perms.has('BAN_MEMBERS') ? srv.bans : [],
    auditLog: (admin || perms.has('MANAGE_SERVER')) ? recortar(srv.auditLog, 30, 90) : [],
    invites: (perms.has('MANAGE_SERVER') || perms.has('CREATE_INVITE')) ? srv.invites : [],
    reports: mod ? db.reports.filter(r => r.serverId === srv.id && r.targetId !== uid).slice(0, 80) : [] // quem é alvo não vê quem denunciou
  };
}

const serversFor = (uid) => db.servers.filter(s => s.members[uid] && !s.bans.includes(uid)).map(s => serverView(s, uid));

function syncServerRooms(uid) {
  for (const sid of (presence.get(uid) || [])) {
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    for (const srv of db.servers) {
      const room = `server:${srv.id}`;
      if (srv.members[uid] && !sock.rooms.has(room)) sock.join(room);
      if (!srv.members[uid] && sock.rooms.has(room)) sock.leave(room);
    }
    for (const room of [...sock.rooms]) {
      if (room.startsWith('server:') && !findServer(room.slice(7))) sock.leave(room);
      // perdeu o acesso ao canal: para de receber "digitando" e sai da chamada
      if (room.startsWith('channel:') && !canRead(uid, resolveChannel(room.slice(8)))) sock.leave(room);
      if (room.startsWith('voice:')) {
        const ctx = resolveChannel(room.slice(6));
        if (ctx?.kind === 'server' && !canViewChannel(ctx.srv, ctx.ch, uid)) leaveVoice(sock);
      }
    }
  }
}

function pushServer(srv, extraUids = []) {
  const uids = new Set([...Object.keys(srv.members), ...extraUids]);
  const exists = db.servers.includes(srv);
  for (const uid of uids) {
    if (!isOnline(uid)) continue;
    if (exists && srv.members[uid]) emitToUser(uid, 'server:update', serverView(srv, uid));
    else emitToUser(uid, 'server:removed', { serverId: srv.id });
    syncServerRooms(uid);
  }
}

// Conta nova no servidor principal: a lista inteira vai para todo mundo, então junta as
// entradas próximas num envio só (cem pessoas chegando juntas não viram cem envios).
const SERVIDOR_GRANDE = 50; // acima disto, quem entra ou sai recebe na hora e os outros no envio juntado
const lateServers = new Map();
function pushServerLater(srv) {
  if (lateServers.has(srv.id)) return;
  lateServers.set(srv.id, setTimeout(() => { lateServers.delete(srv.id); const s = findServer(srv.id); if (s) pushServer(s); }, 3000));
}

function addAudit(srv, actorId, action) {
  srv.auditLog.unshift({ id: msgId(), actorId, actorName: db.users[actorId]?.displayName || 'Sistema', action: str(action, 200), createdAt: now() });
  srv.auditLog = recortar(srv.auditLog, 80, 300);
}

// o servidor de suporte não conta: todo mundo está nele
const sharesServer = (a, b) => db.servers.some(s => s.id !== 'srv-geral' && s.members[a] && s.members[b]);

function addMember(srv, uid) {
  if (srv.members[uid]) return false;
  srv.members[uid] = ['role-everyone'];
  if (db.users[uid]) for (const c of srv.channels) leituraDe(db.users[uid]).canais[c.id] = now(); // o que é de antes de entrar não conta como novo
  return true;
}

// ====================== CANAIS ======================
function resolveChannel(channelId) {
  const id = str(channelId, 120);
  if (id.startsWith('dm:')) {
    const parts = id.split(':').slice(1);
    if (parts.length !== 2 || !parts.every(p => own(db.users, p)) || parts[0] === parts[1]) return null;
    if ([...parts].sort((a, b) => a - b).join(':') !== parts.join(':')) return null;
    return { kind: 'dm', id, members: parts };
  }
  if (id.startsWith('gdm-')) {
    const g = db.groups.find(x => x.id === id);
    return g ? { kind: 'group', id, group: g, members: g.members } : null;
  }
  for (const srv of db.servers) {
    const ch = srv.channels.find(c => c.id === id);
    if (ch) return { kind: 'server', id, srv, ch };
  }
  return null;
}

function canRead(uid, ctx) {
  if (!ctx) return false;
  if (ctx.kind === 'server') return ctx.ch.type !== 'voice' && canViewChannel(ctx.srv, ctx.ch, uid);
  return ctx.members.includes(uid);
}

const TICKET_KINDS = ['duvida', 'ajuda', 'reclamacao', 'ideia'];
const TICKET_STATUS = ['novo', 'analisando', 'feito', 'recusado'];

// Quem ainda não é amigo só escreve se a outra pessoa deixa gente dos mesmos servidores falar com ela,
// ou se ela já escreveu nesta conversa. A própria mensagem não abre a porta.
const SEM_AMIZADE = 'Vocês ainda não são amigos. Mande um pedido de amizade para conversar.';
function podeFalar(uid, other, channelId) {
  if (isPlatformAdmin(uid) || db.users[uid].friends.includes(other)) return true;
  if (db.users[other].settings?.quemFala !== 'amigos' && sharesServer(uid, other)) return true;
  return (db.messages[channelId] || []).some(m => m.authorId === other && !m.isSystem);
}
// o app usa a marca para oferecer o pedido de amizade no lugar de só mostrar o erro
const recusa = (error) => ({ ok: false, error, ...(error === SEM_AMIZADE && { precisaAmizade: true }) });

function writeError(uid, ctx) {
  if (!canRead(uid, ctx)) return 'Você não tem acesso a este canal.';
  const mu = db.users[uid]?.globalMuteUntil || 0;
  if (mu > now()) return `Você foi silenciado pela equipe do NiteGR até ${new Date(mu).toLocaleString('pt-BR')}.`;
  if (ctx.kind === 'server') {
    if (!hasPerm(ctx.srv, uid, 'SEND_MESSAGES')) return 'Sem permissão para enviar mensagens aqui.';
    if (ctx.srv.id === 'srv-geral' && !db.users[uid]?.regras && !isPlatformAdmin(uid)) return 'Leia e aceite as regras no canal regras para poder escrever aqui.';
    if (isTimedOut(ctx.srv, uid)) return 'Você está de castigo neste servidor e não pode enviar mensagens agora.';
    if (ctx.ch.type === 'announcement' && !hasPerm(ctx.srv, uid, 'MANAGE_CHANNELS')) return 'Só a moderação pode postar em canais de anúncio.';
  }
  if (ctx.kind === 'dm') {
    const other = ctx.members.find(m => m !== uid);
    const me = db.users[uid], them = db.users[other];
    if (them.apagada) return 'Esta conta foi apagada. Você ainda pode ler a conversa.';
    if (me.blocked.includes(other)) return 'Você bloqueou esta pessoa. Desbloqueie para conversar.';
    if (them.blocked.includes(uid)) return 'Não é possível enviar mensagens para esta pessoa.';
    if (!podeFalar(uid, other, ctx.id)) return SEM_AMIZADE;
  }
  return null;
}

// reagir, votar e fixar: não exige aceitar as regras, mas quem está de castigo, silenciado ou bloqueado não pode
function interactError(uid, ctx) {
  if ((db.users[uid]?.globalMuteUntil || 0) > now()) return 'Você foi silenciado pela equipe do NiteGR.';
  if (ctx.kind === 'server' && isTimedOut(ctx.srv, uid)) return 'Você está de castigo neste servidor.';
  if (ctx.kind === 'dm') return writeError(uid, ctx);
  return null;
}

// Uma conta sozinha não pode encher a memória do servidor. Os limites ficam bem acima de
// uma conversa rápida: 600 mensagens em 10 minutos, 10 mil por dia.
function textQuota(uid, chars) {
  if (isPlatformAdmin(uid)) return null;
  const MIN10 = 600000, DIA = 86400000;
  return cota(`msg:${uid}`, 600, MIN10) && cota(`msgdia:${uid}`, 10000, DIA) && cota(`texto:${uid}`, 400000, MIN10, chars) && cota(`textodia:${uid}`, 5e6, DIA, chars)
    ? null : 'Você enviou mensagens demais. Espere alguns minutos.';
}

function recipientsOf(ctx) {
  if (ctx.kind === 'server') return Object.keys(ctx.srv.members).filter(uid => canViewChannel(ctx.srv, ctx.ch, uid));
  return ctx.members;
}

function deliver(ctx, event, payload) {
  if (event === 'message:new') espera.chegouMensagem();
  if (ctx.kind === 'server' && !ctx.ch.isPrivate) io.to(`server:${ctx.srv.id}`).emit(event, payload);
  else for (const uid of recipientsOf(ctx)) emitToUser(uid, event, payload);
}

function systemMessage(ctx, content) {
  if (!ctx) return;
  const msg = { id: msgId(), channelId: ctx.id, authorId: SYSTEM_ID, isSystem: true, content, attachments: [], reactions: {}, thread: [], createdAt: now() };
  if (!db.messages[ctx.id]) db.messages[ctx.id] = [];
  db.messages[ctx.id].push(msg);
  trimChannel(ctx.id);
  deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv?.id || null, message: msg });
}

// a equipe mexeu no pedido de alguém que está fora: fica um aviso só por pedido, o mais novo
function avisoDoPedido(t, texto) {
  const u = t.uid && contaViva(t.uid);
  if (!u || isOnline(t.uid)) return;
  u.notices = [...u.notices.filter(n => n.pedido !== t.id), { id: msgId(), text: texto, from: 'Equipe', createdAt: now(), pedido: t.id }].slice(-20);
}
const respondeuPedido = (t) => avisoDoPedido(t, `A equipe respondeu o seu pedido "${t.title}". Veja em Falar com a equipe.`);

// ---------- mural de ideias (server/ideias.js) ----------
const mural = criarMural({
  db: () => db, now, str, nome: cleanName, id: () => store.newId('ide'), espera: cooldown, salvar: scheduleSave, registrar: adminLog,
  adm: (uid) => isPlatformAdmin(uid),
  impedido(uid, { escrever = false, votar = false } = {}) {
    const main = findServer('srv-geral');
    if (!main?.members[uid]) return 'Você não faz parte do servidor de suporte.';
    if (!escrever && !votar) return null;
    if ((db.users[uid].globalMuteUntil || 0) > now()) return 'Você foi silenciado pela equipe do NiteGR.';
    if (isTimedOut(main, uid)) return 'Você está de castigo neste servidor.';
    return escrever && !db.users[uid].regras && !isPlatformAdmin(uid) ? 'Leia e aceite as regras do servidor de suporte para publicar uma ideia.' : null;
  },
  avisar(uid, text) {
    const u = db.users[uid];
    if (!u) return;
    if (isOnline(uid)) emitToUser(uid, 'app:notify', { text });
    else u.notices = [...u.notices, { id: msgId(), text, from: 'Mural de ideias', createdAt: now() }].slice(-20);
  },
  publicar(texto) { const ctx = resolveChannel('ch-anuncios'); if (ctx?.srv?.id === 'srv-geral') systemMessage(ctx, texto); },
  pedidoMudou(t) { respondeuPedido(t); scheduleSave(); (t.uid ? io.to(`user:${t.uid}`).to('platform-admins') : io.to('platform-admins')).emit('support:changed', { ticket: t, resposta: true }); },
  novidade: () => emitToAll('ideias:novidade', {})
});
// ---------- galeria de temas (server/temas.js) ----------
const galeria = criarTemas({
  db: () => db, now, str, nome: cleanName, id: () => store.newId('tem'), espera: cooldown, salvar: scheduleSave, registrar: adminLog,
  adm: (uid) => isPlatformAdmin(uid),
  impedido: (uid) => (db.users[uid].globalMuteUntil || 0) > now() ? 'Você foi silenciado pela equipe do NiteGR.' : null
});

const findMessage = (channelId, messageId) => (db.messages[channelId] || []).find(m => m.id === String(messageId)) || null;

function attachmentsFrom(uid, list) {
  const out = [];
  for (const a of (Array.isArray(list) ? list.slice(0, 10) : [])) {
    const id = str(a?.id, 40);
    const meta = db.uploads[id];
    if (!meta || meta.ownerId !== uid) continue;
    delete meta.semUso; // voltou a ser usado
    out.push({ id, name: meta.name, type: meta.mime, size: meta.size, isSpoiler: !!a.isSpoiler, isVoice: !!a.isVoice });
  }
  return out;
}

// ---------- até onde cada pessoa leu ----------
// Fica na conta: o que chegou com o app fechado aparece como novo ao abrir, em qualquer aparelho.
// "desde" vale para os canais sem registro; quem já usava o app começa com tudo lido.
function leituraDe(u) {
  if (!u.lidos) u.lidos = { desde: now(), canais: {} };
  return u.lidos;
}
function naoLidas(u, ctx, aPartir = 0) {
  const lidos = leituraDe(u), desde = Math.max(lidos.canais[ctx.id] || 0, lidos.desde, aPartir);
  const list = db.messages[ctx.id] || [];
  const r = { count: 0, mention: 0, direta: 0, primeira: null };
  for (let i = list.length - 1; i >= 0 && list[i].createdAt > desde && r.count < 500; i--) {
    const m = list[i];
    if ((m.authorId === u.id && !m.isBot && !m.isSystem) || u.blocked.includes(m.authorId)) continue;
    r.count++;
    r.primeira = m.id;
    const direta = !!m.content?.includes(`<@${u.id}>`); // a única que aparece num canal silenciado
    if (direta) r.direta++;
    if (ctx.kind === 'dm' || m.replyTo?.authorId === u.id || direta || /(^|[^\w])@(everyone|here)\b/.test(m.content || '')) r.mention++;
  }
  return r;
}
function marcarLido(u, ctx, quando = Infinity) {
  const ultima = (db.messages[ctx.id] || []).at(-1), lidos = leituraDe(u);
  // sem mensagem nova não há o que gravar
  if (!ultima || ultima.createdAt <= Math.max(lidos.canais[ctx.id] || 0, lidos.desde)) return false;
  // a hora é a da mensagem, não a de agora: outra que chegue neste mesmo instante continua nova
  lidos.canais[ctx.id] = Math.max(lidos.canais[ctx.id] || 0, Math.min(quando, ultima.createdAt));
  if (Object.keys(lidos.canais).length > 400) for (const id of Object.keys(lidos.canais)) if (!db.messages[id]) delete lidos.canais[id];
  scheduleSave();
  return true;
}
function todasNaoLidas(u, aPartir = 0) {
  const ids = [
    ...db.servers.filter(s => s.members[u.id] && !s.bans.includes(u.id)).flatMap(s => s.channels.map(c => c.id)),
    ...db.groups.filter(g => g.members.includes(u.id)).map(g => g.id),
    ...u.dms.map(o => 'dm:' + [u.id, o].sort((a, b) => a - b).join(':'))
  ];
  const out = [];
  for (const id of ids) {
    if (!db.messages[id]?.length) continue;
    const ctx = resolveChannel(id);
    if (aPartir && db.messages[id].at(-1).createdAt <= aPartir) continue;
    if (!canRead(u.id, ctx)) continue;
    const r = naoLidas(u, ctx, aPartir);
    if (r.count) out.push({ channelId: id, count: r.count, mention: r.mention, direta: r.direta, serverId: ctx.srv?.id || null });
  }
  return out;
}

// Figurinha: a mensagem guarda só a marca; nome que não existe é recusado
const MARCA_FIGURINHA = /^\[figurinha:([^\]\n]*)\]$/;
const ehFigurinha = (texto) => catalog.FIGURINHAS.includes(MARCA_FIGURINHA.exec(texto || '')?.[1]);
const figurinhaRuim = (texto) => MARCA_FIGURINHA.test(texto) && !ehFigurinha(texto);

function trimChannel(channelId) {
  const list = db.messages[channelId];
  // folga de 200: sem ela, todo envio num canal cheio recortaria a lista inteira
  if (list && list.length > 5200) db.messages[channelId] = list.slice(-5000);
}

// ====================== CARTÕES NA CONVERSA ======================
// combinados e jogos: a mensagem guarda o cartão, o módulo guarda as regras
const servicosDoCartao = {
  db, resolveChannel, canRead, canViewChannel, hasPerm, interactError, findMessage, cleanName, systemMessage, emitToUser, isOnline,
  mudou(ctx, msg) {
    persist.markMessage(ctx.id, msg.id);
    scheduleSave();
    deliver(ctx, 'message:updated', { channelId: ctx.id, message: msg });
  }
};
const combinados = criarCombinados(servicosDoCartao);
const jogos = criarJogos(servicosDoCartao);
const pergunta = require('./server/pergunta')({ db, now, cleanName, salvar: scheduleSave, emitir: emitToUser });

// ---------- bots dos servidores (server/bots.js) ----------
const bots = criarBots({
  ...servicosDoCartao, findServer, canManageRole, cota, cooldown, msgId, ehAdm: isPlatformAdmin, salvar: scheduleSave, registrar: addAudit,
  nomeReservado: (nome) => !!nameError('', nome),
  entregar(ctx, msg) {
    (db.messages[ctx.id] ||= []).push(msg);
    trimChannel(ctx.id);
    scheduleSave();
    deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv.id, message: msg });
  },
  derrubar: (serverId) => botNamespace.in(`srv:${serverId}`).disconnectSockets(true),
  conectados: (serverId) => botNamespace.adapter.rooms.get(`srv:${serverId}`)?.size || 0
});
setInterval(() => bots.relogio(), 1000);

// ---------- assistente do suporte (server/ia.js) ----------
const ia = require('./server/ia')({
  chave: env('IA_CHAVE') || '', modelo: env('IA_MODELO') || 'claude-opus-5-6', porDia: Number(env('IA_POR_DIA')) >= 0 && env('IA_POR_DIA') ? Number(env('IA_POR_DIA')) : 100,
  meta: () => db.meta, now, salvar: scheduleSave, cota, avisar: avisarDono,
  planos: () => catalog.GR_TIER_ORDER.filter(t => t !== 'none').map(t => grTiersView()[t]).map(t => `- **${t.name}**: R$ ${t.priceBRL.toFixed(2).replace('.', ',')}. ${t.perks.slice(0, 3).join(', ')}.`).join('\n'),
  limites: () => catalog.GR_TIER_ORDER.map(t => catalog.GR_TIERS[t]).map(t => `${fmtLimit(t.uploadMB)} no ${t.name}`).join(', '),
  local: (mensagens) => perguntarNaPonte(mensagens), temLocal: () => pontesDaIA.size > 0, pesquisar: env('IA_PESQUISA') !== '0'
});
// computadores da equipe que emprestam o Ollama: o NiteGR.exe aberto recebe a pergunta e devolve a resposta
const pontesDaIA = new Set();
async function perguntarNaPonte(mensagens) {
  for (const sk of [...pontesDaIA].reverse()) {
    if (!sk.connected || !isPlatformAdmin(sk.data.uid)) { pontesDaIA.delete(sk); continue; }
    const r = await sk.timeout(60000).emitWithAck('ia:pergunta', { mensagens });
    if (r?.texto) return str(r.texto, 4000);
    throw new Error('o computador não respondeu');
  }
  return null;
}
const CANAIS_DA_IA = new Set(['ch-duvidas', 'ch-ajuda']);
const canalDaIA = (ctx) => ctx.kind === 'server' && ctx.srv.id === 'srv-geral' && !ctx.ch.isPrivate && ctx.ch.type === 'text' &&
  (CANAIS_DA_IA.has(ctx.ch.id) || (ctx.ch.id === 'ch-geral' && fold(ctx.ch.name).includes('duvida'))); // o "geral" de fábrica virou "dúvidas"
const iaOcupada = new Set(), iaFila = new Map(); // uid => a última mensagem que chegou enquanto ela respondia

// publica a resposta do Assistente; devolve false se o canal ou a pergunta já não existe
function publicarDaIA(ctx, me, msg, content) {
  const atual = resolveChannel(ctx.id);
  if (!content || !atual || !canRead(me.id, atual) || !findMessage(ctx.id, msg.id)) return false;
  const resposta = { id: msgId(), channelId: ctx.id, authorId: SYSTEM_ID, botName: ia.NOME, isBot: true, isIA: true, content,
    replyTo: ctx.group?.ia ? null : { id: msg.id, authorId: me.id, content: str(msg.content, 120) }, attachments: [], reactions: {}, thread: [], createdAt: now() };
  db.messages[ctx.id].push(resposta);
  trimChannel(ctx.id);
  scheduleSave();
  deliver(atual, 'message:new', { channelId: ctx.id, serverId: atual.srv?.id || null, message: resposta });
  return true;
}
const FALA_DA_FIGURINHA = { oi: 'oi', risada: 'kkk', triste: 'estou triste', amor: 'gosto de você' };
const semMarca = (texto) => texto.replace(MARCA_FIGURINHA, (_, nome) => FALA_DA_FIGURINHA[nome] || `mandei uma figurinha de ${nome}`);

async function chamarIA(ctx, me, msg) {
  const original = msg.replyTo && findMessage(ctx.id, msg.replyTo.id), particular = !!ctx.group?.ia, duvidas = canalDaIA(ctx);
  // foto ou áudio sem texto: ela diz que não vê nem ouve, em vez de ficar calada
  if (particular && !msg.content && !msg.poll && msg.attachments?.length) {
    if (cooldown(`ia-anexo:${me.id}`, 5000)) publicarDaIA(ctx, me, msg, msg.attachments.every(a => a.isVoice)
      ? 'Ainda não consigo ouvir áudio. Escreve para mim?' : 'Ainda não consigo ver fotos nem arquivos. Me conta em texto o que é?');
    return;
  }
  const comGente = duvidas && (db.messages[ctx.id] || []).slice(-15).some(m => !m.isBot && !m.isSystem && m.authorId !== me.id && m.createdAt > now() - 180000);
  if (msg.poll || msg.combinado || msg.jogo || !ia.deveResponder({ conteudo: msg.content, respondeuA: msg.replyTo ? (original?.isIA ? 'ia' : 'pessoa') : '', particular, duvidas, comGente })) return;
  if (iaOcupada.has(me.id) || iaOcupada.size >= 20) { if (iaOcupada.has(me.id)) iaFila.set(me.id, [ctx.id, msg]); return; }
  // vai só a conversa desta pessoa com a IA, na última meia hora: sem nomes, números de conta nem mensagens dos outros
  const conversa = (db.messages[ctx.id] || []).slice(-60).filter(m => m.createdAt > now() - (particular ? 86400000 : 1800000) && m.content && m.createdAt <= msg.createdAt &&
    (m.id === msg.id || (m.isIA && (particular || m.replyTo?.authorId === me.id))
      || (m.authorId === me.id && !m.isBot && !m.isSystem && (particular || (db.messages[ctx.id] || []).some(r => r.isIA && r.replyTo?.id === m.id))))).slice(particular ? -13 : -7);
  while (conversa[0]?.isIA) conversa.shift();
  const historico = conversa.map(m => ({ role: m.isIA ? 'assistant' : 'user', content: str(semMarca(m.content), 2000).replace(/<@&?\d+>/g, '@alguém') }));
  const digitando = (on) => io.to(`channel:${ctx.id}`).emit('typing', { channelId: ctx.id, uid: SYSTEM_ID, on });
  iaOcupada.add(me.id);
  digitando(true);
  const pulso = setInterval(() => digitando(true), 4000);
  try {
    const [content] = await Promise.all([ia.responder(me.id, historico, { chamada: !!original?.isIA, particular }), new Promise(r => setTimeout(r, 900))]);
    if (!publicarDaIA(ctx, me, msg, content)) digitando(false);
  } finally {
    clearInterval(pulso); iaOcupada.delete(me.id);
    const [canal, espera] = iaFila.get(me.id) || [];
    iaFila.delete(me.id);
    const seguinte = canal && resolveChannel(canal);
    if (seguinte && canRead(me.id, seguinte)) chamarIA(seguinte, me, espera).catch(e => console.error('[ia]', e));
  }
}
setInterval(() => { try { combinados.avisar(); } catch (e) { console.error('[combinados]', e); } }, 15000);

// ====================== ECONOMIA ======================
function addPoints(u, base, reason) {
  const add = Math.round(base * tierInfo(u).multiplier);
  u.points = (u.points || 0) + add;
  emitToUser(u.id, 'wallet:update', { points: u.points, added: add, reason });
  return add;
}

function itemPrice(u, item) {
  let price = item.price;
  const feat = catalog.featuredItems();
  if (feat.items.includes(item.id)) price = Math.round(price * (1 - feat.discount));
  return Math.round(price * (1 - tierInfo(u).discount));
}

function bundlePrice(u, bundle) {
  const total = bundle.items.filter(i => !u.inventory.includes(i)).map(findItem).filter(Boolean).reduce((a, i) => a + i.price, 0);
  return Math.round(total * (1 - bundle.discount) * (1 - tierInfo(u).discount));
}

let diaDaLoja = catalog.featuredItems().day; // vira o dia, mudam os destaques e os preços
const todayKey = () => new Date().toISOString().slice(0, 10);

setInterval(() => {
  let changed = false;
  // +20 cristais por minuto online (com multiplicador do GR); quem está ausente não ganha
  for (const uid of presence.keys()) {
    const u = db.users[uid];
    if (!u || idleUsers.has(uid)) continue;
    addPoints(u, 20, 'online');
    changed = true;
  }
  for (const srv of db.servers) {
    for (const [uid, until] of Object.entries(srv.timeouts || {})) {
      if (until <= now()) { delete srv.timeouts[uid]; changed = true; pushServer(srv); }
    }
  }
  for (const u of Object.values(db.users)) {
    if (!u.gr.lifetime && u.gr.tier !== 'none' && u.gr.expiresAt <= now()) {
      u.gr = { tier: 'none', expiresAt: 0, lifetime: false };
      changed = true;
      pushMe(u.id); pushProfile(u.id);
      emitToUser(u.id, 'app:notify', { text: 'Seu GR expirou. Renove na aba GR quando quiser.' });
    }
  }
  for (const [k, s] of Object.entries(db.sessions)) if (s.expiresAt < now()) { delete db.sessions[k]; changed = true; }
  for (const [k, t] of expiredTickets) if (t.exp < now()) expiredTickets.delete(k);
  const dia = catalog.featuredItems().day;
  if (dia !== diaDaLoja) { diaDaLoja = dia; pushCatalog(); }
  if (changed) scheduleSave();
}, 60000);

// ====================== VOZ ======================
const telaDoIphone = require('./server/tela').criar({ io, voiceRooms, iceServersFor, emitToUser: (...a) => emitToUser(...a), broadcastVoice: (c) => broadcastVoice(c), ...(process.env.NITEGR_QUEDA_S ? { prazoVolta: Number(process.env.NITEGR_QUEDA_S) * 1000 } : {}) });
// O plano da pessoa cobre a qualidade pedida?
function qualidadeCabe(me, q) {
  const lim = tierInfo(me).stream || {};
  const h = Number(q.height), fps = Number(q.fps), br = Number(q.bitrate);
  return !((Number.isFinite(h) && h > (lim.maxHeight || 1080)) || (Number.isFinite(fps) && fps > (lim.maxFps || 30)) || (Number.isFinite(br) && br > (lim.maxBitrate || 6000000)));
}
function voiceStateList(channelId) {
  const room = voiceRooms.get(channelId);
  return room ? Array.from(room.entries()).map(([socketId, s]) => ({ socketId, uid: s.uid, muted: s.muted, deafened: s.deafened, streaming: s.streaming || telaDoIphone.aoVivo(s.uid, channelId), camera: !!s.cameraId })) : [];
}

function broadcastVoice(channelId) {
  const ctx = resolveChannel(channelId);
  if (ctx) deliver(ctx, 'voice:state', { channelId, serverId: ctx.srv?.id || null, users: voiceStateList(channelId) });
  telaDoIphone.salaMudou(channelId);
}

// caiu = a conexão se perdeu (ou o aparelho está voltando): numa ligação privada isso não desliga na hora
function leaveVoice(socket, { caiu = false } = {}) {
  for (const [channelId, room] of voiceRooms) {
    if (!room.has(socket.id)) continue;
    room.delete(socket.id);
    if (!caiu) telaDoIphone.parar(socket.data.uid, channelId, 'saiu');
    socket.leave(`voice:${channelId}`);
    socket.to(`voice:${channelId}`).emit('voice:peer-left', { socketId: socket.id });
    // o som que a pessoa tocou para junto com ela
    if (!Array.from(room.values()).some(st => st.uid === socket.data.uid)) socket.to(`voice:${channelId}`).emit('voice:stop-sound', { uid: socket.data.uid });
    socket.emit('voice:left', { channelId });
    if (room.size === 0) voiceRooms.delete(channelId);
    broadcastVoice(channelId);
    const lig = channelId.startsWith('dm:') && ligacaoAtiva(channelId);
    if (lig) { if (caiu) esperarVolta(lig); else encerrarLigacao(lig, 'fim'); }
  }
}

// ---------- ligações privadas (entre dois amigos) ----------
// tocando -> ativa -> apagada. O som usa a mesma sala de voz dos servidores, com o id da conversa (dm:a:b).
// Os tempos só mudam nos testes.
const TOQUE_MS = (Number(process.env.NITEGR_TOQUE_S) || 30) * 1000;
const QUEDA_MS = (Number(process.env.NITEGR_QUEDA_S) || 25) * 1000;
const ligacoes = new Map();       // id -> {id, de, para, sidDe, canal, ativa, desde, timer}
const insistencia = new Map();    // "de>para" -> horários das ligações não atendidas
const ligacaoDe = (uid) => Array.from(ligacoes.values()).find(l => l.de === uid || l.para === uid) || null;
const ligacaoAtiva = (canal) => Array.from(ligacoes.values()).find(l => l.canal === canal && l.ativa) || null;
const ligacaoPublica = (l) => ({ id: l.id, de: l.de, para: l.para, canal: l.canal, restam: Math.max(0, l.ate - now()) });

// quietos: quem estava na ligação já sabe dela, então o aviso não conta como mensagem nova
function avisoDeLigacao(l, texto, quietos) {
  for (const [uid, outro] of [[l.de, l.para], [l.para, l.de]]) {
    const u = db.users[uid];
    if (u && u.dms[0] !== outro) { u.dms = [outro, ...u.dms.filter(x => x !== outro)].slice(0, 100); pushMe(uid); }
  }
  const ctx = resolveChannel(l.canal);
  const emDia = quietos.filter(uid => ctx && db.users[uid] && !naoLidas(db.users[uid], ctx).count);
  systemMessage(ctx, texto);
  for (const uid of emDia) if (marcarLido(db.users[uid], ctx)) emitToUser(uid, 'channel:read', { channelIds: [l.canal] });
  trimChannel(l.canal);
  scheduleSave();
}
function contarInsistencia(l) {
  const chave = `${l.de}>${l.para}`;
  insistencia.set(chave, [...(insistencia.get(chave) || []), now()].slice(-5));
}
function ligacaoPerdida(l) {
  contarInsistencia(l);
  avisoDeLigacao(l, `Ligação perdida de **${db.users[l.de]?.displayName || 'alguém'}**.`, [l.de]);
}

// motivo: fim, recusada, cancelada, sem-resposta, caiu
function encerrarLigacao(l, motivo) {
  if (!ligacoes.delete(l.id)) return;
  clearTimeout(l.timer);
  for (const sid of Array.from(voiceRooms.get(l.canal)?.keys() || [])) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
  for (const uid of [l.de, l.para]) emitToUser(uid, 'call:end', { id: l.id, motivo });
  if (l.desde) {
    const min = Math.round((now() - l.desde) / 60000);
    avisoDeLigacao(l, min < 1 ? 'Ligação encerrada. Durou menos de um minuto.' : min === 1 ? 'Ligação encerrada. Durou 1 minuto.' : `Ligação encerrada. Durou ${min} minutos.`, [l.de, l.para]);
  } else if (motivo === 'cancelada' || motivo === 'sem-resposta') ligacaoPerdida(l);
  else if (motivo === 'recusada') contarInsistencia(l);
}
// Quem caiu tem um tempo para voltar; se não voltar, a ligação acaba para os dois.
function esperarVolta(l) {
  clearTimeout(l.timer);
  l.timer = setTimeout(() => { if ((voiceRooms.get(l.canal)?.size || 0) < 2) encerrarLigacao(l, 'caiu'); }, QUEDA_MS);
}

// ---------- NiteGR.exe minimizado (server/espera.js) ----------
const sessaoDoPedido = (req) => db.sessions[store.sha256(String(req.headers.authorization || '').slice(7))];
const espera = criarEspera({
  db, now, cota, rede: (req) => redeIp(ipOf(req)), usuario: userFromBearer,
  banido: (req, u) => { const d = req.headers['x-nitegr-aparelho']; return !!activeBan({ uid: u.id, ip: ipOf(req), device: /^[a-z0-9-]{8,80}$/i.test(plain(d)) ? d : null }); },
  ligacaoChamando: (uid) => { const l = ligacaoDe(uid); return !!l && !l.ativa && l.para === uid; },
  naoLidas: todasNaoLidas,
  silenciada: (u, c) => { const s = silenciosDe(u); return c.channelId in s || (!!c.serverId && c.serverId in s); },
  aoMudar: (uid) => { if (!isOnline(uid)) pushProfile(uid); }, // com a página aberta, o estado visível não depende da espera
  // a sessão não vence enquanto o programa está aberto
  sessao: (req) => { const s = sessaoDoPedido(req); if (s && now() - s.lastSeen > 10 * 60000) { s.lastSeen = now(); s.expiresAt = now() + SESSION_TTL; scheduleSave(); } },
  ...(process.env.NITEGR_ESPERA_S ? { segura: Number(process.env.NITEGR_ESPERA_S) * 1000, folga: 1500 } : {}) // só nos testes
});

function voiceRoomOf(socketId) {
  for (const [channelId, room] of voiceRooms) if (room.has(socketId)) return { channelId, room };
  return null;
}

function voiceStatesForUser(uid) {
  const out = {};
  for (const channelId of voiceRooms.keys()) {
    const ctx = resolveChannel(channelId);
    if (ctx && (ctx.kind === 'server' ? canViewChannel(ctx.srv, ctx.ch, uid) : ctx.members.includes(uid))) out[channelId] = voiceStateList(channelId);
  }
  return out;
}

function removeFromServerVoice(srv, uid) {
  const ids = new Set(srv.channels.filter(c => c.type === 'voice').map(c => c.id));
  for (const [chId, room] of voiceRooms) {
    if (!ids.has(chId)) continue;
    for (const [sid, st] of Array.from(room)) {
      if (st.uid === uid) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
    }
  }
}

// ====================== BOTS (agora exigem token) ======================
const botToken = () => process.env.BOT_TOKEN || db.meta.botToken; // muda se um backup for restaurado
const botNamespace = io.of('/bots');
// a chave geral (BOT_TOKEN) fala em qualquer servidor; a que o dono cria na tela de bots, só no servidor dele
botNamespace.use((sock, next) => {
  const token = plain(sock.handshake.auth?.token);
  if (equalText(token, botToken())) { sock.join('todos'); return next(); }
  const srv = bots.servidorDoToken(token);
  if (!srv) return next(new Error('Token de bot inválido'));
  if ((botNamespace.adapter.rooms.get(`srv:${srv.id}`)?.size || 0) >= 5) return next(new Error('Este bot já está ligado em 5 lugares'));
  sock.data.serverId = srv.id;
  sock.join(`srv:${srv.id}`);
  next();
});
botNamespace.on('connection', (botSocket) => {
  const { serverId } = botSocket.data;
  if (serverId) {
    limitarPacote(botSocket.conn, 64 * 1024);
    botSocket.on('message:send', (payload, ack) => {
      try {
        const r = bots.falarPeloToken(serverId, plain(botSocket.handshake.auth?.botName), payload);
        if (typeof ack === 'function') ack(r);
      } catch (e) { console.error('[bot]', e); }
    });
    return;
  }
  const botName = cleanName(botSocket.handshake.auth?.botName || 'Bot', 24) || 'Bot';
  botSocket.on('message:send', (payload) => {
    try {
      if (!cooldown(`bot:${botSocket.id}`, 500)) return;
      const ctx = resolveChannel(payload?.channelId);
      if (!ctx || ctx.kind !== 'server' || ctx.ch.isPrivate || ctx.ch.type === 'voice') return;
      const content = str(payload?.content, 2000).trim().replace(/@(everyone|here)\b/g, '@\u200b$1');
      if (!content) return;
      const msg = { id: msgId(), channelId: ctx.id, authorId: SYSTEM_ID, botName, isBot: true, content, attachments: [], reactions: {}, thread: [], createdAt: now() };
      if (!db.messages[ctx.id]) db.messages[ctx.id] = [];
      db.messages[ctx.id].push(msg);
      trimChannel(ctx.id);
      scheduleSave();
      deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv.id, message: msg });
    } catch (e) { console.error('[bot]', e); }
  });
});

// ====================== SOCKETS ======================
io.on('connection', (socket) => {
  const ip = clientIp(socket.handshake.headers, socket.handshake.address, PROXY) || 'local';
  const rede = redeIp(ip);
  const ua = str(socket.handshake.headers['user-agent'], 200);
  // "serial" do aparelho: no app é derivado do ID da máquina; no navegador é um ID salvo localmente
  const device = /^[a-z0-9-]{8,80}$/i.test(plain(socket.handshake.auth?.device)) ? socket.handshake.auth.device : null;
  const shellVersion = str(socket.handshake.auth?.shell, 20) || null;
  socket.data.ip = ip;
  socket.data.device = device;
  const banCheck = (uid) => { const b = activeBan({ uid, ip, device }); return b ? { ok: false, error: banMessage(b), banned: banPublic(b) } : null; };
  const rate = new Map();
  const rateOk = (event, limitPer10s) => {
    const t = now();
    const r = rate.get(event) || { start: t, count: 0 };
    if (t - r.start > 10000) { r.start = t; r.count = 0; }
    r.count++;
    rate.set(event, r);
    return r.count <= limitPer10s;
  };

  // Todo evento passa por aqui: valida payload, exige login e captura erros
  // (na versão antiga um payload vazio derrubava o servidor inteiro).
  function on(event, handler, { auth = true, limit = 20, geral = Math.max(limit * 3, 30), flush = false, chave = null } = {}) {
    socket.on(event, async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (auth && !socket.data.uid) return reply({ ok: false, error: 'Entre na sua conta primeiro.' });
        if (!rateOk(event, limit)) return reply({ ok: false, error: 'Calma! Você está fazendo isso rápido demais.' });
        const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
        const me = socket.data.uid ? db.users[socket.data.uid] : null;
        if (auth && !me) return reply({ ok: false, error: 'Conta não encontrada.' });
        // ritmo global: reconectar não zera mais o limite (por conta logada ou por IP)
        const rateKey = auth ? `u:${me.id}:${event}` : (chave?.(data) || `ip:${rede}:${event}`);
        if (!globalRateOk(rateKey, geral)) return reply({ ok: false, error: 'Calma! Você está fazendo isso rápido demais.' });
        const res = await handler(data, me);
        if (flush && (res === undefined || res.ok !== false)) flushNow(event);
        reply(res === undefined ? { ok: true } : res);
      } catch (err) {
        // campo que não vira número nem texto ({"valueOf":1}): pedido torto, não erro do servidor
        if (err instanceof TypeError && /object to primitive/.test(err.message)) return reply({ ok: false, error: 'Dados inválidos.' });
        console.error(`[socket:${event}]`, err);
        avisarDono('servidor', `${event}: ${err.message}`);
        reply({ ok: false, error: 'Erro interno no servidor.' });
      }
    });
  }
  const fail = (error) => ({ ok: false, error });
  const ok = (extra = {}) => ({ ok: true, ...extra });

  // ---------------- AUTENTICAÇÃO ----------------
  function createSession(uid) {
    const token = crypto.randomBytes(32).toString('hex');
    // no máximo 40 sessões por conta: as paradas há mais tempo saem
    const mine = Object.entries(db.sessions).filter(([, s]) => s.uid === uid).sort((a, b) => b[1].lastSeen - a[1].lastSeen);
    for (const [k] of mine.slice(39)) delete db.sessions[k];
    conta.cancelar(uid); // voltou dentro do prazo: a conta não é mais apagada
    db.sessions[store.sha256(token)] = { uid, createdAt: now(), lastSeen: now(), expiresAt: now() + SESSION_TTL, device: ua, ip };
    return token;
  }

  function attach(uid, sessionKey, { todos = true } = {}) {
    if (socket.data.uid !== uid) {
      socket.data.uid = uid;
      socket.join([`user:${uid}`, 'contas']);
      limitarPacote(socket.conn, PACOTE_CONTA);
      // abas demais na mesma conta: a conexão mais antiga sai
      const abertas = [...(presence.get(uid) || [])];
      for (const sid of abertas.slice(0, Math.max(0, abertas.length + 1 - MAX_CONEXOES_CONTA))) io.sockets.sockets.get(sid)?.disconnect(true);
      if (!presence.has(uid)) presence.set(uid, new Set());
    }
    socket.data.sessionKey = sessionKey;
    const wasOnline = presence.get(uid).size > 0;
    presence.get(uid).add(socket.id);
    const main = findServer('srv-geral');
    if (main && !main.bans.includes(uid) && addMember(main, uid)) { addAudit(main, uid, 'Entrou no servidor'); bots.darCargo(main, uid); pushServerLater(main); bots.entrou(main, uid); }
    syncServerRooms(uid);
    if (!wasOnline) pushProfile(uid);
    const u = db.users[uid];
    u.lastSeen = now();
    u.ips = [ip, ...u.ips.filter(x => x !== ip)].slice(0, 10);
    if (device) u.devices = [device, ...u.devices.filter(x => x !== device)].slice(0, 10);
    if (isPlatformAdmin(uid)) socket.join('platform-admins');
    // o aviso de "novo acesso" não é para o aparelho que acabou de entrar: espera um dos outros
    const deOutro = (n) => !!n.exceto && n.exceto === (device || ip);
    const notices = u.notices.filter(n => !deOutro(n)).map(({ exceto, ...n }) => n);
    u.notices = u.notices.filter(deOutro);
    if (shellVersion && Number(shellVersion.split('.')[0]) < 4 && latestInstaller() && cooldown(`old-shell:${uid}`, 24 * 3600000)) {
      notices.push({ text: 'Saiu o NiteGR novo para Windows. Baixe em Configurações › Sobre. Seu app atual continua funcionando.', from: 'NiteGR', createdAt: now() });
    }
    scheduleSave();
    // quem abre o app enquanto alguém liga ainda pode atender
    setTimeout(() => { const l = ligacaoDe(uid); if (l && !l.ativa && l.para === uid && u.status !== 'dnd') socket.emit('call:incoming', ligacaoPublica(l)); }, 400);
    return {
      appVersion: APP_VERSION,
      release: VERSION,
      minShell: MIN_SHELL_VERSION,
      installer: latestInstaller() ? '/download' : null,
      installerHash: installerHash(),
      apps: appsParaBaixar(),
      iphoneApp: fs.existsSync(IPA) ? '/download/iphone' : null,
      announcement: db.meta.announcement,
      notices,
      me: privateUser(db.users[uid]),
      profiles: todos ? allProfiles() : perfisDe(u),
      servers: serversFor(uid),
      groups: db.groups.filter(g => g.members.includes(uid)),
      voiceStates: voiceStatesForUser(uid),
      naoLidas: todasNaoLidas(u),
      muralNovo: mural.temNovidade(u),
      shop: shopPayload(),
      permissions: ALL_PERMISSIONS,
      games: GAMES,
      fileLimitMB: fileLimitMB(u),
      voice: { iceServers: iceServersFor(u.id) },
      lembreteBackup: lembreteBackup(uid),
      pendencias: isPlatformAdmin(uid) ? hoje.pendencias() : null
    };
  }

  // "conta:" vale para a conta venha de onde vier; o resto conta por rede
  const attemptKey = (id) => (id.startsWith('conta:') ? id : `${rede}|${id}`);
  function checkLock(id) {
    const a = loginAttempts.get(attemptKey(id));
    return a && a.until > now() ? `Muitas tentativas. Tente de novo em ${Math.ceil((a.until - now()) / 60000)} min.` : null;
  }
  function registerFail(id, max = 5) {
    const k = attemptKey(id);
    const a = loginAttempts.get(k) || { fails: 0, until: 0 };
    a.fails++;
    if (a.fails >= max) { a.until = now() + 5 * 60000; a.fails = 0; }
    loginAttempts.set(k, a);
  }

  // senha pedida de novo dentro da conta: quem pegou o aparelho aberto não fica chutando
  function passwordError(u, pw) {
    const key = `conta:senha:${u.id}`, lock = checkLock(key);
    if (lock) return lock;
    if (store.verifyPassword(str(pw, 200), u.password?.hash)) { loginAttempts.delete(key); return null; }
    registerFail(key);
    return 'Senha atual incorreta.';
  }
  // o código de recuperação da conta também vale: sozinho ele já troca a senha em auth:recover
  function usarCodigoDaConta(u, code) {
    const limpo = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const entry = limpo && (u.recoveryCodes || []).find(c => !c.used && c.hash === store.sha256(limpo));
    if (entry) entry.used = true;
    return !!entry;
  }
  function totpError(u, code) {
    const key = `conta:2fa:${u.id}`, lock = checkLock(key);
    if (lock) return lock;
    if (verifyTotp(u.totp.secret, str(code, 20)) || use2faCode(u, str(code, 20)) || usarCodigoDaConta(u, str(code, 20))) { loginAttempts.delete(key); return null; }
    registerFail(key);
    return 'Código de verificação inválido.';
  }

  function passwordPolicy(pw) {
    if (typeof pw !== 'string' || pw.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
    if (pw.length > 128) return 'A senha pode ter no máximo 128 caracteres.';
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use letras e números na senha.';
    return null;
  }

  // senha fixa (escolhida) ou temporária (gerada, expira em 7 dias); nunca repete senhas antigas
  function setPassword(u, mode, newPassword) {
    let plain = newPassword;
    if (mode === 'temp') plain = store.generateTempPassword();
    else {
      const err = passwordPolicy(newPassword);
      if (err) return { error: err };
    }
    const history = [u.password?.hash, ...(u.password?.history || [])].filter(Boolean);
    if (history.some(h => store.verifyPassword(plain, h))) return { error: 'Escolha uma senha que você ainda não usou nesta conta.' };
    u.password = {
      hash: store.hashPassword(plain),
      mode: mode === 'temp' ? 'temp' : 'fixed',
      expiresAt: mode === 'temp' ? now() + TEMP_PASSWORD_TTL : 0,
      history: history.slice(0, 5),
      changedAt: now()
    };
    return { tempPassword: mode === 'temp' ? plain : null };
  }

  function issueRecoveryCodes(u) {
    const codes = store.generateRecoveryCodes(8);
    u.recoveryCodes = codes.map(c => ({ hash: store.sha256(c.replace('-', '')), used: false }));
    return codes;
  }

  // Os primeiros IDs são ADM. Com o banco vazio (primeira vez, ou disco apagado pela hospedagem)
  // o primeiro desconhecido a criar conta viraria dono. Com NITEGR_CHAVE_DONO definida, esses IDs
  // ficam guardados: só recebe um deles quem cria a conta usando a chave como senha.
  function reserveId(password) {
    let next = db.meta.nextUserId;
    if (!OWNER_KEY) return { id: String(next), next: next + 1 };
    if (equalText(plain(password), OWNER_KEY)) {
      const free = FIXED_ADMINS.find(x => /^\d{1,9}$/.test(x) && !db.users[x]);
      if (free) return { id: free, next };
    }
    while (isFixedAdmin(next) || db.users[next]) next++;
    return { id: String(next), next: next + 1 };
  }

  on('auth:register', (data) => {
    const banned = banCheck(null);
    if (banned) return banned;
    if (!cooldown(`register:${rede}`, 8000)) return fail('Aguarde alguns segundos antes de criar outra conta.');
    const displayName = cleanName(data.displayName);
    if (displayName.length < 2) return fail('Escolha um nome com pelo menos 2 caracteres.');
    const mode = data.passwordMode === 'temp' ? 'temp' : 'fixed';
    if (mode === 'fixed') { const err = passwordPolicy(data.password); if (err) { cooldowns.delete(`register:${rede}`); return fail(err); } }
    const { id, next } = reserveId(data.password);
    if (nameError(id, displayName)) { cooldowns.delete(`register:${rede}`); return fail(nameError(id, displayName)); }
    if (!LOOPBACK_IPS.has(ip) && !cota(`contas:${rede}`, 15, 3600000)) return fail('Muitas contas novas nesta rede. Tente de novo daqui a uma hora.');
    const nextBefore = db.meta.nextUserId;
    const u = { id, ...store.defaultUserFields(), displayName, createdAt: now(), isCreator: id === '1' };
    const pw = setPassword(u, mode, data.password);
    if (pw.error) { cooldowns.delete(`register:${rede}`); return fail(pw.error); }
    db.meta.nextUserId = next;
    if (u.isCreator) {
      u.gr = { tier: 'plus', expiresAt: 0, lifetime: true };
      u.inventory.push('badge-crown');
      u.equipped.badge = 'badge-crown';
      const main = findServer('srv-geral');
      if (main && !main.ownerId) { main.ownerId = id; main.members[id] = ['role-everyone', 'role-admin']; addAudit(main, id, 'Criou a comunidade'); }
    }
    const codes = issueRecoveryCodes(u);
    db.users[id] = u;
    const token = createSession(id);
    const tokenKey = store.sha256(token);
    // conta precisa estar no disco antes de o cliente receber o token: nada de conta "fantasma"
    if (!flushNow('auth:register')) {
      delete db.users[id];
      delete db.sessions[tokenKey];
      if (db.meta.nextUserId === next) db.meta.nextUserId = nextBefore;
      const main = findServer('srv-geral');
      if (main) {
        delete main.members[id];
        if (main.ownerId === id) main.ownerId = null;
        main.auditLog = (main.auditLog || []).filter(a => a.actorId !== id);
      }
      return fail('Não foi possível gravar sua conta agora. Tente de novo em instantes.');
    }
    emitToAll('profile:update', publicProfile(u));
    return ok({ id, token, tempPassword: pw.tempPassword, passwordExpiresAt: u.password.expiresAt, recoveryCodes: codes, isCreator: u.isCreator });
  }, { auth: false, limit: 5 });

  function findLoginUser(identifier) {
    const id = parseId(identifier);
    if (id && db.users[id]) return contaViva(id);
    const legacy = str(identifier, 60).trim().replace(/^@/, '').toLowerCase();
    return legacy ? Object.values(db.users).find(u => u.legacyUsername && u.legacyUsername.toLowerCase() === legacy) || null : null;
  }

  on('auth:login', (data) => {
    const u = findLoginUser(str(data.id, 60).trim());
    // a trava vale para a conta: "1", "#1" e "01" contam como a mesma tentativa
    const idText = u ? u.id : fold(str(data.id, 60).trim());
    // "*" soma os erros em contas diferentes: tentar a mesma senha em vários IDs também trava
    const loginKey = `id:${idText}`;
    const lock = checkLock(loginKey) || checkLock('*');
    if (lock) return fail(lock);
    if (!u || !store.verifyPassword(str(data.password, 200), u.password?.hash)) {
      registerFail(loginKey);
      registerFail('*', 40);
      return fail('Número ou senha incorretos.');
    }
    // 2FA: a senha sozinha não basta quando a conta tem verificação em duas etapas
    if (u.totp?.enabled) {
      if (!data.totp && !data.recoveryCode) return { ok: false, needsTotp: true, error: 'Esta conta usa verificação em duas etapas. Digite o código do app (ou um código de recuperação).' };
      const err = totpError(u, data.totp || data.recoveryCode);
      if (err) return fail(err);
    }
    // só zera os erros depois das duas etapas: zerar na senha deixava chutar o código sem limite
    loginAttempts.delete(attemptKey(loginKey));
    const novo = (device && !(u.devices || []).includes(device)) || (ip && !(u.ips || []).includes(ip));
    const banned = banCheck(u.id);
    if (banned) return banned;
    if (novo) {
      const onde = shellVersion ? `app ${shellVersion}` : 'navegador';
      const aviso = { id: msgId(), text: `Novo acesso à sua conta (${onde}, ${ip}). Se não foi você, troque a senha em Configurações › Conta e segurança.`, from: 'Segurança', createdAt: now() };
      if (isOnline(u.id)) emitToUser(u.id, 'app:notice', aviso); // esta conexão ainda não está na conta, então não recebe
      else u.notices = [...(u.notices || []), { ...aviso, exceto: device || ip }].slice(-20);
    }
    if (u.password.mode === 'temp' && u.password.expiresAt && u.password.expiresAt < now()) {
      const ticket = crypto.randomBytes(16).toString('hex');
      expiredTickets.set(ticket, { uid: u.id, exp: now() + 10 * 60000 });
      return ok({ passwordExpired: true, ticket, id: u.id });
    }
    scheduleSave();
    return ok({ token: createSession(u.id), id: u.id });
  }, { auth: false, limit: 10, flush: true });

  on('auth:change-expired', (data) => {
    const key = str(data.ticket, 64);
    const t = expiredTickets.get(key);
    if (!t || t.exp < now()) return fail('Este pedido expirou. Entre de novo.');
    const u = contaViva(t.uid);
    if (!u) return fail('Este pedido expirou. Entre de novo.');
    const banned = banCheck(u.id);
    if (banned) return banned;
    const pw = setPassword(u, data.mode === 'temp' ? 'temp' : 'fixed', data.newPassword);
    if (pw.error) return fail(pw.error);
    expiredTickets.delete(key);
    const token = createSession(u.id);
    scheduleSave();
    return ok({ token, id: u.id, tempPassword: pw.tempPassword, passwordExpiresAt: u.password.expiresAt });
  }, { auth: false, limit: 5, flush: true });

  on('auth:recover', (data) => {
    const idText = parseId(data.id) || str(data.id, 20);
    const lock = checkLock('rec:' + idText);
    if (lock) return fail(lock);
    const u = contaViva(idText);
    const code = str(data.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const entry = u && (u.recoveryCodes || []).find(c => !c.used && c.hash === store.sha256(code));
    { const banned = entry && banCheck(u.id); if (banned) return banned; }
    if (!entry) { registerFail('rec:' + idText); return fail('Número ou código de recuperação inválido.'); }
    const pw = setPassword(u, data.mode === 'temp' ? 'temp' : 'fixed', data.newPassword);
    if (pw.error) return fail(pw.error);
    entry.used = true;
    for (const [k, s] of Object.entries(db.sessions)) if (s.uid === u.id) delete db.sessions[k];
    for (const sid of (presence.get(u.id) || [])) { const s = io.sockets.sockets.get(sid); if (s) { s.emit('auth:revoked'); s.disconnect(true); } }
    const token = createSession(u.id);
    scheduleSave();
    return ok({ token, id: u.id, tempPassword: pw.tempPassword, passwordExpiresAt: u.password.expiresAt, codesLeft: u.recoveryCodes.filter(c => !c.used).length });
  }, { auth: false, limit: 5, flush: true });

  on('auth:resume', (data) => {
    const key = store.sha256(str(data.token, 100));
    const s = db.sessions[key];
    if (!s || s.expiresAt < now() || !db.users[s.uid]) { if (s) delete db.sessions[key]; return fail('Sua sessão expirou. Entre novamente.'); }
    if (socket.data.uid && socket.data.uid !== s.uid) return fail('Esta conexão já está em uso por outra conta.');
    const banned = banCheck(s.uid);
    if (banned) return banned;
    s.lastSeen = now();
    s.shell = shellVersion;
    s.expiresAt = now() + SESSION_TTL;
    s.device = ua;
    return ok(attach(s.uid, key, { todos: data.perfis !== 'aos-poucos' }));
  }, { auth: false, limit: 10,
    // depois de um reinício a rede inteira volta junta: sessão que existe conta sozinha, a inventada conta por rede
    chave: (data) => { const k = store.sha256(str(data.token, 100)); return Object.hasOwn(db.sessions, k) ? `s:${k}:auth:resume` : null; } });

  on('auth:logout', () => {
    if (socket.data.sessionKey) delete db.sessions[socket.data.sessionKey];
    scheduleSave();
    kickRevokedSockets(socket.data.uid, socket.id); // outras abas com a mesma sessão
    setTimeout(() => socket.disconnect(true), 50);
  });

  // ---------------- SEGURANÇA ----------------
  on('security:change-password', (data, me) => {
    const wrong = passwordError(me, data.current);
    if (wrong) return fail(wrong);
    const pw = setPassword(me, data.mode === 'temp' ? 'temp' : 'fixed', data.newPassword);
    if (pw.error) return fail(pw.error);
    if (data.logoutOthers) {
      for (const [k, s] of Object.entries(db.sessions)) if (s.uid === me.id && k !== socket.data.sessionKey) delete db.sessions[k];
      kickRevokedSockets(me.id);
    }
    scheduleSave();
    pushMe(me.id);
    return ok({ tempPassword: pw.tempPassword, passwordExpiresAt: me.password.expiresAt });
  }, { limit: 5, flush: true });

  on('security:recovery-codes', (data, me) => {
    const wrong = passwordError(me, data.current);
    if (wrong) return fail(wrong);
    const codes = issueRecoveryCodes(me);
    scheduleSave();
    pushMe(me.id);
    return ok({ codes });
  }, { limit: 5, flush: true });

  // ---------------- 2FA ----------------
  on('security:totp-start', (data, me) => {
    if (me.totp?.enabled) return fail('A verificação em duas etapas já está ativada.');
    const secret = base32Encode(crypto.randomBytes(20)); // nunca reaproveita a chave de antes
    me.totp = { secret, enabled: false, codes: [] };
    scheduleSave();
    return ok({
      secret,
      uri: `otpauth://totp/NiteGR%3A${encodeURIComponent(me.id)}?secret=${secret}&issuer=NiteGR&algorithm=SHA1&digits=6&period=30`
    });
  }, { limit: 5, flush: true });

  on('security:totp-enable', (data, me) => {
    if (me.totp?.enabled) return fail('A verificação já está ativada.');
    if (!me.totp?.secret) return fail('Comece a configuração primeiro.');
    if (!verifyTotp(me.totp.secret, data.code)) return fail('Código incorreto. Confira a hora do aparelho e tente de novo.');
    me.totp.enabled = true;
    const codes = issue2faCodes(me);
    scheduleSave(); pushMe(me.id);
    return ok({ codes });
  }, { limit: 5, flush: true });

  on('security:totp-disable', (data, me) => {
    if (!me.totp?.enabled) return fail('A verificação não está ativada.');
    const wrong = passwordError(me, data.password) || totpError(me, data.code);
    if (wrong) return fail(wrong);
    me.totp = { secret: '', enabled: false, codes: [] };
    scheduleSave(); pushMe(me.id);
    return ok({ text: 'Verificação em duas etapas desativada.' });
  }, { limit: 5, flush: true });

  on('security:totp-codes', (data, me) => {
    if (!me.totp?.enabled) return fail('Ative a verificação em duas etapas primeiro.');
    const wrong = passwordError(me, data.password) || totpError(me, data.code);
    if (wrong) return fail(wrong);
    const codes = issue2faCodes(me);
    scheduleSave();
    return ok({ codes });
  }, { limit: 5, flush: true });

  on('security:sessions', (data, me) => ok({
    sessions: Object.entries(db.sessions).filter(([, s]) => s.uid === me.id).map(([k, s]) => ({
      id: k.slice(0, 12), device: s.device, ip: s.ip, createdAt: s.createdAt, lastSeen: s.lastSeen, current: k === socket.data.sessionKey
    })).sort((a, b) => b.lastSeen - a.lastSeen)
  }));

  function kickRevokedSockets(uid, except = null) {
    for (const sid of Array.from(presence.get(uid) || [])) {
      if (sid === except) continue;
      const sock = io.sockets.sockets.get(sid);
      if (sock && !db.sessions[sock.data.sessionKey]) { sock.emit('auth:revoked'); sock.disconnect(true); }
    }
  }

  on('security:revoke', (data, me) => {
    const target = str(data.id, 20);
    if (!target) return fail('Sessão inválida.');
    for (const [k, s] of Object.entries(db.sessions)) {
      if (s.uid !== me.id || k === socket.data.sessionKey) continue;
      if (target === 'all' || k.startsWith(target)) delete db.sessions[k];
    }
    kickRevokedSockets(me.id);
    scheduleSave();
  });

  on('account:delete', (data, me) => {
    const no = conta.impedimento(me) || passwordError(me, data.password) || (me.totp?.enabled ? totpError(me, data.totp) : null);
    if (no) return fail(no);
    const apagarEm = conta.pedir(me, data.apagarMensagens);
    kickRevokedSockets(me.id, socket.id);
    setTimeout(() => socket.disconnect(true), 300); // depois de a resposta sair
    return ok({ apagarEm });
  }, { limit: 5, flush: true });

  // ---------------- PERFIL ----------------
  // confere tudo antes de gravar: uma imagem recusada não pode deixar metade da mudança feita
  on('profile:update', async (data, me) => {
    let nome = null;
    if (data.displayName !== undefined) {
      nome = cleanName(data.displayName);
      if (nome.length < 2) return fail('O nome precisa ter pelo menos 2 caracteres.');
      if (nome !== me.displayName && nameError(me.id, nome)) return fail(nameError(me.id, nome));
    }
    const imagens = [];
    for (const field of ['avatar', 'banner']) {
      if (data[field] === undefined || data[field] === null) continue;
      if (data[field] === '') { imagens.push({ field, url: '' }); continue; }
      const parsed = store.dataUrlToBuffer(data[field]);
      if (!parsed) return fail('Imagem inválida. Use PNG, JPG, GIF ou WEBP.');
      if (parsed.mime === 'image/gif' && !tierInfo(me).animatedAvatar) return fail('Avatar e banner animados são um benefício do GR.');
      if (parsed.buffer.length > 2.5 * 1024 * 1024) return fail('Imagem muito grande (máx. 2,5 MB).');
      const blocked = await checkImage(me, parsed.buffer, { kind: field, mime: parsed.mime });
      if (blocked) return { ok: false, ...blocked };
      imagens.push({ field, parsed });
    }
    // a conferência das imagens demora: a conta pode ter sido apagada e o nome pode ter deixado de valer nesse tempo
    if (!contaViva(me.id)) return fail('Conta não encontrada.');
    if (nome && nome !== me.displayName && nameError(me.id, nome)) return fail(nameError(me.id, nome));
    for (const i of imagens) {
      if (!i.parsed) continue;
      const saved = saveImage(me, i.parsed, i.field);
      if (saved.error) { limpeza.soltar(...imagens.map(x => x.url)); return fail(saved.error); }
      i.url = saved.url;
    }

    if (nome) me.displayName = nome;
    if (data.about !== undefined) me.about = str(data.about, 190);
    if (data.status !== undefined && STATUSES.includes(data.status)) me.status = data.status;
    if (data.customStatus !== undefined) me.customStatus = str(data.customStatus, 60).trim();
    if (data.richPresence !== undefined) {
      const game = str(data.richPresence?.game, 40).trim();
      me.richPresence = game ? { game, startedAt: me.richPresence?.game === game ? me.richPresence.startedAt : now() } : null;
    }
    if (data.friendRequests !== undefined && ['everyone', 'mutual', 'none'].includes(data.friendRequests)) me.settings.friendRequests = data.friendRequests;
    if (data.quemFala !== undefined && ['amigos', 'servidores'].includes(data.quemFala)) me.settings.quemFala = data.quemFala;
    if (data.imagensDeFora !== undefined) me.settings.imagensDeFora = !!data.imagensDeFora;
    if (data.profileColors !== undefined) {
      if (data.profileColors === null) me.profileColors = null;
      else if (tierInfo(me).customTheme && Array.isArray(data.profileColors) && data.profileColors.length === 2 && data.profileColors.every(isHex)) me.profileColors = data.profileColors;
    }
    const imagensDeAntes = imagens.map(i => me[i.field]);
    for (const i of imagens) me[i.field] = i.url;
    limpeza.soltar(...imagensDeAntes);
    scheduleSave();
    pushMe(me.id);
    pushProfile(me.id);
  }, { limit: 10, geral: 12 });

  on('presence:idle', (data, me) => {
    const before = idleUsers.has(me.id);
    if (data.idle) idleUsers.add(me.id); else idleUsers.delete(me.id);
    if (before !== idleUsers.has(me.id)) pushProfile(me.id);
  }, { geral: 20 });

  on('user:note', (data, me) => {
    const t = parseId(data.targetId);
    if (!t || !contaViva(t)) return fail('Usuário não encontrado.');
    const note = str(data.note, 200).trim();
    if (note) me.notes[t] = note; else delete me.notes[t];
    scheduleSave();
    pushMe(me.id);
  });

  on('daily:claim', (data, me) => {
    const today = todayKey();
    if (me.daily.last === today) return fail('Você já pegou a recompensa de hoje. Volte amanhã!');
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    me.daily.streak = me.daily.last === yesterday ? Math.min((me.daily.streak || 0) + 1, 7) : 1;
    me.daily.last = today;
    const t = tierInfo(me);
    const base = (300 + (me.daily.streak - 1) * 120) * t.dailyMultiplier / t.multiplier;
    const added = addPoints(me, base, 'daily');
    scheduleSave();
    pushMe(me.id);
    return ok({ added, streak: me.daily.streak });
  }, { limit: 5, flush: true });

  // perfis que não vieram ao entrar
  on('profiles:get', (data) => {
    const profiles = {};
    for (const id of Array.isArray(data.ids) ? data.ids.slice(0, 500) : []) if (own(db.users, id)) profiles[id] = publicProfile(db.users[id]);
    return ok({ profiles });
  }, { limit: 30 });

  // silenciar um servidor, canal, conversa ou grupo: 1 h, 8 h, 0 = até ligar de novo, null = voltar a avisar
  on('mute:set', (data, me) => {
    const alvo = str(data.alvo, 120), srv = findServer(alvo);
    if (srv ? !srv.members[me.id] : !canRead(me.id, resolveChannel(alvo))) return fail('Conversa não encontrada.');
    if (![60, 480, 0, null].includes(data.minutos)) return fail('Tempo inválido.');
    const atuais = silenciosDe(me);
    delete atuais[alvo];
    if (data.minutos !== null) {
      if (Object.keys(atuais).length >= 200) return fail('Você já silenciou 200 conversas. Ligue os avisos de alguma antes.');
      atuais[alvo] = data.minutos ? now() + data.minutos * 60000 : 0;
    }
    me.silenciados = atuais;
    scheduleSave();
    pushMe(me.id);
  });

  // ---------------- AMIGOS (por ID) ----------------
  on('friends:lookup', (data, me) => {
    const id = parseId(data.id);
    if (!id || !contaViva(id)) return fail('Nenhuma conta com esse número.');
    if (id === me.id) return fail('Esse é o seu próprio número.');
    return ok({ profile: publicProfile(db.users[id]) });
  }, { limit: 30 });

  function acceptFriend(me, fromId) {
    const other = db.users[fromId];
    if (!other || !me.incoming.includes(fromId)) return fail('Pedido não encontrado.');
    me.incoming = me.incoming.filter(x => x !== fromId);
    other.outgoing = other.outgoing.filter(x => x !== me.id);
    if (!me.friends.includes(fromId)) me.friends.push(fromId);
    if (!other.friends.includes(me.id)) other.friends.push(me.id);
    scheduleSave();
    pushMe(me.id); pushMe(fromId);
    emitToUser(fromId, 'app:notify', { text: `${me.displayName} aceitou seu pedido de amizade.` });
    return ok({ text: `Agora você e ${other.displayName} são amigos.` });
  }

  on('friends:request', (data, me) => {
    const id = parseId(data.id);
    const target = id && contaViva(id);
    if (!target) return fail('Nenhuma conta com esse número.');
    if (id === me.id) return fail('Você não pode adicionar a si mesmo.');
    if (me.friends.includes(id)) return fail('Vocês já são amigos.');
    if (me.blocked.includes(id)) return fail('Desbloqueie esta pessoa antes de enviar um pedido.');
    if (target.blocked.includes(me.id)) return fail('Não foi possível enviar o pedido.');
    if (me.incoming.includes(id)) return acceptFriend(me, id); // ela já tinha pedido: vira amizade
    if (target.settings.friendRequests === 'none') return fail('Esta pessoa não está aceitando pedidos de amizade.');
    if (target.settings.friendRequests === 'mutual' && !sharesServer(me.id, id)) return fail('Esta pessoa só aceita pedidos de quem está em um servidor em comum.');
    if (me.outgoing.includes(id)) return fail('Pedido já enviado. Aguarde a resposta.');
    if (me.outgoing.length >= 100) return fail('Você tem pedidos pendentes demais.');
    if (!cooldown(`pedido:${me.id}:${id}`, 30000)) return fail('Espere um pouco para pedir de novo a esta pessoa.');
    if (!cota(`pedidos:${me.id}`, 20, 86400000)) return fail('Você já mandou 20 pedidos hoje. Tente de novo amanhã.');
    me.outgoing.push(id);
    target.incoming.push(me.id);
    scheduleSave();
    pushMe(me.id); pushMe(id);
    emitToUser(id, 'friends:incoming', { fromId: me.id });
    return ok({ text: `Pedido enviado para ${target.displayName} #${id}.` });
  }, { limit: 10 });

  on('friends:accept', (data, me) => acceptFriend(me, parseId(data.id)));

  on('friends:decline', (data, me) => {
    const id = parseId(data.id);
    me.incoming = me.incoming.filter(x => x !== id);
    if (db.users[id]) db.users[id].outgoing = db.users[id].outgoing.filter(x => x !== me.id);
    scheduleSave(); pushMe(me.id); if (db.users[id]) pushMe(id);
  });

  on('friends:cancel', (data, me) => {
    const id = parseId(data.id);
    me.outgoing = me.outgoing.filter(x => x !== id);
    if (db.users[id]) db.users[id].incoming = db.users[id].incoming.filter(x => x !== me.id);
    scheduleSave(); pushMe(me.id); if (db.users[id]) pushMe(id);
  });

  on('friends:remove', (data, me) => {
    const id = parseId(data.id);
    me.friends = me.friends.filter(x => x !== id);
    if (db.users[id]) db.users[id].friends = db.users[id].friends.filter(x => x !== me.id);
    scheduleSave(); pushMe(me.id); if (db.users[id]) pushMe(id);
  });

  on('user:block', (data, me) => {
    const id = parseId(data.id);
    if (!id || !db.users[id] || id === me.id) return fail('Usuário inválido.');
    const other = db.users[id];
    if (me.blocked.includes(id)) {
      me.blocked = me.blocked.filter(x => x !== id);
    } else {
      me.blocked.push(id);
      me.friends = me.friends.filter(x => x !== id);
      other.friends = other.friends.filter(x => x !== me.id);
      me.incoming = me.incoming.filter(x => x !== id);
      me.outgoing = me.outgoing.filter(x => x !== id);
      other.incoming = other.incoming.filter(x => x !== me.id);
      other.outgoing = other.outgoing.filter(x => x !== me.id);
      pushMe(id);
      const lig = ligacaoDe(me.id);
      if (lig && [lig.de, lig.para].includes(id)) encerrarLigacao(lig, 'fim');
    }
    scheduleSave();
    pushMe(me.id);
  });

  // ---------------- DMs E GRUPOS ----------------
  on('dm:open', (data, me) => {
    const id = parseId(data.id);
    if (!id || !db.users[id] || id === me.id) return fail('Usuário inválido.');
    const channelId = 'dm:' + [me.id, id].sort((a, b) => a - b).join(':');
    const err = writeError(me.id, resolveChannel(channelId));
    if (err && !(db.messages[channelId] || []).length) return recusa(err);
    if (!me.dms.includes(id)) { me.dms.unshift(id); scheduleSave(); pushMe(me.id); }
    return ok({ channelId });
  });

  on('dm:close', (data, me) => {
    const id = parseId(data.id);
    me.dms = me.dms.filter(x => x !== id);
    // sem isto o número de não lidas ficaria aceso numa conversa que não aparece mais
    const ctx = id && resolveChannel('dm:' + [me.id, id].sort((a, b) => a - b).join(':'));
    if (ctx) { marcarLido(me, ctx); emitToUser(me.id, 'channel:read', { channelIds: [ctx.id] }); }
    scheduleSave(); pushMe(me.id);
  });

  const pushGroups = (uids) => { for (const uid of uids) emitToUser(uid, 'groups:update', db.groups.filter(g => g.members.includes(uid))); };

  on('group:create', (data, me) => {
    const name = cleanName(data.name, 40);
    if (!name) return fail('Dê um nome ao grupo.');
    const members = Array.from(new Set((Array.isArray(data.members) ? data.members : []).map(parseId)))
      .filter(id => id && me.friends.includes(id)).slice(0, 9);
    if (!members.length) return fail('Escolha pelo menos um amigo.');
    if (db.groups.filter(g => g.ownerId === me.id).length >= 50) return fail('Você já tem 50 grupos. Saia de algum para criar outro.');
    const group = { id: store.newId('gdm'), name, ownerId: me.id, members: [me.id, ...members], createdAt: now() };
    db.groups.push(group);
    scheduleSave();
    pushGroups(group.members);
    systemMessage(resolveChannel(group.id), `**${me.displayName}** criou o grupo.`);
    return ok({ groupId: group.id });
  }, { limit: 5 });

  // conversa particular com o Assistente: um grupo de uma pessoa só, com a marca "ia"
  on('ia:abrir', (data, me) => {
    let g = db.groups.find(x => x.ia && x.members[0] === me.id);
    if (!g) {
      g = { id: store.newId('gdm'), name: ia.NOME, ownerId: me.id, members: [me.id], ia: true, createdAt: now() };
      db.groups.push(g);
      scheduleSave();
      pushGroups(g.members);
    }
    return ok({ groupId: g.id });
  }, { limit: 10 });

  // o NiteGR.exe de alguém da equipe empresta (ou para de emprestar) o Ollama do computador
  on('ia:ponte', (data, me) => {
    if (!isPlatformAdmin(me.id)) return fail('Só a equipe pode ligar a IA do computador.');
    if (data.ligada) pontesDaIA.add(socket); else pontesDaIA.delete(socket);
    return ok({ modo: ia.modo() });
  }, { limit: 10 });
  socket.on('disconnect', () => pontesDaIA.delete(socket));

  on('group:leave', (data, me) => {
    const g = db.groups.find(x => x.id === str(data.groupId, 60));
    if (!g || !g.members.includes(me.id)) return fail('Grupo não encontrado.');
    const before = [...g.members];
    g.members = g.members.filter(x => x !== me.id);
    if (!g.members.length) { db.groups = db.groups.filter(x => x !== g); soltarAnexos(db.messages[g.id]); delete db.messages[g.id]; }
    else {
      if (g.ownerId === me.id) g.ownerId = g.members[0];
      systemMessage(resolveChannel(g.id), `**${me.displayName}** saiu do grupo.`);
    }
    scheduleSave();
    pushGroups(before);
    syncServerRooms(me.id);
  });

  on('group:add', (data, me) => {
    const g = db.groups.find(x => x.id === str(data.groupId, 60));
    const id = parseId(data.id);
    if (!g || g.ia || !g.members.includes(me.id)) return fail('Grupo não encontrado.');
    if (!id || !me.friends.includes(id)) return fail('Você só pode adicionar amigos.');
    if (g.members.includes(id)) return fail('Essa pessoa já está no grupo.');
    if (g.members.length >= 10) return fail('Grupos têm no máximo 10 pessoas.');
    g.members.push(id);
    leituraDe(db.users[id]).canais[g.id] = now();
    scheduleSave();
    pushGroups(g.members);
    systemMessage(resolveChannel(g.id), `**${me.displayName}** adicionou **${db.users[id].displayName}**.`);
  });

  on('group:rename', (data, me) => {
    const g = db.groups.find(x => x.id === str(data.groupId, 60));
    const name = cleanName(data.name, 40);
    if (!g || g.ia || !g.members.includes(me.id) || !name) return fail('Não foi possível renomear.');
    g.name = name;
    scheduleSave();
    pushGroups(g.members);
  });

  // ---------------- CANAIS: HISTÓRICO, DIGITANDO, BUSCA ----------------
  on('channel:open', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    for (const room of socket.rooms) if (room.startsWith('channel:')) socket.leave(room);
    socket.join(`channel:${ctx.id}`);
    const list = db.messages[ctx.id] || [];
    const novas = naoLidas(me, ctx);
    if (data.lendo !== false && marcarLido(me, ctx)) socket.to(`user:${me.id}`).emit('channel:read', { channelIds: [ctx.id] });
    return ok({ channelId: ctx.id, messages: list.slice(-PAGE), hasMore: list.length > PAGE, novas: novas.count ? { id: novas.primeira, count: novas.count } : null });
  }, { limit: 40 });

  // leu até uma mensagem do canal aberto, ou o servidor inteiro ("marcar tudo como lido")
  on('channel:read', (data, me) => {
    const srv = data.serverId ? findServer(str(data.serverId, 60)) : null;
    const alvos = (srv ? srv.channels.map(c => c.id) : [data.channelId]).map(resolveChannel).filter(ctx => canRead(me.id, ctx));
    const ate = !srv && alvos[0] && data.ate ? findMessage(alvos[0].id, data.ate)?.createdAt : Infinity;
    if (!alvos.length || !ate) return fail('Canal não encontrado.');
    const lidos = alvos.filter(ctx => marcarLido(me, ctx, ate)).map(ctx => ctx.id);
    if (lidos.length) socket.to(`user:${me.id}`).emit('channel:read', { channelIds: lidos });
  }, { limit: 30 });

  on('channel:history', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    const list = db.messages[ctx.id] || [];
    if (data.after) { // para baixo: completa o intervalo depois de pular para uma mensagem antiga
      const i = list.findIndex(m => m.id === str(data.after, 40));
      return ok({ messages: i < 0 ? [] : list.slice(i + 1, i + 1 + PAGE), hasMore: i >= 0 && i + 1 + PAGE < list.length });
    }
    const idx = list.findIndex(m => m.id === str(data.before, 40));
    const end = idx < 0 ? 0 : idx;
    return ok({ messages: list.slice(Math.max(0, end - PAGE), end), hasMore: end - PAGE > 0 });
  }, { limit: 30 });

  on('typing', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return;
    socket.to(`channel:${ctx.id}`).emit('typing', { channelId: ctx.id, uid: me.id, on: !!data.on });
  }, { limit: 30 });

  on('message:search', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    const q = str(data.query, 80).trim();
    const de = data.authorId ? parseId(data.authorId) : null;
    const tem = ['image', 'link', 'file'].includes(data.has) ? data.has : null;
    if (q.length < 2 && ((!de && !tem) || q)) return ok({ results: [] }); // só com filtro dá para buscar sem texto
    const imagem = (a) => String(a.type).startsWith('image/');
    const serve = (m) => {
      if (de && (m.authorId !== de || m.isBot || m.isSystem)) return false;
      if (tem === 'image') return (m.attachments || []).some(imagem) || /https?:\/\/\S+\.(png|jpe?g|gif|webp)\b/i.test(m.content || '');
      if (tem === 'file') return (m.attachments || []).some(a => !imagem(a));
      return tem !== 'link' || /https?:\/\/\S/i.test(m.content || '');
    };
    // procura em todo o histórico do canal, da mais nova para a mais antiga, sem ligar para acentos
    const words = fold(q).split(/\s+/).filter(Boolean).slice(0, 8);
    const list = db.messages[ctx.id] || [];
    const results = [];
    for (let i = list.length - 1; i >= 0 && results.length < 40; i--) {
      if (!serve(list[i])) continue;
      if (!words.length) { results.push(list[i]); continue; }
      if (!list[i].content || ehFigurinha(list[i].content)) continue;
      const text = fold(list[i].content);
      if (words.every(w => text.includes(w))) results.push(list[i]);
    }
    return ok({ results });
  }, { limit: 10, geral: 10 });

  // todas as fixadas do canal, mesmo as que estão fora do histórico carregado
  on('message:pins', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    return ok({ messages: (db.messages[ctx.id] || []).filter(m => m.pinned).slice(-100).reverse() });
  }, { limit: 15 });

  // abre uma janela ao redor de uma mensagem encontrada na busca (pode estar fora do histórico carregado)
  on('message:context', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return fail('Você não tem acesso a este canal.');
    const list = db.messages[ctx.id] || [];
    const idx = list.findIndex(m => m.id === str(data.id, 40));
    if (idx < 0) return fail('Mensagem não encontrada.');
    const start = Math.max(0, idx - 20);
    const end = Math.min(list.length, idx + 21);
    return ok({ messages: list.slice(start, end), hasBefore: start > 0, hasAfter: end < list.length });
  }, { limit: 20 });

  // ---------------- MENSAGENS ----------------
  // regras do canal que valem para enviar, encaminhar e editar
  function slowmodeError(ctx, me) {
    if (ctx.kind !== 'server' || !(ctx.ch.slowmode > 0) || hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES')) return null;
    const falta = ctx.ch.slowmode * 1000 - (now() - (cooldowns.get(`slow:${me.id}:${ctx.id}`) || 0));
    return falta > 0 ? `Modo lento: espere ${Math.ceil(falta / 1000)}s entre mensagens.` : null;
  }
  // só a mensagem publicada conta: a barrada não gasta a vez
  function marcarLento(ctx, me) {
    if (ctx.kind === 'server' && ctx.ch.slowmode > 0 && !hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES')) cooldowns.set(`slow:${me.id}:${ctx.id}`, now());
  }
  // começar conversa com muita gente que não é amiga é o jeito mais comum de spam
  function conversasDemais(ctx, me) {
    return ctx.kind === 'dm' && !isPlatformAdmin(me.id) && !(db.messages[ctx.id] || []).length && !me.friends.includes(ctx.members.find(m => m !== me.id)) &&
      !cota(`dmnova:${me.id}`, 10, 3600000) ? 'Você começou conversas demais na última hora. Espere um pouco ou adicione a pessoa como amiga.' : null;
  }
  // a conversa particular vai para o topo da lista dos dois
  function subirConversa(ctx) {
    if (ctx.kind !== 'dm') return;
    for (const m of ctx.members) {
      const other = ctx.members.find(x => x !== m), u = db.users[m];
      if (u.dms[0] !== other) { u.dms = [other, ...u.dms.filter(x => x !== other)].slice(0, 100); pushMe(m); }
    }
  }
  const cleanMentions = (ctx, me, content) => (ctx.kind === 'server' && !hasPerm(ctx.srv, me.id, 'MENTION_EVERYONE')
    ? content.replace(/@(everyone|here)\b/g, '@\u200b$1') : content);

  on('message:send', (data, me) => {
    const nonce = str(data.clientNonce, 80);
    const replay = replaySend(me.id, nonce);
    if (replay) return ok({ id: replay.id, duplicate: true });
    const ctx = resolveChannel(data.channelId);
    // reenvio depois de um reinício ou de muito tempo: a mensagem já está no canal
    if (nonce && canRead(me.id, ctx)) {
      const ja = (db.messages[ctx.id] || []).slice(-500).findLast(m => m.nonce === nonce && m.authorId === me.id);
      if (ja) return ok({ id: ja.id, duplicate: true });
    }
    const err = writeError(me.id, ctx);
    if (err) return recusa(err);
    const limits = tierInfo(me);
    let content = str(data.content, limits.messageLength + 10).trim();
    if (content.length > limits.messageLength) return fail(`Mensagem longa demais (máx. ${limits.messageLength} caracteres).`);
    const attachments = attachmentsFrom(me.id, data.attachments);

    let poll = null;
    if (data.poll && typeof data.poll === 'object') {
      const question = str(data.poll.question, 200).trim();
      const options = (Array.isArray(data.poll.options) ? data.poll.options : []).map(o => str(o, 80).trim()).filter(Boolean).slice(0, 6);
      if (!question || options.length < 2) return fail('A enquete precisa de uma pergunta e pelo menos 2 opções.');
      poll = { question, multi: !!data.poll.multi, options: options.map((text, i) => ({ id: 'o' + i, text, votes: [] })) };
    }
    // cartão: o servidor escreve o texto, que é o que apps antigos mostram no lugar dele
    const objeto = (v) => v && typeof v === 'object';
    const cartao = objeto(data.combinado) ? combinados.montar(ctx, me, data.combinado) : objeto(data.jogo) ? jogos.montar(ctx, me, data.jogo) : null;
    if (cartao?.error) return cartao;
    if (cartao) { content = cartao.texto; attachments.length = 0; poll = null; }
    if (!content && !attachments.length && !poll) return fail('Mensagem vazia.');
    if (figurinhaRuim(content)) return fail('Esta figurinha não existe.');

    const slow = conversasDemais(ctx, me) || slowmodeError(ctx, me) || textQuota(me.id, content.length + (poll ? poll.question.length + poll.options.reduce((a, o) => a + o.text.length, 0) : 0));
    if (slow) return fail(slow);
    content = cleanMentions(ctx, me, content);
    const barrada = bots.barrar(ctx, me, poll ? [content, poll.question, ...poll.options.map(o => o.text)].join('\n') : content, { nova: true });
    if (barrada) return fail(barrada);

    const replyMsg = data.replyToId ? findMessage(ctx.id, data.replyToId) : null;
    const msg = {
      id: msgId(), channelId: ctx.id, authorId: me.id, content,
      replyTo: replyMsg ? { id: replyMsg.id, authorId: replyMsg.authorId, botName: replyMsg.botName, content: str(replyMsg.content, 120) } : null,
      attachments, poll, forwardedFrom: null, reactions: {}, pinned: false, editedAt: null, thread: [], createdAt: now(), ...(nonce && { nonce }), ...cartao?.campos
    };
    marcarLento(ctx, me);
    if (!db.messages[ctx.id]) db.messages[ctx.id] = [];
    db.messages[ctx.id].push(msg);
    combinados.registrar(ctx.id, msg);
    jogos.registrar(ctx.id, msg);
    cartao?.depois?.();
    rememberSend(me.id, nonce, msg.id);
    trimChannel(ctx.id);

    if (cooldown(`earn:${me.id}`, 15000)) { me.xp += 5; addPoints(me, 3, 'message'); }

    subirConversa(ctx);
    scheduleSave();
    deliver(ctx, 'message:new', { channelId: ctx.id, serverId: ctx.srv?.id || null, message: msg });
    if (ctx.kind === 'server' && !ctx.ch.isPrivate) botNamespace.to('todos').to(`srv:${ctx.srv.id}`).emit('messageCreate', { channelId: ctx.id, serverId: ctx.srv.id, messageId: msg.id, authorId: me.id, author: me.displayName, content });
    if (!bots.mensagem(ctx, me, msg)) chamarIA(ctx, me, msg).catch(e => console.error('[ia]', e));
    return ok({ id: msg.id });
  }, { limit: 25 });

  on('message:forward', (data, me) => {
    const src = resolveChannel(data.fromChannelId);
    if (!canRead(me.id, src)) return fail('Mensagem original indisponível.');
    const orig = findMessage(src.id, data.messageId);
    if (!orig) return fail('Mensagem original não encontrada.');
    const dst = resolveChannel(data.toChannelId);
    // a enquete não vai junto (os votos são de lá): segue como texto
    const texto = orig.content || (orig.poll ? [`📊 **${orig.poll.question}**`, ...orig.poll.options.map(o => `• ${o.text}`)].join('\n') : '');
    if (!texto && !orig.attachments?.length) return fail('Mensagem vazia.');
    const err = writeError(me.id, dst) || conversasDemais(dst, me) || slowmodeError(dst, me) || textQuota(me.id, texto.length);
    if (err) return recusa(err);
    const barrada = bots.barrar(dst, me, texto, { nova: true });
    if (barrada) return fail(barrada);
    const authorName = orig.isBot ? orig.botName : (db.users[orig.authorId]?.displayName || 'Alguém');
    const msg = {
      id: msgId(), channelId: dst.id, authorId: me.id, content: cleanMentions(dst, me, texto), replyTo: null,
      attachments: (orig.attachments || []).map(a => ({ ...a })), poll: null,
      forwardedFrom: { authorName }, reactions: {}, pinned: false, editedAt: null, thread: [], createdAt: now()
    };
    marcarLento(dst, me);
    if (!db.messages[dst.id]) db.messages[dst.id] = [];
    db.messages[dst.id].push(msg);
    trimChannel(dst.id);
    subirConversa(dst);
    scheduleSave();
    deliver(dst, 'message:new', { channelId: dst.id, serverId: dst.srv?.id || null, message: msg });
    return ok({ text: 'Mensagem encaminhada.' });
  }, { limit: 10 });

  function msgContext(data, me) {
    const ctx = resolveChannel(data.channelId);
    if (!canRead(me.id, ctx)) return {};
    return { ctx, msg: findMessage(ctx.id, data.messageId) };
  }
  const updated = (ctx, msg) => deliver(ctx, 'message:updated', { channelId: ctx.id, message: msg });

  on('message:edit', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg || msg.authorId !== me.id || msg.isSystem || msg.isBot) return fail('Você só pode editar suas mensagens.');
    const err = writeError(me.id, ctx); // castigo e silêncio também valem para editar
    if (err) return recusa(err);
    const content = cleanMentions(ctx, me, str(data.content, tierInfo(me).messageLength).trim());
    if (!content && !msg.attachments?.length) return fail('A mensagem não pode ficar vazia.');
    if (ehFigurinha(msg.content)) return fail('Figurinhas não podem ser editadas.');
    if (msg.combinado) return fail('Um combinado não pode ser editado. Cancele e marque outro.');
    if (msg.jogo) return fail('Uma partida não pode ser editada.');
    if (msg.forwardedFrom) return fail('Uma mensagem encaminhada não pode ser editada.');
    if (figurinhaRuim(content)) return fail('Esta figurinha não existe.');
    const much = textQuota(me.id, content.length);
    if (much) return fail(much);
    const barrada = bots.barrar(ctx, me, content);
    if (barrada) return fail(barrada);
    msg.content = content;
    msg.editedAt = now();
    persist.markMessage(ctx.id, msg.id);
    scheduleSave();
    updated(ctx, msg);
  });

  on('message:delete', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    const isAuthor = msg.authorId === me.id && !msg.isSystem && !msg.isBot;
    const isMod = ctx.kind === 'server' && hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES');
    if (!isAuthor && !isMod) return fail('Você precisa da permissão "Gerenciar mensagens".');
    db.messages[ctx.id] = db.messages[ctx.id].filter(m => m.id !== msg.id);
    // o trecho citado em cima das respostas também some
    for (const m of db.messages[ctx.id]) if (m.replyTo?.id === msg.id) {
      m.replyTo = { ...m.replyTo, content: 'Mensagem apagada' };
      persist.markMessage(ctx.id, m.id);
      updated(ctx, m);
    }
    limpeza.soltar(msg.attachments, msg.content);
    if (ctx.kind === 'server' && !isAuthor) addAudit(ctx.srv, me.id, `Apagou uma mensagem de ${msg.isBot ? msg.botName : db.users[msg.authorId]?.displayName || 'alguém'}`);
    scheduleSave();
    deliver(ctx, 'message:deleted', { channelId: ctx.id, messageId: msg.id });
  });

  on('message:react', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    if (interactError(me.id, ctx)) return fail('Não é possível reagir aqui.');
    const emoji = str(data.emoji, 16);
    if (!emoji || /[<>"'&\s\\]/.test(emoji) || [...emoji].length > 4) return fail('Emoji inválido.');
    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[emoji] && Object.keys(msg.reactions).length >= 20) return fail('Esta mensagem já tem reações demais.');
    const list = msg.reactions[emoji] || [];
    msg.reactions[emoji] = list.includes(me.id) ? list.filter(x => x !== me.id) : [...list, me.id];
    if (!msg.reactions[emoji].length) delete msg.reactions[emoji];
    persist.markMessage(ctx.id, msg.id);
    scheduleSave();
    updated(ctx, msg);
  }, { limit: 30 });

  on('message:pin', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    if (ctx.kind === 'server' && !hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES')) return fail('Você precisa da permissão "Gerenciar mensagens" para fixar.');
    const no = interactError(me.id, ctx);
    if (no) return fail(no);
    msg.pinned = !msg.pinned;
    persist.markMessage(ctx.id, msg.id);
    scheduleSave();
    updated(ctx, msg);
    if (msg.pinned) systemMessage(ctx, `**${me.displayName}** fixou uma mensagem.`);
  }, { limit: 10, geral: 10 });

  on('thread:send', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg) return fail('Mensagem não encontrada.');
    const err = writeError(me.id, ctx);
    if (err) return recusa(err);
    const content = cleanMentions(ctx, me, str(data.content, 2000).trim());
    if (!content) return fail('Resposta vazia.');
    if (figurinhaRuim(content)) return fail('Esta figurinha não existe.');
    if (!msg.thread) msg.thread = [];
    // o tópico viaja inteiro com a mensagem, para todo mundo do canal, a cada resposta ou reação
    if (msg.thread.length >= 500 || msg.thread.reduce((a, t) => a + t.content.length, 0) + content.length > 60000) return fail('Este tópico atingiu o limite de respostas.');
    const much = textQuota(me.id, content.length);
    if (much) return fail(much);
    const barrada = bots.barrar(ctx, me, content, { nova: true });
    if (barrada) return fail(barrada);
    msg.thread.push({ id: msgId(), authorId: me.id, content, createdAt: now() });
    persist.markMessage(ctx.id, msg.id);
    scheduleSave();
    updated(ctx, msg);
  }, { limit: 20 });

  on('poll:vote', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    if (!msg?.poll) return fail('Enquete não encontrada.');
    const no = interactError(me.id, ctx);
    if (no) return fail(no);
    const opt = msg.poll.options.find(o => o.id === str(data.optionId, 4));
    if (!opt) return fail('Opção inválida.');
    if (msg.poll.multi) {
      opt.votes = opt.votes.includes(me.id) ? opt.votes.filter(x => x !== me.id) : [...opt.votes, me.id];
    } else {
      const had = opt.votes.includes(me.id);
      msg.poll.options.forEach(o => { o.votes = o.votes.filter(x => x !== me.id); });
      if (!had) opt.votes.push(me.id);
    }
    persist.markMessage(ctx.id, msg.id);
    scheduleSave();
    updated(ctx, msg);
  });

  on('combinado:responder', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    return combinados.responder(ctx, msg, me, data.resposta);
  });
  on('combinado:cancelar', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    return combinados.cancelar(ctx, msg, me);
  }, { limit: 10 });
  on('jogo:aceitar', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    return jogos.aceitar(ctx, msg, me);
  });
  on('jogo:jogar', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    return jogos.jogar(ctx, msg, me, data.coluna);
  });
  on('jogo:sair', (data, me) => {
    const { ctx, msg } = msgContext(data, me);
    return jogos.sair(ctx, msg, me);
  });
  on('combinado:proximos', (data, me) => ({ ...combinados.proximos(me), jogos: jogos.meus(me) }), { limit: 10 });

  on('pergunta:ver', (data, me) => pergunta.ver(me));
  on('pergunta:responder', (data, me) => pergunta.responder(me, data.texto), { limit: 5 });
  on('pergunta:apagar', (data, me) => pergunta.apagar(me), { limit: 5 });

  on('report:submit', (data, me) => {
    if (!cooldown(`report:${me.id}`, 15000)) return fail('Aguarde um pouco antes de enviar outra denúncia.');
    const targetId = parseId(data.targetId);
    if (!targetId || !db.users[targetId]) return fail('Usuário inválido.');
    let serverId = null, messageContent = '';
    if (data.channelId) {
      const ctx = resolveChannel(data.channelId);
      if (canRead(me.id, ctx)) {
        if (ctx.kind === 'server') serverId = ctx.srv.id;
        const m = data.messageId ? findMessage(ctx.id, data.messageId) : null;
        if (m) messageContent = str(m.content, 300);
      }
    }
    if (!serverId && data.serverId && findServer(data.serverId)?.members[me.id]) serverId = data.serverId;
    if (serverId && findServer(serverId)?.ownerId === targetId) serverId = null; // contra quem manda no servidor: vai para a equipe
    const rep = {
      id: store.newId('rep'), serverId: serverId || 'srv-geral', reporterId: me.id, targetId,
      category: str(data.category, 40), reason: str(data.reason, 500), messageContent, createdAt: now()
    };
    db.reports.unshift(rep);
    db.reports = db.reports.slice(0, 300);
    scheduleSave();
    const srv = findServer(rep.serverId);
    // só a moderação vê denúncias: não precisa reenviar o servidor para todo mundo
    if (srv) for (const uid of Object.keys(srv.members)) if (isOnline(uid) && (hasPerm(srv, uid, 'BAN_MEMBERS') || hasPerm(srv, uid, 'KICK_MEMBERS'))) emitToUser(uid, 'server:update', serverView(srv, uid));
    if (rep.serverId === 'srv-geral') { hoje.mudou(); novidadeAdm('denuncia', 'Chegou uma denúncia para a equipe olhar.', me.id); }
    return ok({ text: 'Denúncia enviada para a moderação.' });
  }, { limit: 5 });

  on('report:resolve', (data, me) => {
    const rep = db.reports.find(r => r.id === str(data.reportId, 60));
    const srv = rep && findServer(rep.serverId);
    const daEquipe = rep?.serverId === 'srv-geral' && isPlatformAdmin(me.id);
    if (!srv || !(daEquipe || hasPerm(srv, me.id, 'BAN_MEMBERS') || hasPerm(srv, me.id, 'KICK_MEMBERS'))) return fail('Sem permissão.');
    // o ADM fixo pode: senão a denúncia contra o único ADM ficaria presa
    if (rep.targetId === me.id && !isFixedAdmin(me.id)) return fail('Sem permissão.');
    db.reports = db.reports.filter(r => r !== rep);
    // quem denunciou fica sabendo que alguém olhou, mas não o que foi feito com a outra pessoa
    if (['agiu', 'nada'].includes(data.resultado)) {
      if (rep.serverId === 'srv-geral') hoje.analisada(rep, data.resultado === 'agiu');
      const text = 'Obrigado por avisar. A equipe analisou a sua denúncia.', autor = db.users[rep.reporterId];
      if (isOnline(rep.reporterId)) emitToUser(rep.reporterId, 'app:notify', { text });
      else if (autor) { autor.notices.push({ id: msgId(), text, createdAt: now(), from: 'Equipe' }); autor.notices = autor.notices.slice(-20); }
    }
    scheduleSave();
    hoje.mudou();
    pushServer(srv);
  });

  // ---------------- SUPORTE ----------------
  // Pedido particular: só quem abriu e a equipe ADM enxergam.
  on('rules:accept', (data, me) => {
    if (!me.regras) me.regras = now();
    scheduleSave();
    pushMe(me.id);
  }, { limit: 5 });

  on('support:list', (data, me) => ok({ tickets: db.tickets.filter(t => t.uid === me.id).slice(0, 50) }));

  on('support:send', (data, me) => {
    const kind = str(data.kind, 20), title = str(data.title, 80).trim(), text = str(data.text, 1500).trim();
    if (!TICKET_KINDS.includes(kind)) return fail('Escolha o tipo do pedido.');
    if (title.length < 3) return fail('Escreva um título curto.');
    if (text.length < 10) return fail('Conte um pouco mais, para a equipe entender.');
    if (db.tickets.filter(t => t.uid === me.id && ['novo', 'analisando'].includes(t.status)).length >= 10) return fail('Você já tem 10 pedidos abertos. Espere a equipe responder algum deles.');
    if (!cooldown(`support:${me.id}`, 15000)) return fail('Aguarde um pouco antes de enviar outro pedido.');
    const t = { id: store.newId('ped'), uid: me.id, kind, title, text, device: str(data.device, 40), status: 'novo', replies: [], createdAt: now(), updatedAt: now() };
    guardarPedido(t);
    scheduleSave();
    io.to('platform-admins').emit('support:changed', { ticket: t, novo: true });
    hoje.mudou();
    return ok({ ticket: t, text: 'Pedido enviado. A resposta aparece aqui mesmo.' });
  }, { limit: 5, flush: true });

  on('support:reply', (data, me) => {
    const t = db.tickets.find(x => x.id === str(data.id, 60));
    const text = str(data.text, 1500).trim();
    if (!t || t.uid !== me.id) return fail('Pedido não encontrado.');
    if (!text) return fail('Escreva a resposta.');
    if (t.replies.length >= 100) return fail('Esta conversa ficou longa demais. Abra um pedido novo.');
    if (t.replies.length >= 10 && t.replies.slice(-10).every(r => r.by === 'pessoa')) return fail('Espere a equipe responder antes de mandar mais.');
    t.replies.push({ by: 'pessoa', text, at: now() });
    t.updatedAt = now();
    if (['feito', 'recusado'].includes(t.status)) t.status = 'novo';
    scheduleSave();
    io.to('platform-admins').emit('support:changed', { ticket: t });
    hoje.mudou();
    return ok({ ticket: t });
  }, { limit: 5, flush: true });

  // Sem login: quem perdeu a senha ou foi banido também precisa conseguir falar com a equipe.
  on('support:guest', (data) => {
    const numero = str(data.idConta, 20).trim();
    return visitante.enviar({
      kind: str(data.kind, 20), idConta: parseId(numero), semNumero: !numero,
      text: str(data.text, 1000).trim(), device: str(data.device, 40)
    }, { ip, aparelho: device });
  }, { auth: false, limit: 5, flush: true });

  // Código errado conta para a trava da rede; acertar não zera, senão um código próprio serviria para chutar outros.
  function pedidoDoVisitante(data) {
    const lock = checkLock('protocolo');
    if (lock) return { error: lock };
    const t = visitante.achar(str(data.protocolo, 40));
    if (t) return { t };
    registerFail('protocolo', 10);
    return { error: 'Não achei nenhum pedido com esse código. Confira se digitou tudo.' };
  }
  on('support:guest-read', (data) => {
    const { t, error } = pedidoDoVisitante(data);
    return error ? fail(error) : ok({ pedido: visitante.paraVisitante(t) });
  }, { auth: false, limit: 5 });
  on('support:guest-reply', (data) => {
    const { t, error } = pedidoDoVisitante(data);
    return error ? fail(error) : visitante.responder(t, str(data.text, 1000).trim(), ip);
  }, { auth: false, limit: 5, flush: true });

  // ---------------- LOJA E GR ----------------
  on('shop:buy', (data, me) => {
    if (data.bundleId) {
      const b = catalog.BUNDLES.find(x => x.id === data.bundleId);
      if (!b) return fail('Pacote não encontrado.');
      const missing = b.items.filter(i => !me.inventory.includes(i));
      if (!missing.length) return fail('Você já tem todos os itens deste pacote.');
      const price = bundlePrice(me, b);
      if (me.points < price) return fail(`Faltam ${(price - me.points).toLocaleString('pt-BR')} cristais.`);
      me.points -= price;
      me.inventory.push(...missing);
      scheduleSave(); pushMe(me.id);
      return ok({ text: `${b.name} é seu!` });
    }
    const item = findItem(data.itemId);
    if (!item || item.hidden) return fail('Item não encontrado ou fora da loja.');
    if (me.inventory.includes(item.id)) return fail('Você já tem este item.');
    if (item.grOnly && grTier(me) === 'none') return fail('Este item é exclusivo para quem tem GR.');
    const price = itemPrice(me, item);
    if (me.points < price) return fail(`Faltam ${(price - me.points).toLocaleString('pt-BR')} cristais.`);
    me.points -= price;
    me.inventory.push(item.id);
    if (item.category !== 'sound') me.equipped[item.category] = item.id;
    scheduleSave(); pushMe(me.id); pushProfile(me.id);
    return ok({ text: item.category !== 'sound' ? `${item.name} comprado e equipado.` : `${item.name} comprado.` });
  }, { limit: 10, flush: true });

  on('shop:equip', (data, me) => {
    const item = findItem(data.itemId);
    if (!item || !catalog.EQUIP_SLOTS.includes(item.category)) return fail('Item inválido.');
    if (!me.inventory.includes(item.id)) return fail('Você não tem este item.');
    if (item.grOnly && grTier(me) === 'none') return fail('Este item precisa de GR ativo para ser usado.');
    me.equipped[item.category] = me.equipped[item.category] === item.id ? null : item.id;
    scheduleSave(); pushMe(me.id); pushProfile(me.id);
  });

  on('shop:gift', (data, me) => {
    const to = parseId(data.toId);
    const friend = to && db.users[to];
    if (!friend || !me.friends.includes(to)) return fail('Você só pode presentear amigos.');
    const item = findItem(data.itemId);
    if (!item || item.hidden) return fail('Item não encontrado ou fora da loja.');
    if (friend.inventory.includes(item.id)) return fail(`${friend.displayName} já tem este item.`);
    if (item.grOnly && grTier(friend) === 'none') return fail('Este item exige GR de quem recebe.');
    const price = itemPrice(me, item);
    if (me.points < price) return fail(`Faltam ${(price - me.points).toLocaleString('pt-BR')} cristais.`);
    me.points -= price;
    friend.inventory.push(item.id);
    scheduleSave(); pushMe(me.id); pushMe(to);
    emitToUser(to, 'app:notify', { text: `${me.displayName} te deu de presente: ${item.name}!` });
    return ok({ text: `Presente enviado para ${friend.displayName}.` });
  }, { limit: 5, flush: true });

  on('gr:buy', (data, me) => {
    const tier = own(grTiersView(), data.tier);
    if (!tier || tier.id === 'none') return fail('Plano inválido.');
    const targetId = data.giftTo ? parseId(data.giftTo) : me.id;
    const target = targetId && db.users[targetId];
    if (!target) return fail('Usuário não encontrado.');
    if (targetId !== me.id && !me.friends.includes(targetId)) return fail('Você só pode presentear amigos.');
    return activateGR(me, target, tier);
  }, { limit: 5, flush: true });

  // ---------------- PIX (QR próprio, confirmação manual pelo ADM) ----------------
  // Os cristais continuam sendo a forma antiga de ativar. Pix é um pedido à parte:
  // nenhum cristal é debitado na criação e o GR só entra quando o ADM aprovar.
  const pendingPix = (uid) => db.meta.pixOrders.filter(o =>
    o.uid === uid && (o.status === 'under_review' || (o.status === 'awaiting_payment' && o.expiresAt > now())));
  // O QR estático continua pagável no banco depois do prazo. Quem pagou no limite ainda tem
  // um dia para avisar; sem isso o dinheiro entraria e o pedido ficaria perdido.
  const PIX_GRACE = 24 * 3600000;
  const canConfirmPix = (o) => ['awaiting_payment', 'expired'].includes(o.status) && now() < o.expiresAt + PIX_GRACE;

  on('pix:create', (data, me) => {
    const tier = own(grTiersView(), data.tier);
    if (!tier || tier.id === 'none') return fail('Plano inválido.');
    const targetId = data.giftTo ? parseId(data.giftTo) : me.id;
    const target = targetId && db.users[targetId];
    if (!target) return fail('Usuário não encontrado.');
    if (targetId !== me.id && !me.friends.includes(targetId)) return fail('Você só pode presentear amigos.');
    if (target.gr.lifetime) return fail(targetId === me.id ? 'Você já tem GR vitalício.' : `${target.displayName} já tem GR vitalício.`);
    const current = grTier(target);
    const rank = Object.fromEntries(catalog.GR_TIER_ORDER.map((id, i) => [id, i]));
    if ((rank[current] ?? 0) > (rank[tier.id] ?? 0)) return fail('Já existe um plano GR maior ativo. Ele precisa acabar antes.');
    if (pendingPix(me.id).length >= 3) return fail('Você já tem 3 pedidos Pix aguardando. Cancele um para gerar outro.');
    const id = store.newId('pix');
    const amount = Number(tier.priceBRL);
    const txid = pix.makeTxid(tier.id);
    const payload = pixPayloadFor({ amount, txid });
    const expiresAt = now() + pix.ORDER_TTL_MS;
    db.meta.pixOrders.unshift({
      id, txid, uid: me.id, to: targetId, tier: tier.id, amount,
      status: 'awaiting_payment', createdAt: now(), expiresAt, payload,
      paidAt: 0, approvedBy: null, approvedAt: 0, note: ''
    });
    trimPixOrders();
    return ok({
      orderId: id, txid, payload, svg: pix.qrSvg(payload), amount, expiresAt,
      tier: tier.id, tierName: tier.name, key: pix.PIX_KEY, receiver: pixConfig().name
    });
  }, { limit: 5, flush: true });

  on('pix:list-mine', (data, me) => {
    // pedidos aguardando pagamento vencidos saem da lista como expirados
    let changed = false;
    for (const o of db.meta.pixOrders) {
      if (o.uid === me.id && o.status === 'awaiting_payment' && o.expiresAt <= now()) { o.status = 'expired'; changed = true; }
    }
    if (changed) scheduleSave();
    const orders = db.meta.pixOrders.filter(o => o.uid === me.id)
      .slice(0, 20).map(o => ({
        ...o,
        canConfirm: canConfirmPix(o),
        tierName: catalog.GR_TIERS[o.tier]?.name || o.tier,
        toName: o.to && o.to !== o.uid ? db.users[o.to]?.displayName || null : null,
        svg: o.status === 'awaiting_payment' && o.expiresAt > now() ? pix.qrSvg(o.payload) : undefined
      }));
    return ok({ orders, key: pix.PIX_KEY, receiver: pixConfig().name });
  }, { limit: 20 });

  on('pix:confirm', (data, me) => {
    const id = str(data.orderId, 60);
    const order = id && db.meta.pixOrders.find(o => o.id === id);
    if (!order || order.uid !== me.id) return fail('Pedido não encontrado.');
    if (order.status === 'under_review') return fail('Esse pedido já está em conferência.');
    if (!['awaiting_payment', 'expired'].includes(order.status)) return fail('Esse pedido foi encerrado.');
    if (!canConfirmPix(order)) {
      order.status = 'expired';
      scheduleSave();
      return fail('Esse pedido expirou há mais de um dia. Se você pagou, fale com a equipe; senão, gere outro código.');
    }
    order.status = 'under_review';
    order.paidAt = now();
    emitToUser(me.id, 'pix:update', { orderId: order.id, status: order.status });
    hoje.mudou();
    novidadeAdm('pix', 'Alguém avisou que pagou um Pix. Confira no extrato do banco antes de aprovar.', me.id);
    return ok({ text: 'Aviso enviado. A equipe confere o pagamento na conta e aprova à mão; o plano entra depois disso.' });
  }, { limit: 5, flush: true });

  on('pix:cancel', (data, me) => {
    const id = str(data.orderId, 60);
    const order = id && db.meta.pixOrders.find(o => o.id === id);
    if (!order || order.uid !== me.id) return fail('Pedido não encontrado.');
    // Depois que a pessoa marca "Já paguei" o pedido fica em conferência: cancelar
    // aqui sumiria com o pagamento (o ADM não conseguiria nem aprovar nem recusar).
    if (order.status === 'under_review') return fail('Esse pedido já foi enviado para conferência e não pode mais ser cancelado. Fale com a equipe se precisar.');
    if (order.status !== 'awaiting_payment') return fail('Esse pedido já foi encerrado.');
    order.status = 'cancelled';
    emitToUser(me.id, 'pix:update', { orderId: order.id, status: order.status });
    return ok({ text: 'Pedido cancelado.' });
  }, { limit: 5, flush: true });

  // ---------------- SERVIDORES ----------------
  on('server:create', (data, me) => {
    const name = cleanName(data.name, 60);
    if (name.length < 2) return fail('Dê um nome com pelo menos 2 caracteres.');
    if (db.servers.filter(s => s.ownerId === me.id).length >= 25) return fail('Você atingiu o limite de 25 servidores próprios.');
    // canais do modelo escolhido na tela (Amigos, Jogos, Estudos, Família); sem modelo, o básico
    const canais = (Array.isArray(data.channels) ? data.channels.slice(0, 12) : []).map(c => {
      const type = ['text', 'announcement', 'voice'].includes(c?.type) ? c.type : 'text';
      const nome = cleanName(c?.name, 40);
      return { id: store.newId('ch'), name: type === 'voice' ? nome : nome.toLowerCase().replace(/\s+/g, '-'), type, isPrivate: false, allowedRoles: [], slowmode: 0, topic: str(c?.topic, 200) };
    }).filter(c => c.name);
    const srv = {
      id: store.newId('srv'), name, icon: '', ownerId: me.id, roles: store.createDefaultRoles(),
      members: { [me.id]: ['role-everyone', 'role-admin'] }, timeouts: {}, bans: [], auditLog: [], invites: [], createdAt: now(),
      channels: canais.some(c => c.type === 'text') ? canais : [
        { id: store.newId('ch'), name: 'geral', type: 'text', isPrivate: false, allowedRoles: [], slowmode: 0, topic: '' },
        { id: store.newId('ch'), name: 'Sala de voz', type: 'voice', isPrivate: false, allowedRoles: [], slowmode: 0 }
      ]
    };
    addAudit(srv, me.id, 'Criou o servidor');
    db.servers.push(srv);
    scheduleSave();
    pushServer(srv);
    return ok({ serverId: srv.id });
  }, { limit: 5 });

  function srvWith(data, me, perm) {
    const srv = findServer(str(data.serverId, 60));
    if (!srv || !srv.members[me.id]) return { error: 'Servidor não encontrado.' };
    if (perm && !hasPerm(srv, me.id, perm)) return { error: 'Você não tem permissão para isso.' };
    return { srv };
  }

  on('server:update', async (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_SERVER');
    if (error) return fail(error);
    if (data.name !== undefined) {
      const name = cleanName(data.name, 60);
      if (name.length < 2) return fail('Nome muito curto.');
      srv.name = name;
    }
    if (data.icon !== undefined && data.icon !== null) {
      const iconeDeAntes = srv.icon;
      if (data.icon === '') srv.icon = '';
      else {
        const parsed = store.dataUrlToBuffer(data.icon);
        if (!parsed || parsed.buffer.length > 1024 * 1024) return fail('Ícone inválido (imagem de até 1 MB).');
        const blocked = await checkImage(me, parsed.buffer, { kind: 'ícone de servidor', mime: parsed.mime });
        if (blocked) return { ok: false, ...blocked };
        const saved = saveImage(me, parsed, 'icon');
        if (saved.error) return fail(saved.error);
        srv.icon = saved.url;
      }
      limpeza.soltar(iconeDeAntes);
    }
    addAudit(srv, me.id, 'Atualizou as informações do servidor');
    scheduleSave();
    pushServer(srv);
  });

  on('server:delete', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    if (srv.id === 'srv-geral') return fail('O servidor principal não pode ser excluído.');
    if (srv.ownerId !== me.id) return fail('Só quem criou o servidor pode excluí-lo.');
    limpeza.soltar(srv.icon);
    for (const ch of srv.channels) {
      soltarAnexos(db.messages[ch.id]);
      delete db.messages[ch.id];
      for (const sid of Array.from(voiceRooms.get(ch.id)?.keys() || [])) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
    }
    const members = Object.keys(srv.members);
    db.servers = db.servers.filter(s => s !== srv);
    botNamespace.in(`srv:${srv.id}`).disconnectSockets(true);
    db.reports = db.reports.filter(r => r.serverId !== srv.id);
    scheduleSave();
    for (const uid of members) { emitToUser(uid, 'server:removed', { serverId: srv.id }); syncServerRooms(uid); }
  });

  on('server:leave', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    if (srv.id === 'srv-geral') return fail('Todo mundo faz parte do servidor principal.');
    if (srv.ownerId === me.id) return fail('Transfira ou exclua o servidor antes de sair.');
    delete srv.members[me.id];
    removeFromServerVoice(srv, me.id);
    addAudit(srv, me.id, 'Saiu do servidor');
    scheduleSave();
    if (Object.keys(srv.members).length <= SERVIDOR_GRANDE) pushServer(srv, [me.id]);
    else { emitToUser(me.id, 'server:removed', { serverId: srv.id }); syncServerRooms(me.id); pushServerLater(srv); }
    bots.saiu(srv, me.id);
  });

  on('server:transfer', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    const to = parseId(data.toId);
    if (srv.ownerId !== me.id) return fail('Só quem é dono pode transferir.');
    if (!to || !srv.members[to] || to === me.id) return fail('A pessoa precisa ser membro do servidor.');
    if (db.users[to]?.apagarEm) return fail('Não dá para passar o servidor para esta conta agora.');
    srv.ownerId = to;
    addAudit(srv, me.id, `Transferiu o servidor para ${db.users[to].displayName}`);
    scheduleSave();
    pushServer(srv);
  });

  on('invite:create', (data, me) => {
    const { srv, error } = srvWith(data, me);
    if (error) return fail(error);
    if (!hasPerm(srv, me.id, 'CREATE_INVITE') && !hasPerm(srv, me.id, 'MANAGE_SERVER')) {
      if (srv.invites[0]) return ok({ code: srv.invites[0].code });
      return fail('Você não tem permissão para criar convites.');
    }
    const mine = srv.invites.find(i => i.createdBy === me.id);
    if (mine) return ok({ code: mine.code });
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const code = Array.from(crypto.randomBytes(8), b => alphabet[b % alphabet.length]).join('');
    srv.invites.push({ code, createdBy: me.id, uses: 0, createdAt: now() });
    scheduleSave();
    pushServer(srv);
    return ok({ code });
  });

  on('invite:revoke', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_SERVER');
    if (error) return fail(error);
    srv.invites = srv.invites.filter(i => i.code !== str(data.code, 20));
    scheduleSave();
    pushServer(srv);
  });

  // Nome do servidor de um convite, para a pessoa ver onde está entrando. Vale também na tela de entrada.
  on('invite:info', (data, me) => {
    const code = convite.codigoDoConvite(str(data.code, 200));
    const srv = servidorDoConvite(code);
    if (!srv) return fail('Convite inválido ou expirado.');
    const membros = Object.keys(srv.members);
    return ok({ code, serverId: srv.id, name: srv.name, icon: srv.icon, members: membros.length,
      online: membros.filter(u => db.users[u] && visibleStatus(db.users[u]) !== 'offline').length, joined: !!(me && srv.members[me.id]) });
  }, { auth: false, limit: 12 });

  on('server:join', (data, me) => {
    const code = convite.codigoDoConvite(str(data.code, 200)); // aceita o código sozinho ou o link inteiro
    if (!code) return fail('Cole um código de convite.');
    const srv = servidorDoConvite(code);
    if (!srv) return fail('Convite inválido ou expirado.');
    if (srv.bans.includes(me.id)) return fail('Você foi banido deste servidor.');
    if (srv.members[me.id]) return ok({ serverId: srv.id });
    addMember(srv, me.id);
    bots.darCargo(srv, me.id);
    const inv = srv.invites.find(i => i.code === code);
    if (inv) inv.uses++;
    addAudit(srv, me.id, 'Entrou no servidor');
    scheduleSave();
    if (Object.keys(srv.members).length <= SERVIDOR_GRANDE) pushServer(srv);
    else { emitToUser(me.id, 'server:update', serverView(srv, me.id)); syncServerRooms(me.id); pushServerLater(srv); }
    const first = srv.channels.find(c => c.type === 'text' && !c.isPrivate);
    // entrar e sair em série não enche o canal de avisos
    if (first && cooldown(`entrou:${me.id}:${srv.id}`, 10 * 60000) && !bots.entrou(srv, me.id)) systemMessage(resolveChannel(first.id), `**${me.displayName}** entrou no servidor. Boas-vindas!`);
    return ok({ serverId: srv.id });
  }, { limit: 10 });

  // ---------------- CARGOS ----------------
  on('role:create', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    if (srv.roles.length >= 50) return fail('Limite de 50 cargos.');
    const role = { id: store.newId('role'), name: cleanName(data.name || 'Novo cargo', 32) || 'Novo cargo', color: isHex(data.color) ? data.color : '#8b7cf6', separate: false, permissions: ['SEND_MESSAGES', 'CONNECT_VOICE'] };
    srv.roles.splice(1, 0, role); // entra logo acima do @everyone (posição mais baixa)
    addAudit(srv, me.id, `Criou o cargo ${role.name}`);
    scheduleSave(); pushServer(srv);
    return ok({ roleId: role.id });
  });

  on('role:update', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    const role = srv.roles.find(r => r.id === data.roleId);
    if (!role) return fail('Cargo não encontrado.');
    if (!canManageRole(srv, me.id, role.id)) return fail('Você só pode editar cargos abaixo do seu.');
    if (role.id !== 'role-everyone' && data.name !== undefined) role.name = cleanName(data.name, 32) || role.name;
    if (isHex(data.color)) role.color = data.color;
    if (data.separate !== undefined) role.separate = !!data.separate;
    if (Array.isArray(data.permissions)) {
      // ninguém concede uma permissão que não tem (o cargo pode manter as que já tinha)
      const mine = getPerms(srv, me.id);
      let perms = [...new Set(data.permissions)].filter(p => ALL_PERMISSIONS.includes(p) && (mine.has(p) || role.permissions.includes(p)));
      if (srv.ownerId !== me.id && perms.includes('ADMINISTRATOR') && !role.permissions.includes('ADMINISTRATOR')) perms = perms.filter(p => p !== 'ADMINISTRATOR');
      role.permissions = perms;
    }
    addAudit(srv, me.id, `Atualizou o cargo ${role.name}`);
    scheduleSave(); pushServer(srv);
  });

  on('role:move', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    const idx = roleIndex(srv, data.roleId);
    const to = idx + (data.dir === 'up' ? 1 : -1);
    if (idx <= 0 || to <= 0 || to >= srv.roles.length) return fail('Não é possível mover este cargo.');
    if (!canManageRole(srv, me.id, srv.roles[idx].id) || !canManageRole(srv, me.id, srv.roles[to].id)) return fail('Você só pode reordenar cargos abaixo do seu.');
    [srv.roles[idx], srv.roles[to]] = [srv.roles[to], srv.roles[idx]];
    scheduleSave(); pushServer(srv);
  });

  on('role:delete', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    if (data.roleId === 'role-everyone') return fail('O cargo @everyone não pode ser excluído.');
    if (!canManageRole(srv, me.id, data.roleId)) return fail('Você só pode excluir cargos abaixo do seu.');
    const role = srv.roles.find(r => r.id === data.roleId);
    srv.roles = srv.roles.filter(r => r.id !== data.roleId);
    for (const uid of Object.keys(srv.members)) srv.members[uid] = srv.members[uid].filter(r => r !== data.roleId);
    for (const ch of srv.channels) ch.allowedRoles = (ch.allowedRoles || []).filter(r => r !== data.roleId);
    addAudit(srv, me.id, `Excluiu o cargo ${role?.name || ''}`);
    scheduleSave(); pushServer(srv);
  });

  on('member:toggle-role', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_ROLES');
    if (error) return fail(error);
    const target = parseId(data.targetId);
    if (!target || !srv.members[target]) return fail('Membro não encontrado.');
    if (data.roleId === 'role-everyone' || !srv.roles.find(r => r.id === data.roleId)) return fail('Cargo inválido.');
    if (!canManageRole(srv, me.id, data.roleId)) return fail('Você só pode dar cargos abaixo do seu.');
    if (target !== me.id && !outranks(srv, me.id, target)) return fail('Você não pode alterar cargos de alguém igual ou acima de você.');
    const list = srv.members[target];
    srv.members[target] = list.includes(data.roleId) ? list.filter(r => r !== data.roleId) : [...list, data.roleId];
    addAudit(srv, me.id, `Alterou os cargos de ${db.users[target].displayName}`);
    scheduleSave(); pushServer(srv);
  });

  function moderate(data, me, perm, fn) {
    const { srv, error } = srvWith(data, me, perm);
    if (error) return fail(error);
    const target = parseId(data.targetId);
    if (!target || !db.users[target] || !srv.members[target]) return fail('Membro não encontrado.');
    if (!outranks(srv, me.id, target)) return fail('Você não pode fazer isso com alguém igual ou acima de você.');
    return fn(srv, target);
  }

  on('member:kick', (data, me) => moderate(data, me, 'KICK_MEMBERS', (srv, target) => {
    if (srv.id === 'srv-geral') return fail('No servidor principal use banimento ou castigo.');
    delete srv.members[target];
    removeFromServerVoice(srv, target);
    addAudit(srv, me.id, `Expulsou ${db.users[target].displayName}`);
    scheduleSave();
    pushServer(srv, [target]);
    emitToUser(target, 'app:notify', { text: `Você foi expulso de ${srv.name}.` });
  }));

  on('member:ban', (data, me) => {
    // quem ofendeu e saiu também pode ser banido, para não voltar pelo convite
    const { srv: daqui, error } = srvWith(data, me, 'BAN_MEMBERS'), saiu = parseId(data.targetId);
    if (!error && saiu && db.users[saiu] && !daqui.members[saiu] && saiu !== me.id && saiu !== daqui.ownerId) {
      if (daqui.bans.includes(saiu)) return ok();
      daqui.bans.push(saiu);
      addAudit(daqui, me.id, `Baniu ${db.users[saiu].displayName} (já tinha saído)`);
      scheduleSave();
      pushServer(daqui);
      return ok();
    }
    return moderate(data, me, 'BAN_MEMBERS', (srv, target) => {
      if (!srv.bans.includes(target)) srv.bans.push(target);
      delete srv.members[target];
      removeFromServerVoice(srv, target);
      addAudit(srv, me.id, `Baniu ${db.users[target].displayName}`);
      scheduleSave();
      pushServer(srv, [target]);
      emitToUser(target, 'app:notify', { text: `Você foi banido de ${srv.name}.` });
    });
  });

  on('member:unban', (data, me) => {
    const { srv, error } = srvWith(data, me, 'BAN_MEMBERS');
    if (error) return fail(error);
    const target = parseId(data.targetId);
    srv.bans = srv.bans.filter(x => x !== target);
    addAudit(srv, me.id, `Removeu o banimento de ${db.users[target]?.displayName || '#' + target}`);
    if (srv.id === 'srv-geral' && contaViva(target)) addMember(srv, target);
    scheduleSave(); pushServer(srv, [target]);
  });

  on('member:timeout', (data, me) => moderate(data, me, 'TIMEOUT_MEMBERS', (srv, target) => {
    const minutes = Math.max(0, Math.min(10080, Number(data.minutes) || 0));
    if (minutes === 0) delete srv.timeouts[target];
    else srv.timeouts[target] = now() + minutes * 60000;
    addAudit(srv, me.id, minutes ? `Deixou ${db.users[target].displayName} de castigo por ${minutes} min` : `Tirou ${db.users[target].displayName} do castigo`);
    scheduleSave(); pushServer(srv);
    if (minutes) { removeFromServerVoice(srv, target); emitToUser(target, 'app:notify', { text: `Você está de castigo em ${srv.name} por ${minutes} min.` }); }
  }));

  // ---------------- BOTS ----------------
  for (const [evento, fazer] of Object.entries(bots.pedidos)) on(evento, fazer, { limit: 15 });

  // ---------------- CANAIS ----------------
  const SEM_CARGO_NO_CANAL = 'Marque um cargo seu em "Quem pode ver", senão você perde o acesso ao canal.';
  on('channel:create', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_CHANNELS');
    if (error) return fail(error);
    if (srv.channels.length >= 100) return fail('Limite de 100 canais.');
    const type = ['text', 'announcement', 'voice'].includes(data.type) ? data.type : 'text';
    let name = cleanName(data.name, 40);
    if (type !== 'voice') name = name.toLowerCase().replace(/\s+/g, '-');
    if (!name) return fail('Dê um nome ao canal.');
    const isPrivate = !!data.isPrivate;
    const ch = {
      id: store.newId('ch'), name, type, isPrivate,
      allowedRoles: isPrivate && Array.isArray(data.allowedRoles) ? srv.roles.map(x => x.id).filter(r => data.allowedRoles.includes(r)) : [],
      slowmode: Math.max(0, Math.min(3600, Number(data.slowmode) || 0)),
      topic: str(data.topic, 200)
    };
    if (!canViewChannel(srv, ch, me.id)) return fail(SEM_CARGO_NO_CANAL);
    srv.channels.push(ch);
    addAudit(srv, me.id, `Criou o canal ${name}`);
    scheduleSave(); pushServer(srv);
    return ok({ channelId: ch.id });
  });

  on('channel:update', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_CHANNELS');
    if (error) return fail(error);
    const ch = srv.channels.find(c => c.id === data.channelId);
    if (!ch || !canViewChannel(srv, ch, me.id)) return fail('Canal não encontrado.');
    // tudo é conferido antes de mudar qualquer campo
    const isPrivate = data.isPrivate !== undefined ? !!data.isPrivate : ch.isPrivate;
    const allowedRoles = !isPrivate ? [] : Array.isArray(data.allowedRoles) ? srv.roles.map(x => x.id).filter(r => data.allowedRoles.includes(r)) : ch.allowedRoles || [];
    if (!canViewChannel(srv, { ...ch, isPrivate, allowedRoles }, me.id)) return fail(SEM_CARGO_NO_CANAL);
    const mover = data.move === 'up' || data.move === 'down';
    const i = srv.channels.indexOf(ch);
    let j = i;
    if (mover) {
      // na tela, texto e voz ficam em listas separadas: pula os da outra lista e os que a pessoa não vê
      const passo = data.move === 'up' ? -1 : 1, voz = ch.type === 'voice';
      do j += passo; while (srv.channels[j] && ((srv.channels[j].type === 'voice') !== voz || !canViewChannel(srv, srv.channels[j], me.id)));
      if (!srv.channels[j]) return fail(data.move === 'up' ? 'Este canal já é o primeiro.' : 'Este canal já é o último.');
    }
    if (data.name !== undefined) {
      let name = cleanName(data.name, 40);
      if (ch.type !== 'voice') name = name.toLowerCase().replace(/\s+/g, '-');
      if (name) ch.name = name;
    }
    if (data.topic !== undefined) ch.topic = str(data.topic, 200);
    Object.assign(ch, { isPrivate, allowedRoles });
    if (data.slowmode !== undefined) ch.slowmode = Math.max(0, Math.min(3600, Number(data.slowmode) || 0));
    if (mover) [srv.channels[i], srv.channels[j]] = [srv.channels[j], srv.channels[i]];
    const editou = ['name', 'topic', 'isPrivate', 'allowedRoles', 'slowmode'].some(k => data[k] !== undefined);
    addAudit(srv, me.id, `${mover && !editou ? 'Moveu' : 'Editou'} o canal ${ch.name}`);
    scheduleSave(); pushServer(srv);
  });

  on('channel:delete', (data, me) => {
    const { srv, error } = srvWith(data, me, 'MANAGE_CHANNELS');
    if (error) return fail(error);
    const ch = srv.channels.find(c => c.id === data.channelId);
    if (!ch || !canViewChannel(srv, ch, me.id)) return fail('Canal não encontrado.');
    for (const sid of Array.from(voiceRooms.get(ch.id)?.keys() || [])) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s); }
    srv.channels = srv.channels.filter(c => c !== ch);
    soltarAnexos(db.messages[ch.id]);
    delete db.messages[ch.id];
    addAudit(srv, me.id, `Excluiu o canal ${ch.name}`);
    scheduleSave(); pushServer(srv);
  });

  // ---------------- VOZ E WEBRTC ----------------
  on('voice:join', (data, me) => {
    const ctx = resolveChannel(data.channelId);
    // conversa privada só vira sala de voz depois que os dois aceitaram a ligação
    const lig = ctx?.kind === 'dm' && ctx.members.includes(me.id) ? ligacaoAtiva(ctx.id) : null;
    if (!lig) {
      if (!ctx || ctx.kind !== 'server' || ctx.ch.type !== 'voice') return fail(ctx?.kind === 'dm' ? 'Essa ligação já terminou.' : 'Sala de voz não encontrada.');
      if ((me.globalMuteUntil || 0) > now()) return fail('Você foi silenciado pela equipe do NiteGR.');
      if (!canViewChannel(ctx.srv, ctx.ch, me.id) || !hasPerm(ctx.srv, me.id, 'CONNECT_VOICE')) return fail('Sem permissão para entrar nesta sala.');
      if (isTimedOut(ctx.srv, me.id)) return fail('Você está de castigo neste servidor.');
      if (ctx.srv.id === 'srv-geral' && !me.regras && !isPlatformAdmin(me.id)) return fail('Leia e aceite as regras no canal regras para poder falar aqui.');
    }
    // Um aparelho fica em uma sala só. Quando a internet pisca, a conexão velha ainda está na sala: ela sai aqui.
    // Na ligação privada vale para a pessoa inteira, porque só cabem dois.
    const velhas = Array.from(voiceRooms).flatMap(([id, room]) => Array.from(room).filter(([sid, st]) => sid !== socket.id && st.uid === me.id
      && ((socket.data.device && io.sockets.sockets.get(sid)?.data.device === socket.data.device) || (lig && id === ctx.id))).map(([sid]) => [id, sid]));
    for (const [id, sid] of velhas) { const s = io.sockets.sockets.get(sid); if (s) leaveVoice(s, { caiu: id === ctx.id }); }
    const target = voiceRooms.get(ctx.id);
    if (target && target.size >= 25 && !target.has(socket.id)) return fail('Esta sala está cheia (máx. 25).');
    leaveVoice(socket, { caiu: !!target?.has(socket.id) });
    if (!voiceRooms.has(ctx.id)) voiceRooms.set(ctx.id, new Map());
    const room = voiceRooms.get(ctx.id);
    const peers = Array.from(room.entries()).map(([socketId, s]) => ({ socketId, uid: s.uid, streaming: s.streaming, streamId: s.streamId, camera: !!s.cameraId, cameraId: s.cameraId }));
    room.set(socket.id, { uid: me.id, muted: !!data.muted, deafened: !!data.deafened, streaming: false, streamId: null, cameraId: null });
    socket.join(`voice:${ctx.id}`);
    socket.to(`voice:${ctx.id}`).emit('voice:peer-joined', { socketId: socket.id, uid: me.id, channelId: ctx.id });
    broadcastVoice(ctx.id);
    if (lig && room.size === 2) { clearTimeout(lig.timer); lig.desde ||= now(); }
    return ok({ channelId: ctx.id, serverId: ctx.srv?.id || null, peers, canStream: !!lig || hasPerm(ctx.srv, me.id, 'STREAM_SCREEN'), telaIphone: telaDoIphone.aoVivo(me.id, ctx.id), segundos: lig?.desde ? Math.round((now() - lig.desde) / 1000) : 0 });
  }, { limit: 10 });

  on('voice:leave', () => leaveVoice(socket));

  on('voice:update', (data, me) => {
    const vr = voiceRoomOf(socket.id);
    if (!vr) return fail('Você não está em uma sala de voz.');
    const st = vr.room.get(socket.id);
    if (data.muted !== undefined) st.muted = !!data.muted;
    if (data.deafened !== undefined) st.deafened = !!data.deafened;
    if (data.streaming !== undefined) {
      const ctx = resolveChannel(vr.channelId);
      if (data.streaming && (!ctx || (ctx.kind === 'server' && !hasPerm(ctx.srv, me.id, 'STREAM_SCREEN')))) return fail('Sem permissão para transmitir a tela aqui.');
      // Clientes novos informam a qualidade; clientes antigos não enviam nada e seguem funcionando.
      if (data.streaming && data.quality) {
        if (!qualidadeCabe(me, data.quality)) return fail('Essa qualidade de transmissão exige um plano GR superior.');
        st.quality = { height: Number(data.quality.height), fps: Number(data.quality.fps), bitrate: Number(data.quality.bitrate) };
      }
      st.streaming = !!data.streaming;
      st.streamId = st.streaming ? str(data.streamId, 100) : null;
      socket.to(`voice:${vr.channelId}`).emit('voice:peer-stream', { socketId: socket.id, streaming: st.streaming, streamId: st.streamId });
    }
    if (data.camera !== undefined) {
      const ctx = resolveChannel(vr.channelId);
      if (data.camera && (!ctx || (ctx.kind === 'server' && !hasPerm(ctx.srv, me.id, 'STREAM_SCREEN')))) return fail('Sem permissão para mostrar vídeo aqui.');
      st.cameraId = data.camera ? str(data.cameraId, 100) || null : null;
      socket.to(`voice:${vr.channelId}`).emit('voice:peer-camera', { socketId: socket.id, camera: !!st.cameraId, cameraId: st.cameraId });
    }
    broadcastVoice(vr.channelId);
  }, { limit: 30 });

  // ---------- tela do iPhone (server/tela.js) ----------
  const pedidoDeTela = (data) => {
    const n = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v)) || min));
    const q = data.qualidade || {};
    return { qualidade: { height: n(q.height, 360, 2160), fps: n(q.fps, 15, 60), bitrate: n(q.bitrate, 500000, 60000000) }, modo: data.modo === 'sharp' ? 'sharp' : 'smooth' };
  };
  on('tela:preparar', (data, me) => {
    const vr = voiceRoomOf(socket.id), ctx = vr && resolveChannel(vr.channelId);
    if (!ctx) return fail('Entre em uma sala de voz para transmitir.');
    if (ctx.kind === 'server' && !hasPerm(ctx.srv, me.id, 'STREAM_SCREEN')) return fail('Sem permissão para transmitir a tela aqui.');
    const pedido = pedidoDeTela(data);
    if (!qualidadeCabe(me, pedido.qualidade)) return fail('Essa qualidade de transmissão exige um plano GR superior.');
    const t = telaDoIphone.preparar({ uid: me.id, canal: vr.channelId, ...pedido, som: data.som !== false });
    return ok({ id: t.id, passe: t.passe });
  }, { limit: 10 });
  on('tela:ajustar', (data, me) => {
    const mudanca = {};
    if (data.qualidade) {
      Object.assign(mudanca, pedidoDeTela(data));
      if (!qualidadeCabe(me, mudanca.qualidade)) return fail('Essa qualidade de transmissão exige um plano GR superior.');
    }
    if (data.som !== undefined) mudanca.som = !!data.som;
    if (!telaDoIphone.ajustar(me.id, mudanca)) return fail('A transmissão já acabou.');
  }, { limit: 20 });
  on('tela:marca', (data, me) => { telaDoIphone.marca(me.id, data.ligada); }, { limit: 20 });
  on('tela:parar', (data, me) => { telaDoIphone.parar(me.id, null, 'pedido'); }, { limit: 20 });
  on('tela:sinal', (data, me) => { telaDoIphone.responder(socket.id, me.id, data); }, { limit: 400 });

  on('voice:soundboard', (data, me) => {
    const vr = voiceRoomOf(socket.id);
    if (!vr) return fail('Entre em uma sala de voz primeiro.');
    const soundId = str(data.soundId, 40);
    const meu = (me.sons || []).find(s => s.id === soundId);
    if (!meu && soundId !== 'sound-free' && !me.inventory.includes(soundId)) return fail('Você não tem este som.');
    if (!cooldown(`sb:${me.id}`, 3000)) return fail('Espere alguns segundos entre um som e outro.');
    io.to(`voice:${vr.channelId}`).emit('voice:play-sound', { soundId, som: meu?.som, uid: me.id });
  }, { limit: 10 });
  on('voice:stop-sound', (data, me) => {
    const vr = voiceRoomOf(socket.id);
    if (vr) io.to(`voice:${vr.channelId}`).emit('voice:stop-sound', { uid: me.id });
  }, { limit: 10 });

  // Sons próprios: o arquivo já veio por /api/upload, aqui ele entra na conta
  on('sons:guardar', (data, me) => {
    const id = str(data.arquivo, 24), meta = /^[0-9a-f]{24}$/.test(id) && Object.hasOwn(db.uploads, id) ? db.uploads[id] : null;
    if (!meta || meta.ownerId !== me.id || meta.semUso) return fail('Arquivo não encontrado. Envie de novo.');
    const recusar = (m) => { limpeza.soltar(id); return fail(m); };
    if ((me.sons ||= []).length >= 20) return recusar('Você já tem 20 sons. Remova um para adicionar outro.');
    if (meta.size > 15 * 1048576) return recusar('O som pode ter até 15 MB.');
    if (!/^audio\//.test(meta.mime) || !store.ALLOWED_INLINE.test(meta.mime) || !store.pareceSom(store.uploadPath(id))) return recusar('Escolha um arquivo MP3, WAV, OGG ou M4A.');
    me.sons.push({ id: `meu-${crypto.randomBytes(6).toString('hex')}`, nome: cleanName(data.nome, 40) || 'Som', som: `/uploads/${id}` });
    scheduleSave();
    pushMe(me.id);
    return ok({ sons: me.sons });
  }, { limit: 10 });
  on('sons:tirar', (data, me) => {
    const som = (me.sons || []).find(s => s.id === data.id);
    if (!som) return fail('Som não encontrado.');
    me.sons = me.sons.filter(s => s !== som);
    limpeza.soltar(som.som);
    scheduleSave();
    pushMe(me.id);
  }, { limit: 20 });

  // ---------------- LIGAÇÕES PRIVADAS ----------------
  on('call:start', (data, me) => {
    const id = parseId(data.id);
    const alvo = id && db.users[id];
    if (!alvo || id === me.id) return fail('Usuário inválido.');
    if (me.blocked.includes(id)) return fail('Você bloqueou esta pessoa. Desbloqueie para ligar.');
    if (alvo.blocked.includes(me.id) || !me.friends.includes(id)) return fail('Só dá para ligar para quem é seu amigo.');
    if ((me.globalMuteUntil || 0) > now()) return fail('Você foi silenciado pela equipe do NiteGR e não pode ligar agora.');
    const minha = ligacaoDe(me.id);
    // os dois ligaram ao mesmo tempo: vira uma ligação só, já atendida
    if (minha && !minha.ativa && minha.de === id) return atender(minha, me);
    // fechou o app no meio da ligação e voltou: a antiga não prende quem já não está nela
    const nela = minha && (!minha.ativa || Array.from(voiceRooms.get(minha.canal)?.keys() || []).some(sid => io.sockets.sockets.get(sid)?.data.uid === me.id));
    if (nela) return fail('Você já está em uma ligação.');
    if (minha) encerrarLigacao(minha, 'caiu');
    const seguidas = (insistencia.get(`${me.id}>${id}`) || []).filter(t => now() - t < 5 * 60000);
    if (seguidas.length >= 5) return fail('Você já ligou várias vezes. Espere alguns minutos antes de tentar de novo.');
    const canal = 'dm:' + [me.id, id].sort((a, b) => a - b).join(':');
    const l = { id: store.newId('lig'), de: me.id, para: id, sidDe: socket.id, canal, ativa: false, desde: 0, ate: now() + TOQUE_MS, timer: null };
    if (ligacaoDe(id)) { ligacaoPerdida(l); return ok({ motivo: 'ocupado', canal }); }
    if (alvo.status === 'dnd') { ligacaoPerdida(l); return ok({ motivo: 'nao-perturbe', canal }); }
    // Offline e invisível tocam do mesmo jeito: assim a ligação não entrega quem está invisível.
    ligacoes.set(l.id, l);
    l.timer = setTimeout(() => encerrarLigacao(l, 'sem-resposta'), TOQUE_MS);
    emitToUser(id, 'call:incoming', ligacaoPublica(l));
    espera.tocar(id);
    return ok({ ligacao: ligacaoPublica(l) });
  }, { limit: 8 });

  function atender(l, me) {
    l.ativa = true;
    insistencia.delete(`${l.de}>${l.para}`);
    esperarVolta(l); // os dois têm esse tempo para entrar na sala
    // o toque para nos outros aparelhos de quem atendeu
    socket.to(`user:${me.id}`).emit('call:end', { id: l.id, motivo: 'outro-aparelho' });
    io.to(l.sidDe).emit('call:accepted', { id: l.id, canal: l.canal });
    return ok({ ligacao: ligacaoPublica(l), atendida: true });
  }
  on('call:accept', (data, me) => {
    const l = ligacoes.get(str(data.id, 60));
    if (!l || l.para !== me.id || l.ativa) return fail('Essa ligação já terminou.');
    return atender(l, me);
  });

  // recusar, cancelar enquanto toca ou desligar
  on('call:hangup', (data, me) => {
    const l = ligacoes.get(str(data.id, 60));
    if (!l || ![l.de, l.para].includes(me.id)) return ok();
    encerrarLigacao(l, l.ativa ? 'fim' : l.para === me.id ? 'recusada' : 'cancelada');
  });

  on('webrtc:signal', (data) => {
    const vr = voiceRoomOf(socket.id);
    const to = str(data.to, 40);
    if (!vr || !vr.room.has(to) || to === socket.id) return;
    const payload = { from: socket.id, ...telaDoIphone.limparSinal(data) };
    io.to(to).emit('webrtc:signal', payload);
  }, { limit: 400 });

  // ====================== PAINEL ADM DA PLATAFORMA (IDs fixos + promovidos) ======================
  function adminOn(event, handler, opts = {}) {
    on(event, (data, me) => {
      if (!isPlatformAdmin(me.id)) return fail('Só a equipe do NiteGR pode fazer isso.');
      return handler(data, me);
    }, { limit: 40, flush: true, ...opts });
  }
  // alvo válido? (ninguém mexe no #1; só o #1 mexe em outros ADMs)
  function adminTarget(data, me, { allowSelf = true } = {}) {
    const id = parseId(data.id);
    const u = id && db.users[id];
    if (!u) return { error: 'Nenhuma conta com esse número.' };
    if (u.apagada) return { error: 'Esta conta foi apagada pela própria pessoa.' };
    if (!allowSelf && id === me.id) return { error: 'Você não pode fazer isso com a sua própria conta.' };
    if (id !== me.id && isPlatformAdmin(id) && (id === '1' || me.id !== '1')) return { error: 'Só o criador (#1) pode fazer isso com outro ADM, e ninguém mexe no #1.' };
    return { u };
  }
  const banView = (b) => ({ ...b, userName: b.uid ? db.users[b.uid]?.displayName : null, byName: b.byId === 'auto' ? 'Moderação automática' : db.users[b.byId]?.displayName || '—', activeNow: banIsActive(b) });

  adminOn('admin:overview', (data, me) => {
    moderation.checkInstalled();
    let msgCount = 0;
    for (const list of Object.values(db.messages)) msgCount += list.length;
    const uploadsBytes = Object.values(db.uploads).reduce((a, x) => a + (x.size || 0), 0);
    const users = Object.values(db.users).filter(u => !u.apagada);
    return ok({
      stats: {
        users: users.length,
        online: presence.size,
        newToday: users.filter(u => now() - (u.createdAt || 0) < 86400000).length,
        servers: db.servers.length,
        messages: msgCount,
        uploadsBytes,
        bansActive: db.platformBans.filter(banIsActive).length,
        grActive: users.filter(u => grTier(u) !== 'none').length,
        pixPending: db.meta.pixOrders.filter(o => o.status === 'under_review').length
      },
      automod: db.meta.automod,
      automodStatus: moderation.state,
      announcement: db.meta.announcement,
      ligarNoErro: db.meta.ligarNoErro !== false,
      admins: platformAdmins().map(id => ({ id, name: db.users[id]?.displayName || null, fixed: isFixedAdmin(id), online: isOnline(id) })),
      canPromote: isFixedAdmin(me.id),
      canDemote: me.id === '1',
      database: dbInfo(),
      appVersion: APP_VERSION,
      release: VERSION,
      flags: db.flags.slice(0, 40).map(f => ({ ...f, userName: db.users[f.uid]?.displayName || '—', banActive: !!(f.banId && db.platformBans.find(b => b.id === f.banId && banIsActive(b))) }))
    });
  });

  adminOn('admin:hoje', (data, me) => ok({
    ...hoje.resumo(isFixedAdmin(me.id) ? null : me.id),
    saude: {
      gravando: !saveFailing, ephemeral: DISCO_VOLATIL, baixadoEm: db.meta.backupBaixadoEm || 0, turn: TURN_URLS.length > 0,
      // só o dono consegue resolver, e não convém contar para o resto da equipe
      semChave: me.id === '1' && DISCO_VOLATIL && !OWNER_KEY
    }
  }), { flush: false });

  adminOn('admin:promote', (data, me) => {
    if (!isFixedAdmin(me.id)) return fail(`Só os ADMs fixos (${FIXED_ADMINS.map(x => '#' + x).join(', ')}) podem promover alguém.`);
    const id = parseId(data.id);
    const u = id && db.users[id];
    if (!u) return fail('Nenhuma conta com esse número.');
    if (u.apagada) return fail('Esta conta foi apagada pela própria pessoa.');
    if (isPlatformAdmin(id)) return fail(`${u.displayName} #${id} já é ADM.`);
    if (activeBan({ uid: id })) return fail('Essa conta está banida. Remova o ban antes de promover.');
    db.meta.extraAdmins.push(id);
    applyAdminChange(id, db.users[me.id]?.displayName);
    adminLog(me.id, `Promoveu ${u.displayName} #${id} para ADM do NiteGR`, id);
    scheduleSave();
    return ok({ text: `${u.displayName} #${id} agora é ADM do NiteGR.` });
  });

  adminOn('admin:demote', (data, me) => {
    if (me.id !== '1') return fail('Só o criador (#1) pode tirar o cargo de ADM.');
    const id = parseId(data.id);
    const u = id && db.users[id];
    if (!u) return fail('Nenhuma conta com esse número.');
    if (isFixedAdmin(id)) return fail(`Os ADMs fixos (${FIXED_ADMINS.map(x => '#' + x).join(', ')}) não perdem o cargo pelo painel.`);
    if (!db.meta.extraAdmins.includes(id)) return fail('Essa conta não é ADM.');
    db.meta.extraAdmins = db.meta.extraAdmins.filter(x => x !== id);
    applyAdminChange(id, db.users[me.id]?.displayName);
    adminLog(me.id, `Tirou o cargo de ADM de ${u.displayName} #${id}`, id);
    scheduleSave();
    return ok({ text: `${u.displayName} #${id} não é mais ADM.` });
  });

  adminOn('admin:backup', (data, me) => {
    if (!isFixedAdmin(me.id)) return fail('Só os ADMs fixos podem fazer backup.');
    try {
      writeNow();
      const name = persist.backup('manual');
      adminLog(me.id, 'Fez um backup do banco de dados');
      return ok({ text: `Backup salvo: ${name}`, database: dbInfo() });
    } catch (e) { return fail('Não deu para fazer o backup: ' + e.message); }
  });

  adminOn('admin:force-update', (data, me) => {
    APP_VERSION = computeVersion();
    io.emit('app:version', { version: APP_VERSION, force: true });
    adminLog(me.id, 'Mandou todo mundo atualizar o app');
    return ok({ text: 'Todo mundo que está online vai recarregar o app (quem está em call recarrega ao sair).' });
  });

  adminOn('admin:users', (data) => {
    const q = str(data.query, 60).trim().toLowerCase().replace(/^#/, '');
    const list = Object.values(db.users).filter(u => !u.apagada).filter(u => !q || u.id === q || u.displayName.toLowerCase().includes(q) || (u.legacyUsername || '').toLowerCase().includes(q))
      .sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 60)
      .map(u => ({ id: u.id, displayName: u.displayName, online: isOnline(u.id), banned: !!activeBan({ uid: u.id }), isAdmin: isPlatformAdmin(u.id), gr: grTier(u) }));
    return ok({ users: list });
  });

  adminOn('admin:inspect', (data, me) => {
    const id = parseId(data.id);
    const u = id && db.users[id];
    if (!u) return fail('Nenhuma conta com esse número.');
    if (u.apagada) return fail('Esta conta foi apagada pela própria pessoa.');
    let messages = 0;
    for (const list of Object.values(db.messages)) for (const m of list) if (m.authorId === u.id) messages++;
    const uploads = Object.values(db.uploads).filter(x => x.ownerId === u.id);
    const sessions = Object.values(db.sessions).filter(x => x.uid === u.id).map(x => ({ device: x.device, ip: x.ip, lastSeen: x.lastSeen, shell: x.shell || null }));
    return ok({
      user: {
        profile: publicProfile(u),
        realStatus: u.status,
        online: isOnline(u.id),
        legacyUsername: u.legacyUsername || null,
        createdAt: u.createdAt, lastSeen: u.lastSeen,
        ips: u.ips, devices: u.devices, sessions,
        points: u.points, xp: u.xp, level: levelFromXp(u.xp),
        gr: { ...u.gr, active: grTier(u) },
        inventory: u.inventory, equipped: u.equipped,
        friends: u.friends.length, blocked: u.blocked.length,
        servers: db.servers.filter(s => s.members[u.id]).map(s => ({ id: s.id, name: s.name, owner: s.ownerId === u.id })),
        reportsAgainst: (u.id === me.id && !isFixedAdmin(me.id) ? [] : db.reports.filter(r => r.targetId === u.id)).slice(0, 20).map(r => ({ category: r.category, reason: r.reason, messageContent: r.messageContent, createdAt: r.createdAt, reporter: db.users[r.reporterId]?.displayName })),
        bans: db.platformBans.filter(b => b.uid === u.id).map(banView),
        flags: db.flags.filter(f => f.uid === u.id).slice(0, 20),
        messages, uploads: uploads.length, uploadsBytes: uploads.reduce((a, x) => a + x.size, 0),
        globalMuteUntil: u.globalMuteUntil || 0,
        passwordMode: u.password?.mode, passwordExpiresAt: u.password?.expiresAt || 0,
        recoveryCodesLeft: (u.recoveryCodes || []).filter(c => !c.used).length,
        isAdmin: isPlatformAdmin(u.id), isFixedAdmin: isFixedAdmin(u.id), isCreator: !!u.isCreator
      }
    });
  });

  adminOn('admin:set-points', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    const amount = Math.floor(Number(data.amount));
    if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return fail('Valor inválido.');
    const before = u.points;
    if (data.mode === 'add') u.points += amount;
    else if (data.mode === 'sub') u.points = Math.max(0, u.points - amount);
    else u.points = amount;
    adminLog(me.id, `Cristais de ${u.displayName} #${u.id}: ${before} → ${u.points}`, u.id);
    scheduleSave(); pushMe(u.id);
    emitToUser(u.id, 'wallet:update', { points: u.points, added: u.points - before, reason: 'admin' });
    return ok({ text: `${u.displayName} agora tem ${u.points.toLocaleString('pt-BR')} cristais.` });
  });

  adminOn('admin:set-gr', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    const tier = catalog.GR_TIER_ORDER.includes(data.tier) ? data.tier : null;
    if (!tier) return fail('Plano inválido.');
    const prevBonus = u.gr.bonusTier;
    if (tier === 'none') u.gr = { tier: 'none', expiresAt: 0, lifetime: false };
    else if (data.lifetime) u.gr = { tier, expiresAt: 0, lifetime: true };
    else {
      const days = Math.max(1, Math.min(3650, Number(data.days) || 30));
      u.gr = { tier, expiresAt: now() + days * 86400000, lifetime: false };
    }
    if (prevBonus) u.gr.bonusTier = prevBonus;
    const bonus = tier === 'none' ? 0 : grantTierBonus(u, catalog.GR_TIERS[tier]);
    const label = tier === 'none' ? 'nenhum' : `${catalog.GR_TIERS[tier].name}${u.gr.lifetime ? ' vitalício' : ` até ${new Date(u.gr.expiresAt).toLocaleDateString('pt-BR')}`}`;
    adminLog(me.id, `Definiu o GR de ${u.displayName} #${u.id}: ${label}`, u.id);
    scheduleSave(); pushMe(u.id); pushProfile(u.id);
    if (tier !== 'none') emitToUser(u.id, 'app:notify', { text: `A equipe do NiteGR ativou ${label} para você!${bonus ? ` E ${bonus.toLocaleString('pt-BR')} cristais de bônus.` : ''}` });
    return ok({ text: `GR de ${u.displayName}: ${label}.${bonus ? ` +${bonus.toLocaleString('pt-BR')} cristais de bônus.` : ''}` });
  });

  adminOn('admin:pix-list', () => {
    let changed = false;
    for (const o of db.meta.pixOrders) {
      if (o.status === 'awaiting_payment' && o.expiresAt <= now()) { o.status = 'expired'; changed = true; }
    }
    if (changed) scheduleSave();
    // os que esperam conferência vêm todos, por mais antigos que sejam
    const todos = db.meta.pixOrders.slice().sort((a, b) => b.createdAt - a.createdAt), emConferencia = todos.filter(o => o.status === 'under_review');
    const orders = [...emConferencia, ...todos.filter(o => o.status !== 'under_review').slice(0, 100)].map(o => ({
      ...o,
      userName: db.users[o.uid]?.displayName || '—',
      toName: o.to && o.to !== o.uid ? db.users[o.to]?.displayName || '—' : null,
      tierName: catalog.GR_TIERS[o.tier]?.name || o.tier,
      expired: o.expiresAt <= now() && o.status === 'awaiting_payment'
    }));
    return ok({ orders, pending: emConferencia.length });
  });

  // Dados do recebedor e preços: só o #1. Pedidos já criados mantêm o valor cobrado.
  adminOn('admin:pix-config', (data, me) => {
    if (me.id !== '1') return fail('Só o criador (#1) pode ver e mudar os dados do Pix.');
    if (!data.save) return ok({ config: pixConfig() });
    const name = pix.sanitize(data.name, 25), city = pix.sanitize(data.city, 15);
    if (name.length < 2) return fail('Escreva o nome de quem recebe (letras e números, até 25 caracteres).');
    if (city.length < 2) return fail('Escreva a cidade (letras, até 15 caracteres).');
    const prices = {};
    for (const [id, current] of Object.entries(pixConfig().prices)) {
      const raw = data.prices?.[id];
      const value = raw === undefined ? current : Number(String(raw).trim().replace(',', '.'));
      if (!(value >= 0.01 && value <= 9999) || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
        return fail(`Preço inválido em ${catalog.GR_TIERS[id].name}. Use um valor entre R$ 0,01 e R$ 9.999,00, com até 2 casas.`);
      }
      prices[id] = Math.round(value * 100) / 100;
    }
    db.meta.pix = { name, city, prices };
    adminLog(me.id, `Mudou os dados do Pix: ${name} / ${city}; ${Object.entries(prices).map(([id, v]) => `${catalog.GR_TIERS[id].name} R$ ${v.toFixed(2)}`).join(', ')}`);
    scheduleSave();
    pushCatalog();
    return ok({ text: 'Dados do Pix salvos. Valem para os próximos pedidos.', config: pixConfig() });
  });

  adminOn('admin:pix-approve', (data, me) => {
    const id = str(data.orderId, 60);
    const order = id && db.meta.pixOrders.find(o => o.id === id);
    if (!order) return fail('Pedido não encontrado.');
    if (order.status === 'approved') return fail('Esse pedido já foi aprovado.');
    if (order.status !== 'under_review') return fail('O usuário ainda não marcou "Já paguei".');
    const buyer = db.users[order.uid];
    if (!buyer) return fail('A conta do comprador não existe mais.');
    const target = (order.to && db.users[order.to]) || buyer;
    if (buyer.apagada || target.apagada) return fail('Uma das contas deste pedido foi apagada. Recuse o pedido e devolva o Pix.');
    const tier = own(catalog.GR_TIERS, order.tier);
    if (!tier || tier.id === 'none') return fail('O plano deste pedido é inválido.');
    const result = activateGR(buyer, target, tier, { chargePoints: false });
    if (!result.ok) {
      order.note = result.error;
      return fail(`Não foi possível ativar: ${result.error}. Confira a conta antes de tentar de novo ou reembolse o Pix.`);
    }
    order.status = 'approved';
    order.approvedBy = me.id;
    order.approvedAt = now();
    order.note = '';
    adminLog(me.id, `Aprovou Pix de ${buyer.displayName} #${buyer.id}: ${tier.name}${order.to && order.to !== buyer.id ? ` para ${target.displayName} #${target.id}` : ''}`, buyer.id);
    emitToUser(buyer.id, 'app:notify', { text: `Pagamento Pix aprovado! ${result.text}` });
    emitToUser(order.uid, 'pix:update', { orderId: order.id, status: order.status });
    hoje.mudou();
    return ok({ text: `Pix aprovado. ${result.text}` });
  });

  adminOn('admin:pix-reject', (data, me) => {
    const id = str(data.orderId, 60);
    const order = id && db.meta.pixOrders.find(o => o.id === id);
    if (!order) return fail('Pedido não encontrado.');
    if (order.status === 'approved') return fail('Esse pedido já foi aprovado.');
    if (order.status !== 'under_review' && order.status !== 'awaiting_payment') return fail('Esse pedido já foi encerrado.');
    const reason = str(data.reason, 200).trim() || 'Pagamento não conferido';
    order.status = 'rejected';
    order.note = reason;
    adminLog(me.id, `Recusou Pix de #${order.uid}: ${reason}`, order.uid);
    emitToUser(order.uid, 'app:notify', { text: `Seu pedido Pix não foi aprovado: ${reason}` });
    emitToUser(order.uid, 'pix:update', { orderId: order.id, status: order.status });
    hoje.mudou();
    return ok({ text: 'Pedido recusado e comprador avisado.' });
  });

  adminOn('admin:ban', (data, me) => {
    const scope = { account: !!data.scope?.account, ip: !!data.scope?.ip, device: !!data.scope?.device };
    if (!scope.account && !scope.ip && !scope.device) return fail('Escolha pelo menos um tipo de banimento.');
    const minutes = data.minutes === null || data.minutes === 'perm' ? null : Math.max(1, Math.min(5256000, Number(data.minutes) || 0));
    if (minutes === 0) return fail('Duração inválida.');
    const reason = str(data.reason, 200).trim() || 'Violação das regras';
    let target = null;
    if (data.id) {
      const r = adminTarget(data, me, { allowSelf: false });
      if (r.error) return fail(r.error);
      target = r.u;
    }
    const ip = data.ip ? normIp(str(data.ip, 60).trim()) : null;
    const dev = data.device ? str(data.device, 80).trim() : null;
    if (!target && !ip && !dev) return fail('Informe um número, um IP ou um serial.');
    if (ip && protectedIdentity('ip', ip)) return fail('Esse IP é usado por um ADM ou é local; não dá para banir.');
    if (dev && protectedIdentity('device', dev)) return fail('Esse serial pertence a um ADM; não dá para banir.');
    const ban = createPlatformBan({ uid: target?.id || null, ip, device: dev, scope: target ? scope : { account: false, ip: !!ip, device: !!dev }, minutes, reason, byId: me.id });
    if (target && scope.ip && !ban.ip) ban.note = 'IP não aplicado (local ou de ADM)';
    const what = [ban.account && 'conta', ban.ip && `IP ${ban.ip}`, ban.device && 'serial'].filter(Boolean).join(' + ');
    adminLog(me.id, `Baniu ${target ? `${target.displayName} #${target.id}` : 'identidade'} (${what}) ${minutes ? `por ${minutes} min` : 'permanentemente'}: ${reason}`, target?.id || null);
    scheduleSave();
    return ok({ text: `Banimento aplicado (${what || 'nada aplicável'}).`, ban: banView(ban) });
  });

  adminOn('admin:bans', (data) => {
    const filter = data.filter || 'active';
    let list = db.platformBans;
    if (filter === 'active') list = list.filter(banIsActive);
    if (filter === 'auto') list = list.filter(b => b.auto);
    return ok({ bans: list.slice(0, 300).map(b => ({ ...banView(b), flag: b.flagId ? db.flags.find(f => f.id === b.flagId) || null : null })) });
  });

  adminOn('admin:unban', (data, me) => {
    const ban = db.platformBans.find(b => b.id === str(data.banId, 60));
    if (!ban) return fail('Banimento não encontrado.');
    if (!ban.active) return fail('Esse banimento já foi removido.');
    // a conta pode ter mais de um: sai com todos, senão continuaria sem entrar
    const todos = db.platformBans.filter(b => b === ban || (ban.uid && b.uid === ban.uid && banIsActive(b)));
    for (const b of todos) Object.assign(b, { active: false, liftedBy: me.id, liftedAt: now() });
    adminLog(me.id, `Removeu o banimento de ${ban.uid ? `${db.users[ban.uid]?.displayName} #${ban.uid}` : ban.ip || 'serial'}${ban.auto ? ' (era automático)' : ''}${todos.length > 1 ? ` (${todos.length} banimentos)` : ''}`, ban.uid);
    scheduleSave();
    return ok({ text: 'Banimento removido. A pessoa já pode entrar de novo.' });
  });

  adminOn('admin:mute', (data, me) => {
    const { u, error } = adminTarget(data, me, { allowSelf: false });
    if (error) return fail(error);
    const minutes = Math.max(0, Math.min(525600, Number(data.minutes) || 0));
    u.globalMuteUntil = minutes ? now() + minutes * 60000 : 0;
    if (minutes) for (const srv of db.servers) removeFromServerVoice(srv, u.id);
    adminLog(me.id, minutes ? `Silenciou ${u.displayName} #${u.id} por ${minutes} min` : `Tirou o silêncio de ${u.displayName} #${u.id}`, u.id);
    scheduleSave(); pushMe(u.id);
    if (minutes) emitToUser(u.id, 'app:notify', { text: `A equipe do NiteGR te silenciou por ${minutes} min.` });
    return ok({ text: minutes ? `${u.displayName} silenciado por ${minutes} min.` : 'Silêncio removido.' });
  });

  adminOn('admin:reset-password', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    const temp = store.generateTempPassword();
    u.password = { hash: store.hashPassword(temp), mode: 'temp', expiresAt: now() + 3 * 86400000, history: [u.password?.hash, ...(u.password?.history || [])].filter(Boolean).slice(0, 5), changedAt: now() };
    for (const [k, s] of Object.entries(db.sessions)) if (s.uid === u.id) delete db.sessions[k];
    for (const sid of Array.from(presence.get(u.id) || [])) { const sk = io.sockets.sockets.get(sid); if (sk) { sk.emit('auth:revoked'); sk.disconnect(true); } }
    adminLog(me.id, `Gerou senha temporária para ${u.displayName} #${u.id}`, u.id);
    scheduleSave();
    return ok({ tempPassword: temp, text: 'Senha temporária gerada. Todas as sessões da pessoa foram encerradas.' });
  });

  adminOn('admin:logout', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    for (const [k, s] of Object.entries(db.sessions)) if (s.uid === u.id) delete db.sessions[k];
    for (const sid of Array.from(presence.get(u.id) || [])) { const sk = io.sockets.sockets.get(sid); if (sk) { sk.emit('auth:revoked'); sk.disconnect(true); } }
    adminLog(me.id, `Desconectou todas as sessões de ${u.displayName} #${u.id}`, u.id);
    scheduleSave();
    return ok({ text: 'Sessões encerradas.' });
  });

  adminOn('admin:edit-profile', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    const changes = [];
    if (data.displayName !== undefined) { const n = cleanName(data.displayName); if (n.length < 2) return fail('Nome muito curto.'); u.displayName = n; changes.push('nome'); }
    limpeza.soltar(data.clearAvatar && u.avatar, data.clearBanner && u.banner);
    if (data.clearAvatar) { u.avatar = ''; changes.push('avatar'); }
    if (data.clearBanner) { u.banner = ''; changes.push('banner'); }
    if (data.clearAbout) { u.about = ''; u.customStatus = ''; changes.push('sobre mim'); }
    if (!changes.length) return fail('Nada para mudar.');
    adminLog(me.id, `Editou o perfil de ${u.displayName} #${u.id} (${changes.join(', ')})`, u.id);
    scheduleSave(); pushMe(u.id); pushProfile(u.id);
    return ok({ text: 'Perfil atualizado.' });
  });

  adminOn('admin:give-item', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    const item = findItem(data.itemId);
    if (!item) return fail('Item não encontrado.');
    if (data.remove) {
      u.inventory = u.inventory.filter(i => i !== item.id);
      if (u.equipped[item.category] === item.id) u.equipped[item.category] = null;
    } else if (!u.inventory.includes(item.id)) u.inventory.push(item.id);
    adminLog(me.id, `${data.remove ? 'Tirou' : 'Deu'} o item ${item.name} ${data.remove ? 'de' : 'para'} ${u.displayName} #${u.id}`, u.id);
    scheduleSave(); pushMe(u.id); pushProfile(u.id);
    return ok({ text: data.remove ? 'Item removido.' : 'Item entregue.' });
  });

  adminOn('admin:purge-messages', (data, me) => {
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    let count = 0;
    for (const [chId, list] of Object.entries(db.messages)) {
      const kept = list.filter(m => !(m.authorId === u.id && !m.isSystem && !m.isBot));
      count += list.length - kept.length;
      if (kept.length < list.length) soltarAnexos(list.filter(m => m.authorId === u.id));
      db.messages[chId] = kept;
      // o que ficou de outras pessoas: saem as respostas dela nos tópicos e o que foi citado dela
      const ctx = resolveChannel(chId);
      for (const m of kept) {
        const respostas = (m.thread || []).filter(r => r.authorId === u.id), citada = m.replyTo?.authorId === u.id && !m.replyTo.botName;
        if (!respostas.length && !citada) continue;
        if (respostas.length) {
          limpeza.soltar(...respostas.map(r => r.content));
          m.thread = m.thread.filter(r => r.authorId !== u.id);
          count += respostas.length;
        }
        if (citada) m.replyTo = { ...m.replyTo, content: 'Mensagem apagada' };
        persist.markMessage(chId, m.id);
        if (ctx) deliver(ctx, 'message:updated', { channelId: chId, message: m });
      }
    }
    adminLog(me.id, `Apagou ${count} mensagens de ${u.displayName} #${u.id}`, u.id);
    scheduleSave();
    emitToAll('messages:purged', { uid: u.id });
    return ok({ text: `${count} mensagem(ns) apagada(s).` });
  });

  adminOn('admin:notice', (data, me) => {
    const text = str(data.text, 500).trim();
    if (!text) return fail('Escreva o aviso.');
    const notice = { id: msgId(), text, createdAt: now(), from: me.displayName };
    if (data.id === 'all') {
      emitToAll('app:notice', notice);
      adminLog(me.id, `Enviou aviso para todos online: ${text.slice(0, 80)}`);
      return ok({ text: 'Aviso enviado para quem está online.' });
    }
    const { u, error } = adminTarget(data, me);
    if (error) return fail(error);
    if (isOnline(u.id)) emitToUser(u.id, 'app:notice', notice);
    else { u.notices.push(notice); u.notices = u.notices.slice(-20); scheduleSave(); }
    adminLog(me.id, `Enviou aviso para ${u.displayName} #${u.id}: ${text.slice(0, 80)}`, u.id);
    return ok({ text: isOnline(u.id) ? 'Aviso entregue.' : 'A pessoa está offline; o aviso aparece quando ela entrar.' });
  });

  on('app:erro', (data, me) => {
    // uma pessoa consegue tocar a ligação do dono no máximo uma vez por dia
    if (me.id !== '1' && cota(`erro:${me.id}`, 1, 86400000)) avisarDono('cliente', `Conta #${me.id}: ${str(data.texto, 160)}`);
    return ok();
  }, { limit: 3 });
  adminOn('admin:ligacao', (data, me) => {
    if (me.id !== '1') return fail('Só o dono (#1) recebe a ligação de aviso.');
    if (data.teste) { avisarDono('teste'); return ok(); }
    db.meta.ligarNoErro = !!data.ligado;
    scheduleSave();
    return ok({ text: data.ligado ? 'Combinado: eu te ligo se der erro.' : 'Ligação de aviso desligada.' });
  });

  adminOn('admin:support-list', () => ok({ tickets: db.tickets.slice(0, 500).map(visitante.paraEquipe) }));

  adminOn('admin:support-update', (data, me) => {
    const t = db.tickets.find(x => x.id === str(data.id, 60));
    if (!t) return fail('Pedido não encontrado.');
    const text = str(data.text, 1500).trim();
    if (data.status !== undefined && !TICKET_STATUS.includes(data.status)) return fail('Situação inválida.');
    if (data.status === undefined && !text) return fail('Escreva a resposta.');
    const antes = t.status;
    if (data.status !== undefined) t.status = data.status;
    if (text) {
      t.replies.push({ by: 'equipe', text, at: now() });
      if (t.status === 'novo') t.status = 'analisando';
    }
    t.updatedAt = now();
    adminLog(me.id, `${text ? 'Respondeu' : 'Atualizou'} o pedido "${t.title}" (${t.status})`, t.uid);
    if (text) respondeuPedido(t);
    else if (t.status !== antes && ['feito', 'recusado'].includes(t.status)) avisoDoPedido(t, `Seu pedido "${t.title}" mudou de situação.`);
    scheduleSave();
    const visto = t.visitante ? visitante.paraEquipe(t) : t;
    (t.uid ? io.to(`user:${t.uid}`) : io).to('platform-admins').emit('support:changed', { ticket: visto, resposta: !!text, situacao: data.status !== undefined });
    hoje.mudou();
    return ok({ ticket: visto });
  });

  mural.registrar(on, adminOn);
  galeria.registrar(on);

  adminOn('admin:announcement', (data, me) => {
    const text = str(data.text, 300).trim();
    db.meta.announcement = text ? { id: msgId(), text, createdAt: now(), by: me.displayName } : null;
    adminLog(me.id, text ? `Publicou o comunicado: ${text.slice(0, 80)}` : 'Removeu o comunicado');
    scheduleSave();
    emitToAll('app:announcement', db.meta.announcement);
    return ok({ text: text ? 'Comunicado publicado para todos.' : 'Comunicado removido.' });
  });

  adminOn('admin:automod', (data, me) => {
    const am = db.meta.automod;
    if (data.enabled !== undefined) am.enabled = !!data.enabled;
    for (const k of ['sexual', 'gore']) {
      if (!data[k]) continue;
      if (['ban', 'block', 'off'].includes(data[k].action)) am[k].action = data[k].action;
      const th = Number(data[k].threshold);
      if (th >= 0.5 && th <= 0.99) am[k].threshold = th;
    }
    // Moderação não carrega modelos no boot nem ao ligar: eles sobem na primeira
    // imagem enviada e são descarregados sozinhos depois de alguns minutos sem uso.
    if (!am.enabled || (am.sexual.action === 'off' && am.gore.action === 'off')) moderation.unload().catch(() => {});
    adminLog(me.id, `Ajustou a moderação automática (${am.enabled ? 'ligada' : 'desligada'})`);
    scheduleSave();
    return ok({ text: 'Moderação automática atualizada.', automod: am });
  });

  adminOn('admin:log', () => ok({
    log: db.adminLog.slice(0, 200).map(l => ({ ...l, actorName: l.actorId === 'auto' ? 'Moderação automática' : db.users[l.actorId]?.displayName || '—' }))
  }));

  // ---- loja: criar, editar, esconder e apagar itens ----
  adminOn('admin:shop-save', (data, me) => {
    const cat = data.category;
    if (!own(catalog.CATEGORIES, cat)) return fail('Categoria inválida.');
    const name = cleanName(data.name, 40);
    if (name.length < 2) return fail('Dê um nome ao item.');
    const price = Math.floor(Number(data.price));
    if (!Number.isFinite(price) || price < 0 || price > 10000000) return fail('Preço inválido.');
    const rarity = own(catalog.RARITIES, data.rarity) ? data.rarity : 'common';
    let item = data.itemId ? db.shopItems.find(i => i.id === data.itemId) : null;
    if (data.itemId && !item) {
      // item fixo: só dá para mudar o preço (guardado como "override")
      return fail('Itens fixos não podem ser editados, só escondidos.');
    }
    const isNew = !item;
    if (isNew) item = { id: 'c' + crypto.randomBytes(5).toString('hex'), createdBy: me.id, createdAt: now(), icon: 'sparkles' };
    Object.assign(item, { name, category: cat, rarity, price, desc: str(data.desc, 160), grOnly: !!data.grOnly, hidden: !!data.hidden });
    if (Array.isArray(data.colors) && data.colors.length === 2 && data.colors.every(isHex)) item.colors = data.colors;
    if (data.animated !== undefined) item.animated = !!data.animated;
    const arquivosDeAntes = [item.image, item.sound];
    if (data.image) {
      const parsed = store.dataUrlToBuffer(data.image);
      if (!parsed || parsed.buffer.length > 3 * 1024 * 1024) return fail('Imagem inválida (PNG, JPG, GIF ou WEBP até 3 MB).');
      item.image = `/uploads/${store.saveUploadBuffer(db, '0', parsed.buffer, parsed.mime, 'item')}`;
    }
    if (data.sound) {
      const parsed = store.dataUrlToBuffer(data.sound, /^audio\/(mpeg|mp3|wav|x-wav|ogg|webm|mp4)$/);
      if (!parsed || parsed.buffer.length > 2 * 1024 * 1024) return fail('Som inválido (MP3, WAV ou OGG até 2 MB).');
      item.sound = `/uploads/${store.saveUploadBuffer(db, '0', parsed.buffer, parsed.mime, 'som')}`;
    }
    const needsImage = ['frame', 'theme', 'effect', 'badge'].includes(cat);
    if (needsImage && !item.image) return fail('Este tipo de item precisa de uma imagem.');
    if (cat === 'sound' && !item.sound) return fail('Envie o arquivo de som.');
    if (['nameColor', 'bubble'].includes(cat) && !item.colors) return fail('Escolha as cores do item.');
    if (cat === 'nameplate' && !item.colors && !item.image) return fail('Escolha as cores ou envie uma imagem.');
    if (isNew) db.shopItems.push(item);
    limpeza.soltar(...arquivosDeAntes);
    adminLog(me.id, `${isNew ? 'Criou' : 'Editou'} o item da loja "${name}" (${fmtNumBR(price)} cristais)`);
    scheduleSave();
    pushCatalog();
    return ok({ text: isNew ? 'Item criado e já está na loja.' : 'Item atualizado.', itemId: item.id });
  });

  adminOn('admin:shop-toggle', (data, me) => {
    const item = findItem(data.itemId);
    if (!item) return fail('Item não encontrado.');
    const hide = !!data.hidden;
    if (item.builtIn) {
      db.meta.hiddenItems = db.meta.hiddenItems.filter(x => x !== item.id);
      if (hide) db.meta.hiddenItems.push(item.id);
    } else db.shopItems.find(i => i.id === item.id).hidden = hide;
    adminLog(me.id, `${hide ? 'Escondeu' : 'Mostrou'} o item "${item.name}" na loja`);
    scheduleSave();
    pushCatalog();
    return ok({ text: hide ? 'Item escondido da loja (quem já tem continua usando).' : 'Item de volta na loja.' });
  });

  adminOn('admin:shop-delete', (data, me) => {
    const item = db.shopItems.find(i => i.id === data.itemId);
    if (!item) return fail('Só itens criados no painel podem ser apagados. Itens fixos podem ser escondidos.');
    db.shopItems = db.shopItems.filter(i => i !== item);
    limpeza.soltar(item);
    for (const u of Object.values(db.users)) {
      u.inventory = u.inventory.filter(i => i !== item.id);
      if (u.equipped[item.category] === item.id) { u.equipped[item.category] = null; pushProfile(u.id); }
    }
    adminLog(me.id, `Apagou o item da loja "${item.name}"`);
    scheduleSave();
    pushCatalog();
    return ok({ text: 'Item apagado.' });
  });

  socket.on('disconnect', () => {
    leaveVoice(socket, { caiu: true });
    const uid = socket.data.uid;
    const lig = uid && ligacaoDe(uid);
    if (lig && !lig.ativa && lig.sidDe === socket.id) encerrarLigacao(lig, 'cancelada');
    if (!uid || !presence.has(uid)) return;
    presence.get(uid).delete(socket.id);
    if (presence.get(uid).size === 0) {
      presence.delete(uid);
      idleUsers.delete(uid);
      // recarregar a página ou trocar de rede não pisca como offline
      if (espera.dormindo(uid)) pushProfile(uid);
      else setTimeout(() => { if (!isOnline(uid)) pushProfile(uid); }, 5000).unref();
    }
  });
});

// ====================== BANCO: inicialização, backups e edições externas ======================
function dbInfo() {
  const backups = persist.listBackups();
  let counts = null;
  try { counts = persist.counts(); } catch {}
  return { cofre: cofre?.estado() || null, driver: persist.driver, path: persist.path, dataDir: persist.dataDir, backupDir: persist.backupDir, backups: backups.length, lastBackup: backups[0] || null, counts, saving: !saveFailing, keepBackups: persist.keepBackups, backupMirror: persist.backupMirror, backupHours: BACKUP_HOURS, ephemeral: DISCO_VOLATIL, baixadoEm: db.meta.backupBaixadoEm || 0 };
}

// aplica no servidor o que foi mudado direto no arquivo (colunas da tabela "usuarios")
function applyExternalUserEdit(uid, cols, { log = true } = {}) {
  const u = contaViva(uid);
  if (!u) return;
  const { adminWanted, changed } = database.applyUserColumns(u, cols, catalog.GR_TIERS);
  let adminChanged = false;
  if (adminWanted !== null && !isFixedAdmin(uid) && adminWanted !== isPlatformAdmin(uid)) {
    db.meta.extraAdmins = adminWanted ? [...db.meta.extraAdmins, uid] : db.meta.extraAdmins.filter(x => x !== uid);
    adminChanged = true;
  }
  if (!changed && !adminChanged) return;
  if (log) console.log(`[banco] Conta #${uid} (${u.displayName}) foi editada direto no banco.`);
  if (adminChanged) applyAdminChange(uid, 'Equipe');
  else { pushMe(uid); pushProfile(uid); }
  scheduleSave();
}

// Quem saiu de ADMIN_IDS ainda tem admin = 1 na coluna: isso não é uma promoção feita por fora.
const fixosAntes = Array.isArray(db.meta.admsFixos) ? db.meta.admsFixos : ['1', '2', '3'];
for (const { uid, cols } of pendingCols) {
  const saiu = Number(cols.admin) === 1 && !isFixedAdmin(uid) && fixosAntes.includes(uid) && !db.meta.extraAdmins.includes(uid);
  applyExternalUserEdit(uid, saiu ? { ...cols, admin: null } : cols, { log: false });
}
db.meta.admsFixos = [...FIXED_ADMINS];
// denúncias antigas contra quem manda no servidor passam para a equipe
for (const r of db.reports) if (findServer(r.serverId)?.ownerId === r.targetId) r.serverId = 'srv-geral';
writeNow();
if (importedFrom) {
  console.log(`[banco] Contas antigas importadas de ${importedFrom}.`);
  if (persist.driver !== 'json' && path.resolve(importedFrom) !== path.resolve(persist.path)) {
    try { fs.renameSync(importedFrom, importedFrom + '.importado'); } catch {}
  }
}
try { persist.backup('inicio'); } catch (e) { console.error('[banco] backup falhou:', e.message); }
setInterval(scheduleSave, 60000); // garante que nada fica sem gravar
setInterval(() => { try { persist.backup('auto'); } catch (e) { console.error('[banco] backup falhou:', e.message); } }, BACKUP_HOURS * 3600000);
// checkpoints periódicos do WAL mantêm o arquivo enxuto e a recuperação rápida
setInterval(() => { try { persist.checkpoint?.(); } catch {} }, 30 * 60000);
// checagem de integridade do banco em uso (avisa antes de virar problema)
setInterval(() => {
  try {
    if (persist.integrity && !persist.integrity()) {
      console.error('[banco] ATENÇÃO: a checagem de integridade (quick_check) falhou. Faça um backup e verifique o disco.');
      avisarDono('integridade');
    }
  } catch (e) { console.error('[banco] checagem de integridade:', e.message); }
}, 12 * 3600000);
// limpeza periódica: sessões vencidas, tickets, tentativas antigas e contadores de ritmo
setInterval(() => {
  const t = now();
  let changed = false;
  for (const [k, s] of Object.entries(db.sessions)) if (!s || s.expiresAt < t) { delete db.sessions[k]; changed = true; }
  for (const [k, v] of expiredTickets) if (!v || v.exp < t) expiredTickets.delete(k);
  for (const [k, v] of loginAttempts) if (!v || (v.until || 0) < t - 3600000) loginAttempts.delete(k);
  for (const [k, v] of globalRates) if (!v || t - v.start > 60000) globalRates.delete(k);
  for (const [k, v] of cooldowns) if (t - v > 3600000) cooldowns.delete(k);
  for (const [k, v] of sendNonces) if (t - v.at > SEND_NONCE_TTL) sendNonces.delete(k);
  for (const [k, w] of uploadWindow) if (!w.open && t - w.start > 3600000) uploadWindow.delete(k);
  limparCotas();
  for (const [k, v] of uploadKeys) if (t - v.at > UPLOAD_KEY_TTL) uploadKeys.delete(k);
  if (changed) scheduleSave();
}, 10 * 60000);
setInterval(() => {
  try { for (const c of persist.pollExternal()) applyExternalUserEdit(c.uid, c.cols); } catch (e) { console.error('[banco] leitura externa:', e.message); }
}, 2500);

// anexos que ninguém mais usa e contas com o prazo de arrependimento vencido
limpeza.ligar();
const apagarContas = () => { try { conta.finalizar(); } catch (e) { console.error('[conta]', e); avisarDono('servidor', e.message); } };
setTimeout(apagarContas, 3000).unref();
setInterval(apagarContas, 60000).unref();

// ---------- cofre: guardar fora daqui e entregar para o servidor novo ----------
if (persist.driver !== 'json') cofre = cofreDeDados.criar({
  db, pasta: store.UPLOAD_DIR, temporario: database.DATA_DIR,
  caminhoDoAnexo: (id) => store.uploadPath(id),
  fotografar: (arquivo) => { if (!writeNow()) throw new Error('o banco não está gravando'); persist.copiarPara(arquivo); },
  avisar: (texto) => avisarDono('banco', 'cofre: ' + texto)
});
cofre?.ligar();
const ESPERA_DA_PASSAGEM = (Number(env('COFRE_ESPERA_S')) || 180) * 1000;
// Ninguém muda mais nada aqui. Fechar a conexão (em vez de "desconectar") faz o app tentar de novo sozinho
// e cair no servidor novo.
const soltarConexoes = () => { espera.soltar(); for (const c of Object.values(io.engine.clients)) c.close(true); };
async function entregarTudo() {
  entregando = true;
  soltarConexoes();
  await new Promise(r => setTimeout(r, 400));
  lastFullScan = 0;
  if (!writeNow()) throw new Error('o banco não está gravando');
  await cofre.despejar(45000);
  cofre.congelar();
}
app.post('/api/passagem', async (req, res) => {
  if (!cofre || !cofre.passagemCerta(req.headers['x-nitegr-quando'], req.headers['x-nitegr-prova'])) return res.status(404).end();
  if (entregando) return res.status(cofre.congelado ? 200 : 409).json({ ok: cofre.congelado });
  try {
    await entregarTudo();
    console.log('[cofre] Tudo entregue. Esperando o servidor novo assumir.');
    res.json({ ok: true });
    // Se a atualização não der certo, as pessoas continuam chegando aqui: volta a funcionar.
    const conferir = setInterval(async () => {
      if (closing) return clearInterval(conferir);
      try {
        const r = await fetch(`${process.env.RENDER_EXTERNAL_URL || 'http://127.0.0.1:' + PORT}/api/health`, { signal: AbortSignal.timeout(8000) });
        if ((await r.json()).instancia !== cofre.instancia) return;
      } catch { return; }
      clearInterval(conferir);
      cofre.descongelar();
      entregando = false;
      console.warn('[cofre] O servidor novo não assumiu. Este voltou a atender.');
    }, ESPERA_DA_PASSAGEM);
    conferir.unref();
  } catch (e) {
    entregando = false;
    console.error('[cofre] não consegui entregar:', e.message);
    res.status(500).json({ error: 'cofre' });
  }
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  // Última gravação, com varredura completa: pega até o que alguém esqueceu de marcar como mudado.
  // Disco ocupado por um instante não pode custar as últimas mensagens, por isso tenta de novo.
  let gravou = false;
  for (let i = 0; i < 5 && !gravou; i++) {
    lastFullScan = 0;
    gravou = writeNow();
    if (!gravou) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
  }
  clearTimeout(retryTimer);
  if (cofre && !cofre.congelado) {
    entregando = true;
    soltarConexoes();
    try { await cofre.despejar(22000); console.log('[cofre] Tudo guardado.'); } catch (e) { console.error('[cofre] desligando com mudanças por guardar:', e.message); }
  }
  persist.close();
  console.log(gravou ? '[banco] Tudo gravado. Servidor desligado.' : '[banco] O servidor desligou sem conseguir gravar as últimas mudanças.');
  process.exit(gravou ? 0 : 1);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, shutdown); } catch {} }
process.on('exit', () => { if (!closing) { try { persist.save(db); } catch {} } });
process.on('uncaughtException', (err) => { console.error('[erro não tratado]', err); avisarDono('servidor', err?.message); });
// Promise rejeitada sem catch não derruba o Node moderno, mas pode engolir falha de gravação.
// Registrar aqui deixa o problema visível no journalctl em vez de sumir silently.
process.on('unhandledRejection', (err) => { console.error('[promessa rejeitada]', err && err.stack ? err.stack : err); avisarDono('servidor', err?.message || err); });

// O plano grátis do Render dorme após 15 min sem visitas e volta com o disco vazio.
// Uma visita ao próprio endereço público a cada 10 min mantém o servidor acordado.
// Para desligar: NITEGR_ACORDADO=0. Não protege os dados em publicações ou reinícios do Render.
const minutosAcordado = Number(env('ACORDADO') ?? 10);
if (process.env.RENDER_EXTERNAL_URL && minutosAcordado > 0) {
  setInterval(() => {
    fetch(process.env.RENDER_EXTERNAL_URL + '/api/version', { signal: AbortSignal.timeout(20000) })
      .then(r => r.arrayBuffer()).catch(e => console.warn('[acordado]', e.message));
  }, minutosAcordado * 60000).unref();
}

// ====================== HTTPS OPCIONAL (voz no navegador fora de localhost) ======================
// O navegador só libera microfone/câmera em contexto seguro. Em localhost o HTTP já serve;
// para acessar pelo IP da LAN, ligue NITEGR_HTTPS=1 (ou informe seu próprio certificado).
async function tlsOptions() {
  const certFile = env('TLS_CERT');
  const keyFile = env('TLS_KEY');
  if (certFile && keyFile) return { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) };
  const dir = path.join(database.DATA_DIR, 'tls');
  const certPath = path.join(dir, 'cert.pem');
  const keyPath = path.join(dir, 'key.pem');
  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) return { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
  const selfsigned = require('selfsigned');
  const altNames = [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }, { type: 7, ip: '::1' }];
  const host = os.hostname();
  if (host) altNames.push({ type: 2, value: host });
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (!n.internal && (n.family === 'IPv4' || String(n.family) === 'IPv4')) altNames.push({ type: 7, ip: n.address });
  }
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    days: 730, keySize: 2048, algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames }]
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(certPath, pems.cert);
  fs.writeFileSync(keyPath, pems.private, { mode: 0o600 });
  console.log(`[https] certificado autoassinado criado em ${dir} (válido por 2 anos)`);
  return { cert: pems.cert, key: pems.private };
}

async function startHttps() {
  if (!HTTPS_ENABLED) return;
  try {
    const tls = await tlsOptions();
    const httpsServer = https.createServer(tls, app);
    httpsServer.requestTimeout = 0;
    io.attach(httpsServer, { maxHttpBufferSize: 8e6 });
    watchEngine(io.engine);
    httpsServer.on('error', (err) => console.error('[https] erro:', err.message));
    httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
      httpsListenerEnabled = true;
      console.log(`NiteGR também em https://localhost:${HTTPS_PORT}`);
      const ips = [];
      for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (!n.internal && (n.family === 'IPv4' || String(n.family) === 'IPv4')) ips.push(n.address);
      if (ips.length) console.log(`  Na LAN: ${ips.map(ip => `https://${ip}:${HTTPS_PORT}`).join(' · ')}`);
      if (!env('TLS_CERT')) console.log('  Certificado autoassinado: o navegador vai avisar na 1ª visita. Clique em "Avançar" para confiar.');
    });
  } catch (e) { console.error('[https] não foi possível ativar:', e.message); }
}

const PORT = Number(process.env.PORT) || 3000;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`A porta ${PORT} já está em uso. Feche o outro servidor ou use outra porta (PORT=3001).`);
  else console.error('Erro no servidor:', err);
  process.exit(1);
});
// Moderação automática: os modelos sobem só na primeira imagem enviada (nada de RAM parada no boot).
server.listen(PORT, '0.0.0.0', () => {
  const info = dbInfo();
  console.log(`NiteGR rodando em http://localhost:${PORT}`);
  store.rescueUploads(db).catch(e => console.error('[anexos]', e.message));
  console.log(`Banco de dados (${info.driver}): ${info.path}`);
  if (info.counts) console.log(`  ${info.counts.usuarios} contas, ${info.counts.servidores} servidores, ${info.counts.mensagens} mensagens. Backups em ${info.backupDir}`);
  console.log(`Token para bots: ${botToken()}`);
  if (EPHEMERAL_HOST && !OWNER_KEY && !db.users['1']) console.warn('[segurança] ATENÇÃO: banco vazio e sem NITEGR_CHAVE_DONO. A primeira conta criada vira dona do NiteGR.');
});
startHttps();
