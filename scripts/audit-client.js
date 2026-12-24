// Auditoria do cliente logado: registra conta, injeta token, navega pelas telas e captura erros.
const { app, BrowserWindow } = require('electron');
const { io } = require('socket.io-client');

const URL = process.env.DGR_URL || 'http://127.0.0.1:3000/';

const connect = () => new Promise((resolve, reject) => {
  const s = io(URL.replace(/\/$/, ''), { transports: ['websocket'], reconnection: false, auth: { device: 'web-' + require('crypto').randomBytes(12).toString('hex'), shell: '3.2.0' } });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const ack = (s, ev, data, t = 10000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error('timeout ' + ev)), t);
  s.emit(ev, data, (r) => { clearTimeout(to); res(r); });
});

app.commandLine.appendSwitch('disable-gpu');

app.whenReady().then(async () => {
  const s = await connect();
  const reg = await ack(s, 'auth:register', { displayName: 'teste' + Date.now().toString(36).slice(-6), password: 'Senha12345', passwordMode: 'fixed' });
  if (!reg?.ok) { console.error('registro falhou', reg); app.exit(1); return; }
  const token = reg.token;
  console.log('conta de teste #' + reg.id);
  s.close();

  const errors = [];
  const win = new BrowserWindow({
    show: false, width: 1440, height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  const wc = win.webContents;
  wc.on('console-message', (details) => {
    // novo formato: { level: 'error'|'warning'|..., message, lineNumber, sourceId }
    const lvl = details?.level;
    if (lvl === 'error' || lvl === 'warning') {
      const msg = details.message || '';
      if (!/Electron Security Warning/.test(msg)) errors.push(`[${lvl}] ${msg} (${details.sourceId || ''}:${details.lineNumber || ''})`);
    }
  });
  wc.on('render-process-gone', (_e, d) => errors.push('RENDER GONE: ' + JSON.stringify(d)));
  wc.on('did-fail-load', (_e, code, desc, url) => errors.push(`FAIL LOAD ${code} ${desc} ${url}`));

  await win.loadURL(URL);
  await wc.executeJavaScript(`localStorage.setItem('dgr_token', ${JSON.stringify(token)}); localStorage.setItem('dgr_last_id', ${JSON.stringify(String(reg.id))}); true`);
  await win.loadURL(URL);
  await new Promise(r => setTimeout(r, 7000));

  const probe = (name, js) => wc.executeJavaScript(js).then(v => console.log(name, JSON.stringify(v))).catch(e => { errors.push(name + ': ' + e.message); console.log(name, 'ERRO', e.message); });

  await probe('logado', `({ appVisivel: !document.getElementById('app').classList.contains('hidden'), authHidden: document.getElementById('auth').classList.contains('hidden'), nome: document.getElementById('me-bar')?.innerText?.slice(0,60) || '' })`);

  // navega pela loja, GR, painel, configurações
  await probe('abrirLoja', `(() => { document.getElementById('rail-shop')?.click(); return true; })()`);
  await new Promise(r => setTimeout(r, 1200));
  await probe('loja', `({ visivel: !document.getElementById('view-shop').classList.contains('hidden'), botoes: document.querySelectorAll('#view-shop button').length, texto: document.getElementById('view-shop').innerText.slice(0,160) })`);

  await probe('abrirGR', `(() => { document.getElementById('rail-gr')?.click(); return true; })()`);
  await new Promise(r => setTimeout(r, 1200));
  await probe('gr', `({ visivel: !document.getElementById('view-gr').classList.contains('hidden'), texto: document.getElementById('view-gr').innerText.slice(0,200) })`);

  await probe('abrirConfig', `(() => { const b = [...document.querySelectorAll('button')].find(x => /Configura/i.test(x.getAttribute('title') || x.getAttribute('aria-label') || '')); if (b) b.click(); return !!b; })()`);
  await new Promise(r => setTimeout(r, 1200));

  // reset erros do teste inicial de rota
  await probe('resetView', `(() => { document.getElementById('rail-home')?.click(); return true; })()`);

  // heap
  const mem = await wc.executeJavaScript(`({ heapMB: performance.memory ? +(performance.memory.usedJSHeapSize/1048576).toFixed(1) : -1, dom: document.querySelectorAll('*').length })`);
  console.log('memória:', JSON.stringify(mem));

  console.log('--- erros/warnings:', errors.length);
  [...new Set(errors)].slice(0, 40).forEach(e => console.log(e.slice(0, 300)));
  win.destroy();
  app.exit(errors.length ? 1 : 0);
}).catch(e => { console.error('FALHA GERAL', e); app.exit(2); });

setTimeout(() => { console.log('TIMEOUT GERAL'); app.exit(3); }, 60000);
