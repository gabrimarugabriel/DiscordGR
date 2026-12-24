// Auditoria do cliente logado no Edge/Chrome sem janela: cria uma conta, passa pelas telas e
// mostra erros do console. Usa um servidor já rodando (crie um de teste para isto).
//   NITEGR_URL=http://127.0.0.1:3000 node scripts/audit-client.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const URL = (process.env.NITEGR_URL || process.env.DGR_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const browser = [process.env.NITEGR_NAVEGADOR,
  ...['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].flatMap(v => process.env[v] ? [
    path.join(process.env[v], 'Microsoft/Edge/Application/msedge.exe'), path.join(process.env[v], 'Google/Chrome/Application/chrome.exe')] : []),
  '/usr/bin/chromium', '/usr/bin/google-chrome'].find(f => f && fs.existsSync(f));

async function register() {
  const s = io(URL, { transports: ['websocket'], reconnection: false, auth: { device: 'audit-' + crypto.randomBytes(12).toString('hex') } });
  await new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); });
  const r = await s.timeout(10000).emitWithAck('auth:register', { displayName: 'auditoria', password: 'Au1' + crypto.randomBytes(9).toString('hex'), passwordMode: 'fixed' });
  s.close();
  if (!r.ok) throw new Error('cadastro: ' + r.error);
  return r;
}

(async () => {
  if (!browser) throw new Error('não achei Edge nem Chrome. Informe o caminho em NITEGR_NAVEGADOR.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-audit-'));
  const child = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  const errors = [];
  let ws = null, port = 0;
  try {
    const acc = await register();
    console.log('conta de teste #' + acc.id);
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100);
    port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    };
    const send = (method, params = {}) => new Promise(r => { pending.set(++seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });
    const run = async (expression) => {
      const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
    await send('Page.navigate', { url: URL });
    await wait(1500);
    await run(`localStorage.setItem('dgr_token', ${JSON.stringify(acc.token)})`);
    await send('Page.navigate', { url: URL });
    await wait(3000);
    const step = async (name, act, probe) => {
      try {
        await run(act);
        await wait(700);
        const okay = await run(probe);
        console.log(`${okay ? 'ok   ' : 'FALHA'} ${name}`);
        if (!okay) errors.push('tela: ' + name);
      } catch (e) { errors.push(`${name}: ${e.message}`); console.log('FALHA', name, e.message); }
    };
    await step('entrou', '0', `S.ready && !document.getElementById('app').classList.contains('hidden')`);
    await step('conversa', `openServer(S.servers[0].id)`, `!!document.querySelector('#messages .chan-intro, #messages .msg')`);
    await step('loja', 'openShop()', `document.querySelectorAll('#view-shop .item').length > 5`);
    await step('planos', 'openGR()', `document.querySelectorAll('#view-gr .tier').length === 3`);
    for (const tab of await run('SETTINGS_TABS.map(t => t[0])')) await step('configurações: ' + tab, `openSettings('${tab}')`, `document.getElementById('settings-content').childElementCount > 1`);
    if (acc.isCreator) for (const tab of await run('ADMIN_TABS.map(t => t[0])')) await step('ADM: ' + tab, `settingsModal?.close(); A.tab = '${tab}'; openAdmin()`, `document.getElementById('adm-body').childElementCount > 0`);
    const mem = await run(`({ heap: Math.round(performance.memory.usedJSHeapSize / 104857.6) / 10, dom: document.querySelectorAll('*').length })`);
    console.log(`memória do JS: ${mem.heap} MB, ${mem.dom} elementos`);
  } finally {
    ws?.close();
    // o Edge se reabre em outro processo: encerrar só o filho deixaria o navegador vivo
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      const root = new WebSocket(webSocketDebuggerUrl);
      await new Promise((res, rej) => { root.onopen = res; root.onerror = rej; });
      root.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      await new Promise(r => { root.onclose = r; setTimeout(r, 4000); });
    } catch {}
    child.kill();
    await wait(800);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
  }
  const unique = [...new Set(errors)];
  unique.slice(0, 40).forEach(e => console.log('erro:', String(e).slice(0, 300)));
  console.log(unique.length ? `AUDITORIA DO CLIENTE: ${unique.length} ERRO(S)` : 'AUDITORIA DO CLIENTE OK');
  process.exit(unique.length ? 1 : 0);
})().catch(e => { console.error('AUDITORIA DO CLIENTE FALHOU:', e.message); process.exit(2); });
