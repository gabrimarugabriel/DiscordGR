// Dirige o Edge sem janela pelo protocolo do DevTools, só com o que já vem no Node.
// Usado por tests/telas.js. Cada "página" é um aparelho separado (localStorage próprio).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const EDGES = [
  process.env.NITEGR_EDGE,
  ...['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].map(v => process.env[v] && path.join(process.env[v], 'Microsoft/Edge/Application/msedge.exe')),
  '/usr/bin/microsoft-edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
].filter(Boolean);
const acharEdge = () => EDGES.find(f => fs.existsSync(f)) || null;

// Roda dentro da página: acha o elemento visível e diz onde clicar, só quando ele está parado e descoberto.
function localizar(sel, texto, opcoes) {
  const limpo = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
  const achados = [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' &&
    (!texto || limpo(el).includes(texto)));
  const el = opcoes.ultimo ? achados[achados.length - 1] : achados[0];
  if (!el) return { falta: 'não apareceu' };
  if (el.disabled) return { falta: 'está desativado' };
  if (opcoes.soVer) return { ok: true, texto: limpo(el) };
  const antes = el.getBoundingClientRect();
  if (antes.top < 0 || antes.bottom > innerHeight || antes.left < 0 || antes.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2, y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
  const topo = document.elementFromPoint(x, y);
  if (!topo || !(el.contains(topo) || topo.closest('label')?.contains(el))) return { falta: 'está coberto por ' + (topo ? topo.outerHTML.slice(0, 120) : 'nada') };
  return { ok: true, x, y };
}

// Roda dentro da página: o que passa da largura da tela.
function sobras() {
  // estes rolam de lado de propósito
  const ROLAM = '.rail-list, .code-block pre, .attach-bar, .compare table, .adm-tabs, .settings-nav, .topbar .tabs';
  const nome = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  const out = [], raiz = document.scrollingElement;
  if (raiz.scrollWidth > innerWidth) out.push(`a página tem ${raiz.scrollWidth}px de largura numa tela de ${innerWidth}px`);
  for (const el of document.querySelectorAll('body *')) {
    if (!el.getClientRects().length || el.closest('svg')) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden') continue;
    if (/auto|scroll/.test(st.overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.matches(ROLAM) && el.tagName !== 'TEXTAREA') out.push(`${nome(el)} rola de lado (${el.scrollWidth} em ${el.clientWidth}px)`);
    if (el.matches('button, a[href], input, select, textarea') && !el.closest(ROLAM)) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > innerWidth + 1 || r.left < -1) && !el.matches('.skip-link')) out.push(`${nome(el)} sai da tela (de ${Math.round(r.left)} a ${Math.round(r.right)}px)`);
    }
  }
  return out;
}

