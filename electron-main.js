// Zênite GR — aplicativo de desktop.
// O app instalado é só uma "casca": a interface é carregada direto do servidor.
// Assim, toda mudança no código chega para todo mundo sem reinstalar.
const { app, BrowserWindow, ipcMain, desktopCapturer, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

// O instalador é 1.0.0 Beta, mas a "casca" continua reportando 3.2.0: o servidor usa esse
// número para decidir se o app precisa ser atualizado (mínimo 3.1.0).
const PKG = require('./package.json');
const SHELL_VERSION = (PKG.discordgr || {}).shellVersion || PKG.version;
const DEFAULT_URL = (require('./package.json').discordgr || {}).serverUrl || 'http://localhost:3000';

// ---------- configuração (endereço do servidor) ----------
// O nome de exibição mudou para Zênite GR, mas a pasta de dados do app continua a antiga:
// assim o endereço do servidor salvo em config.json não se perde ao instalar a versão nova.
app.setPath('userData', path.join(app.getPath('appData'), 'DiscordGR'));
const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');
function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}
function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}
function normalizeUrl(u) {
  let url = String(u || '').trim();
  if (!url) return DEFAULT_URL;
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  try { return new URL(url).origin; } catch { return DEFAULT_URL; }
}
const config = readConfig();
const SERVER_URL = normalizeUrl(config.serverUrl || DEFAULT_URL);
const SERVER_ORIGIN = new URL(SERVER_URL).origin;

// Endereços http fora do localhost não são "seguros" para o Chromium (sem microfone/tela).
// Como é o servidor de vocês, marcamos ele como confiável.
const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(SERVER_ORIGIN);
if (SERVER_ORIGIN.startsWith('http://') && !isLocal) {
  app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', SERVER_ORIGIN);
}
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');

// ---------- "serial" do computador (para banimento por aparelho) ----------
function machineSerial() {
  let raw = '';
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true });
      raw = (out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i) || [])[1] || '';
    }
  } catch {}
  if (!raw) {
    const macs = Object.values(os.networkInterfaces()).flat().filter(n => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00').map(n => n.mac).sort();
    raw = [os.hostname(), os.cpus()[0]?.model, macs.join(',')].join('|');
  }
  return 'pc-' + crypto.createHash('sha256').update('discordgr|' + raw).digest('hex').slice(0, 40);
}
const DEVICE_ID = machineSerial();

// ---------- som da transmissão sem a voz da call ----------
// "loopbackWithoutChrome" = som do PC menos o próprio app (WASAPI process loopback).
// Funciona no Windows 10 22H2 (build 19045) ou mais novo e no Windows 11.
function windowsBuild() {
  return Number(os.release().split('.')[2] || 0);
}
// Atenção: o handler de display-media do Electron só aceita os valores
// "loopback" ou "loopbackWithMute" (qualquer outro texto faz o getDisplayMedia
// falhar inteiro). Quem exclui o som do próprio app é a restrição
// `restrictOwnAudio` enviada pelo getDisplayMedia do cliente, que faz o Chromium
// capturar pelo dispositivo "sem Chrome"; o cliente confere o dispositivo depois
// e descarta o áudio se ele não tiver sido removido (para nunca gerar eco).
const CAPTURE_AUDIO = process.platform === 'win32' && windowsBuild() >= 19045 ? 'loopback' : null;

if (!app.requestSingleInstanceLock()) app.quit();

let mainWindow = null;
let pendingSource = null;

function allowedUrl(url) {
  try {
    if (url.startsWith('file://')) return true;
    return new URL(url).origin === SERVER_ORIGIN;
  } catch { return false; }
}

async function serverIsUp() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${SERVER_URL}/api/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch { return false; }
}

function showConnectPage() {
  mainWindow.loadFile(path.join(__dirname, 'shell', 'connect.html'), { query: { url: SERVER_URL } });
}

async function loadApp() {
  if (await serverIsUp()) mainWindow.loadURL(SERVER_URL + '/');
  else showConnectPage();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Zênite GR',
    width: 1400,
    height: 880,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#15171c',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!allowedUrl(url)) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });
  // servidor fora do ar: mostra a tela de reconexão
  mainWindow.webContents.on('did-fail-load', (_e, code, _desc, url) => {
    if (code !== -3 && String(url).startsWith(SERVER_ORIGIN)) showConnectPage();
  });
  loadApp();
}

app.on('second-instance', () => {
  if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
});

app.whenReady().then(() => {
  ipcMain.on('get-shell-info', (e) => {
    e.returnValue = {
      version: SHELL_VERSION, deviceId: DEVICE_ID, serverUrl: SERVER_URL,
      captureAudio: CAPTURE_AUDIO ? 'excludeSelf' : 'unsupported', windowsBuild: windowsBuild()
    };
  });
  // cópia da sessão fora do navegador: se o endereço do servidor mudar, o login continua salvo
  ipcMain.on('session-get', (e) => {
    const c = readConfig();
    e.returnValue = { token: c.sessionToken || '', lastId: c.lastId || '' };
  });
  ipcMain.on('session-set', (_e, data) => {
    const c = readConfig();
    if (data && typeof data.token === 'string') c.sessionToken = data.token.slice(0, 200);
    if (data && typeof data.lastId === 'string') c.lastId = data.lastId.replace(/\D/g, '').slice(0, 12);
    try { writeConfig(c); } catch {}
  });
  ipcMain.handle('set-server-url', (_e, url) => {
    writeConfig({ ...readConfig(), serverUrl: normalizeUrl(url) });
    app.relaunch();
    app.exit(0);
  });
  ipcMain.handle('retry-connect', async () => {
    if (await serverIsUp()) { mainWindow.loadURL(SERVER_URL + '/'); return true; }
    return false;
  });

  ipcMain.handle('get-screen-sources', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
    return sources.map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL() }));
  });
  ipcMain.handle('select-screen-source', (_e, choice) => {
    pendingSource = choice && typeof choice === 'object' ? { id: String(choice.id || ''), audio: !!choice.audio, at: Date.now() } : null;
    return { audio: pendingSource?.audio ? (CAPTURE_AUDIO ? 'excludeSelf' : 'unsupported') : 'none' };
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const choice = pendingSource && Date.now() - pendingSource.at < 30000 ? pendingSource : null;
      pendingSource = null;
      const src = sources.find((s) => s.id === choice?.id) || sources[0];
      // Só manda som se der para tirar a voz da call. Nunca usa o loopback comum (é ele que causa o eco).
      if (choice?.audio && request.audioRequested && CAPTURE_AUDIO) callback({ video: src, audio: CAPTURE_AUDIO });
      else callback({ video: src });
    } catch (err) {
      console.error('Falha ao capturar a tela:', err);
      callback({});
    }
  });

  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    const ok = ['media', 'notifications', 'clipboard-sanitized-write', 'display-capture', 'fullscreen'].includes(permission);
    cb(ok && allowedUrl(wc.getURL()));
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
