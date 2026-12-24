// Liga um servidor de teste como no Render (o endereço vem do cabeçalho do proxy) e abre contas nele.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const SENHA = 'SenhaForte123';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// espera a condição valer, porque o computador pode estar ocupado
async function ate(fn, prazo = 6000) {
  for (const fim = Date.now() + prazo; Date.now() < fim; await sleep(50)) if (fn()) return true;
  return false;
}

function preparar(nome) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `nite-${nome}-`));
  const porta = Number(process.env.NITEGR_TESTE_PORTA) || 36000 + Math.floor(Math.random() * 900);
  const url = `http://127.0.0.1:${porta}`;
  const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NITEGR|DISCORDGR|TURN|ADMIN)_/.test(k)));
  let filho = null, ultimoIp = 10;
  const checks = {};

  async function ligar(extra = {}) {
    let saida = '';
    filho = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      env: { ...limpo, RENDER: '1', RENDER_EXTERNAL_URL: '', PORT: String(porta), NITEGR_DADOS: dir, NITEGR_ANEXOS: path.join(dir, 'anexos'), NITEGR_DISCO: 'volatil', ADMIN_IDS: '1', ...extra },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    for (const s of [filho.stdout, filho.stderr]) s.on('data', c => { saida = (saida + c).slice(-4000); });
    for (let i = 0; i < 100 && filho.exitCode === null; i++) {
      try { if ((await fetch(url + '/api/health')).ok) return; } catch {}
      await sleep(150);
    }
    throw new Error('o servidor não subiu: ' + saida);
  }
  const desligar = () => new Promise(r => { if (!filho || filho.exitCode !== null || filho.signalCode) return r(); filho.once('exit', r); filho.kill('SIGKILL'); });

  const novoIp = () => `203.0.113.${++ultimoIp}`;
  function conectar({ ip = novoIp(), device = 'teste-' + Math.random().toString(36).slice(2, 12) } = {}) {
    return new Promise((ok, no) => {
      const s = io(url, { transports: ['websocket'], reconnection: false, forceNew: true, auth: { device }, extraHeaders: { 'cf-connecting-ip': ip } });
      s.recebidos = [];
      s.onAny((evento, dados) => s.recebidos.push([evento, dados]));
      s.once('connect', () => ok(s));
      s.once('connect_error', no);
    });
  }
  const pedir = (s, evento, dados = {}) => s.timeout(8000).emitWithAck(evento, dados).catch(() => ({ ok: false, error: 'sem resposta' }));
  async function conta(displayName, origem = {}) {
    const o = { ip: novoIp(), device: 'aparelho-de-' + displayName.toLowerCase().replace(/\W/g, ''), ...origem };
    const s = await conectar(o);
    const reg = await pedir(s, 'auth:register', { displayName, passwordMode: 'fixed', password: SENHA });
    if (!reg.ok) throw new Error(`${displayName}: ${reg.error}`);
    return { ...o, s, id: reg.id, token: reg.token, entrada: await pedir(s, 'auth:resume', { token: reg.token }) };
  }
  const vezes = (s, evento) => s.recebidos.filter(([e]) => e === evento).map(([, d]) => d);

  function rodar(teste) {
    (async () => {
      let erro = null;
      try { await teste(); } catch (e) { erro = e; }
      await desligar();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      const falhas = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
      if (erro) console.error(`  ${nome}: FALHOU —`, erro.stack);
      if (falhas.length) console.error(`  ${nome}: falharam: ${falhas.join(', ')}`);
      if (erro || falhas.length) process.exit(1);
      console.log(`  ${nome}: OK (${Object.keys(checks).length} verificações)`);
      process.exit(0);
    })();
  }
  return { dir, url, checks, ligar, desligar, conectar, pedir, conta, vezes, rodar };
}

module.exports = { preparar, sleep, ate };