async function abrirNavegador() {
  const exe = acharEdge();
  if (!exe) return null;
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'nitegr-edge-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--no-first-run', '--no-default-browser-check',
    // sem isto o Edge entra sozinho na conta Microsoft de quem usa o Windows e sincroniza
    '--inprivate', '--disable-sync', '--disable-features=msImplicitSignin,msEdgeSyncConsent', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--mute-audio',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', // microfone de mentira, para entrar numa call
    '--hide-scrollbars',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--lang=pt-BR', '--accept-lang=pt-BR', 'about:blank'], { stdio: 'ignore' });
  const arquivo = path.join(perfil, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !(fs.existsSync(arquivo) && fs.readFileSync(arquivo, 'utf8').includes('\n')); i++) await sleep(100);
  const fechar = async () => {
    // o processo aberto aqui pode passar a vez para outro e sair: quem fecha é o PID que o próprio Edge informa
    if (ws) await Promise.race([mandar('Browser.close').catch(() => {}), sleep(1500)]);
    try { ws?.close(); } catch {}
    for (const pid of new Set([pidDoEdge, proc.pid])) {
      if (!pid) continue;
      for (let i = 0; i < 20 && vivo(pid); i++) await sleep(100);
      if (!vivo(pid)) continue;
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(pid, 'SIGKILL');
    }
    for (let i = 0; i < 10; i++) { try { fs.rmSync(perfil, { recursive: true, force: true }); break; } catch { await sleep(200); } }
  };
  let ws = null, pidDoEdge = 0;
  const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  if (!fs.existsSync(arquivo)) { await fechar(); throw new Error('o Edge não abriu'); }
  const [porta, caminho] = fs.readFileSync(arquivo, 'utf8').split('\n');
  ws = new WebSocket(`ws://127.0.0.1:${porta}${caminho.trim()}`);
  await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = () => erro(new Error('sem conexão com o Edge')); });
  let seq = 0;
  const esperando = new Map(), ouvintes = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const e = esperando.get(m.id);
      esperando.delete(m.id);
      if (m.error) e?.erro(new Error(`${e.metodo}: ${m.error.message}`)); else e?.ok(m.result);
    } else ouvintes.get(m.sessionId)?.(m.method, m.params);
  };
  const mandar = (metodo, params = {}, sessionId) => new Promise((ok, erro) => {
    const id = ++seq;
    esperando.set(id, { ok, erro, metodo });
    ws.send(JSON.stringify({ id, method: metodo, params, sessionId }));
  });

  pidDoEdge = (await mandar('SystemInfo.getProcessInfo')).processInfo.find(x => x.type === 'browser')?.id || 0;

  // iphone: 393x852 com toque, nas telas próprias do iPhone
  async function novaPagina({ nome, iphone = false, largura = 1366, altura = 768, armazenar = {}, baixarEm = null }) {
    const { browserContextId } = await mandar('Target.createBrowserContext');
    if (baixarEm) await mandar('Browser.setDownloadBehavior', { behavior: 'allow', browserContextId, downloadPath: baixarEm });
    const { targetId } = await mandar('Target.createTarget', { url: 'about:blank', browserContextId, width: largura, height: altura });
    const { sessionId } = await mandar('Target.attachToTarget', { targetId, flatten: true });
    const cdp = (metodo, params) => mandar(metodo, params, sessionId);
    const p = { nome, iphone, cdp, problemas: [], tolerar: null, pedidos: new Map(), arquivo: null };
    const anotar = (t) => { if (!p.tolerar?.test(t)) p.problemas.push(t); };
    ouvintes.set(sessionId, (metodo, d) => {
      if (metodo === 'Runtime.exceptionThrown') { const x = d.exceptionDetails; anotar(`exceção: ${x.exception?.description || x.text} (${x.url || ''}:${x.lineNumber + 1})`); }
      if (metodo === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(d.type)) anotar('console: ' + d.args.map(a => a.value ?? a.description ?? '').join(' '));
      if (metodo === 'Log.entryAdded' && d.entry.level === 'error') anotar(`navegador: ${d.entry.text} ${d.entry.url || ''}`);
      if (metodo === 'Network.requestWillBeSent') p.pedidos.set(d.requestId, d.request.url);
      if (metodo === 'Network.responseReceived' && d.response.status >= 400) anotar(`pedido: ${d.response.status} em ${d.response.url}`);
      if (metodo === 'Network.loadingFailed' && !d.canceled) anotar(`pedido: ${d.errorText} em ${p.pedidos.get(d.requestId)}`);
      if (metodo === 'Page.javascriptDialogOpening') { anotar('janela do navegador: ' + d.message); cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); }
      if (metodo === 'Page.fileChooserOpened') cdp('DOM.setFileInputFiles', { files: [].concat(p.arquivo), backendNodeId: d.backendNodeId }).catch(e => anotar(e.message));
    });
    for (const m of ['Page', 'Runtime', 'Network', 'Log', 'DOM', 'Accessibility']) await cdp(`${m}.enable`);
    await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp('Page.setInterceptFileChooserDialog', { enabled: true });
    await cdp('Emulation.setDeviceMetricsOverride', iphone ? { width: 393, height: 852, deviceScaleFactor: 2, mobile: true } : { width: largura, height: altura, deviceScaleFactor: 1, mobile: false });
    if (iphone) { await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); armazenar = { ...armazenar, dgr_iphone: '1' }; }
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `try { for (const [k, v] of Object.entries(${JSON.stringify(armazenar)})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch {}` });

    // avalia uma função da página; nome vem antes para a mensagem de erro dizer o que se esperava
    p.rodar = async (fn, ...args) => {
      const r = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    p.esperar = async (que, fn, args = [], prazo = 9000) => {
      const fim = Date.now() + prazo;
      let ultimo = '';
      for (;;) {
        try { const v = await p.rodar(fn, ...args); if (v) return v; }
        catch (e) { ultimo = e.message.split('\n')[0]; } // a página pode estar recarregando
        if (Date.now() > fim) throw new Error(`[${nome}] esperei por: ${que}${ultimo ? ` (${ultimo})` : ''}`);
        await sleep(40);
      }
    };
    const achar = async (sel, texto = '', opcoes = {}) => {
      const fim = Date.now() + (opcoes.prazo || 9000);
      let r, antes = null;
      for (;;) {
        try { r = await p.rodar(localizar, sel, texto, opcoes); } catch (e) { r = { falta: e.message.split('\n')[0] }; }
        // só vale quando o elemento parou de se mexer
        if (r?.ok && (opcoes.soVer || (antes && antes.x === r.x && antes.y === r.y))) return r;
        antes = r?.ok ? r : null;
        if (Date.now() > fim) throw new Error(`[${nome}] "${sel}"${texto ? ` com "${texto}"` : ''} ${r?.falta || 'não para quieto'}`);
        await sleep(30);
      }
    };
    p.ver = (sel, texto, opcoes) => achar(sel, texto, { ...opcoes, soVer: true });
    p.some = (sel, texto = '') => p.esperar(`sumir ${sel} ${texto}`, (s, t) => ![...document.querySelectorAll(s)].some(el => el.getClientRects().length && el.innerText.includes(t)), [sel, texto]);
    const mouse = (type, x, y, mais = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...mais });
    p.tocar = async (sel, texto, opcoes) => {
      const { x, y } = await achar(sel, texto, opcoes);
      if (iphone) {
        await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else { await mouse('mouseMoved', x, y, { button: 'none', clickCount: 0 }); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); }
    };
    // menu de um item: botão direito no PC, dedo parado no iPhone
    p.segurar = async (sel, texto, opcoes) => {
      const { x, y } = await achar(sel, texto, opcoes);
      if (iphone) {
        await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await sleep(520);
        await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else { await mouse('mousePressed', x, y, { button: 'right' }); await mouse('mouseReleased', x, y, { button: 'right' }); }
    };
    p.arrastar = async (sel, texto, dx, dy = 0) => {
      const { x, y } = await achar(sel, texto, { ultimo: true });
      await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) await cdp('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 8, y: y + dy * i / 8 }] });
      await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    p.tecla = async (key, code = key, vk = { Enter: 13, Escape: 27 }[key], modifiers = 0) => {
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', modifiers, key, code, windowsVirtualKeyCode: vk, text: key === 'Enter' ? '\r' : undefined });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, key, code, windowsVirtualKeyCode: vk });
    };
    p.digitar = async (sel, texto) => {
      await p.tocar(sel);
      await p.esperar(`foco em ${sel}`, (s) => document.activeElement?.matches(s), [sel]);
      await p.rodar(() => document.activeElement.select?.());
      await cdp('Input.insertText', { text: texto });
    };
    p.escolher = async (sel, valor) => {
      await p.ver(sel);
      await p.rodar((s, v) => { const el = document.querySelector(s); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, sel, valor);
    };
    p.abrir = (url) => cdp('Page.navigate', { url });
    p.foto = async (destino) => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(destino, Buffer.from(r.data, 'base64')); };
    // o que uma pessoa com leitor de tela ou tela pequena não conseguiria usar
    p.defeitos = async () => {
      // no meio de uma animação tudo está fora do lugar
      await p.rodar(() => Promise.race([new Promise(r => setTimeout(r, 900)), Promise.all(document.getAnimations().filter(a => a.effect.getComputedTiming().endTime !== Infinity).map(a => a.finished.catch(() => {})))]).then(() => true));
      const lista = (await p.rodar(sobras)).map(t => 'largura: ' + t);
      const { nodes } = await cdp('Accessibility.getFullAXTree');
      for (const n of nodes) {
        if (n.ignored || n.name?.value?.trim() || !['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'slider', 'switch'].includes(n.role?.value)) continue;
        const html = await cdp('DOM.getOuterHTML', { backendNodeId: n.backendDOMNodeId }).catch(() => null);
        if (html) lista.push(`sem nome: ${n.role.value} ${html.outerHTML.replace(/\s+/g, ' ').slice(0, 150)}`);
      }
      return lista;
    };
    return p;
  }
  return { novaPagina, fechar, mandar };
}

module.exports = { abrirNavegador, acharEdge, sleep };
