// Cofre: atualizar e reiniciar o servidor com o disco apagado, sem perder conta, mensagem nem arquivo.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { assinar } = require('../server/cofre');

const ROOT = path.join(__dirname, '..');
const SENHA = 'SenhaForte123';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const base = 41000 + Math.floor(Math.random() * 800) * 4;
const [P_LOJA, P_A, P_B] = [base, base + 1, base + 2];
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-cofre-'));
const checks = {};

// ---------- armazenamento de mentira, que confere a assinatura ----------
const coisas = new Map();
let foraDoAr = false, assinaturasRuins = 0;
const loja = http.createServer((req, res) => {
  const partes = [];
  req.on('data', c => partes.push(c)).on('end', () => {
    if (foraDoAr) { res.writeHead(503); return res.end('<Error><Code>SlowDown</Code></Error>'); }
    const corpo = Buffer.concat(partes), u = new URL(req.url, 'http://x'), [caminho, busca = ''] = req.url.split('?');
    const nomes = req.headers.authorization.match(/SignedHeaders=([^,]+)/)[1].split(';').filter(n => !/^x-amz-(date|content-sha256)$/.test(n));
    const certo = assinar({ metodo: req.method, caminho, busca, cabecalhos: Object.fromEntries(nomes.map(n => [n, req.headers[n]])), corpo: req.headers['x-amz-content-sha256'], regiao: 'us-east-1', id: 'teste', chave: 'segredo-teste', quando: req.headers['x-amz-date'] });
    if (certo.authorization !== req.headers.authorization) { assinaturasRuins++; res.writeHead(403); return res.end(); }
    const chave = decodeURIComponent(u.pathname.replace(/^\/balde\/?/, ''));
    if (req.method === 'PUT') { if (Number(req.headers['content-length']) !== corpo.length) { res.writeHead(411); return res.end(); } coisas.set(chave, corpo); return res.end(); }
    if (req.method === 'DELETE') { coisas.delete(chave); res.writeHead(204); return res.end(); }
    if (u.searchParams.get('list-type')) {
      const todas = [...coisas.keys()].filter(k => k.startsWith(u.searchParams.get('prefix'))).sort(), i = Number(u.searchParams.get('continuation-token')) || 0; // 2 por página, para testar a continuação
      return res.end(`<R>${todas.slice(i, i + 2).map(k => `<Contents><Key>${k}</Key><Size>${coisas.get(k).length}</Size></Contents>`).join('')}<IsTruncated>${todas.length > i + 2}</IsTruncated><NextContinuationToken>${i + 2}</NextContinuationToken></R>`);
    }
    if (!coisas.has(chave)) { res.writeHead(404); return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
    res.setHeader('content-length', coisas.get(chave).length);
    res.end(coisas.get(chave));
  });
});

// ---------- servidores ----------
const limpo = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(NITEGR|DISCORDGR|TURN|ADMIN|RENDER)/.test(k)));
const ligados = new Set();
let pasta = 0;
async function ligar(porta, { publico = '', dir = path.join(raiz, 'd' + ++pasta), extra = {} } = {}) {
  const s = { porta, dir, url: `http://127.0.0.1:${porta}`, saida: '' };
  s.p = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...limpo, RENDER: '1', PORT: String(porta), NITEGR_DADOS: dir, NITEGR_ANEXOS: path.join(dir, 'anexos'), NITEGR_ACORDADO: '0', ADMIN_IDS: '1', NITEGR_COFRE_ENDERECO: `http://127.0.0.1:${P_LOJA}`, NITEGR_COFRE_NOME: 'balde', NITEGR_COFRE_ID: 'teste', NITEGR_COFRE_CHAVE: 'segredo-teste', NITEGR_COFRE_RITMO_S: '0.3', NITEGR_COFRE_ANTERIOR: publico, ...extra },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  ligados.add(s);
  s.fim = new Promise(r => s.p.once('exit', r));
  for (const f of [s.p.stdout, s.p.stderr]) f.on('data', c => { s.saida = (s.saida + c).slice(-6000); });
  for (let i = 0; i < 250 && s.p.exitCode === null; i++) {
    try { if ((await fetch(s.url + '/api/health')).ok) return s; } catch {}
    await sleep(120);
  }
  s.abriu = false;
  return s;
}
const matar = (s) => { s.p.kill('SIGKILL'); return s.fim; };
async function entrar(s, dados) {
  const c = io(s.url, { transports: ['websocket'], reconnection: false, forceNew: true, auth: { device: 'cofre-teste-1' } });
  await new Promise((ok, no) => { c.once('connect', ok); c.once('connect_error', no); });
  c.pedir = (e, d = {}) => c.timeout(8000).emitWithAck(e, d).catch(() => ({ ok: false, error: 'sem resposta' }));
  c.r = dados.token ? await c.pedir('auth:resume', dados) : await c.pedir('auth:register', { passwordMode: 'fixed', password: SENHA, ...dados });
  return c;
}
const contas = () => [...coisas.keys()];
const ate = async (fn, prazo = 12000) => { for (const f = Date.now() + prazo; Date.now() < f; await sleep(60)) if (await fn()) return true; return false; };
const quieto = (s) => ate(async () => { const n = coisas.size; await sleep(900); return n === coisas.size && n > 0; });

(async () => {
  let erro = null;
  try {
    // exemplo publicado na documentação da assinatura v4 do S3
    const h = assinar({ metodo: 'GET', caminho: '/test.txt', cabecalhos: { host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9' }, corpo: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', regiao: 'us-east-1', id: 'AKIAIOSFODNN7EXAMPLE', chave: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', quando: '20130524T000000Z' });
    checks.assinaturaOficial = h.authorization.endsWith('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    await new Promise(r => loja.listen(P_LOJA, '127.0.0.1', r));

    // 1. começo, conta, mensagens e arquivo
    const a = await ligar(P_A);
    if (a.abriu === false) throw new Error(a.saida);
    const lia = await entrar(a, { displayName: 'Lia' });
    const { token } = lia.r;
    const eu = await lia.pedir('auth:resume', { token });
    const canal = eu.servers[0].channels.find(c => c.type === 'text' && !/regra|novidade|anun/i.test(c.name)).id;
    const mandar = (c, texto, mais = {}) => c.pedir('message:send', { channelId: canal, content: texto, ...mais });
    const ler = async (c) => { const r = await c.pedir('channel:open', { channelId: canal }); return (r.messages || []).map(m => m.content); };
    const m1 = await mandar(lia, 'primeira');
    checks.mandou = m1.ok === true;
    const foto = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(300000, 7)]);
    const up = await (await fetch(`${a.url}/api/upload?name=som.mp3&type=audio/mpeg`, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: foto })).json();
    checks.subiuArquivo = !!up.id;
    await mandar(lia, 'com arquivo', { attachments: [up.id] });
    checks.guardouSozinho = await ate(() => contas().some(k => k.startsWith('banco/')) && coisas.has('anexos/' + up.id));
    await mandar(lia, 'segunda');
    await quieto();
    checks.usouDiario = contas().some(k => k.startsWith('diario/'));

    // 2. queda sem aviso (processo morto) e disco apagado
    lia.close();
    await matar(a);
    const b = await ligar(P_A);
    const lia2 = await entrar(b, { token });
    checks.voltouDepoisDaQueda = lia2.r.ok === true && lia2.r.me?.id === '1';
    const depois = await ler(lia2);
    checks.mensagensDepoisDaQueda = ['primeira', 'com arquivo', 'segunda'].every(t => depois.includes(t));
    const baixado = await fetch(`${b.url}/uploads/${up.id}`);
    checks.arquivoDepoisDaQueda = baixado.ok && Buffer.from(await baixado.arrayBuffer()).equals(foto);

    // 3. atualização de verdade: o novo liga com o antigo ainda no ar e recebendo mensagem até o último instante
    let mandadas = [], seguir = true;
    const digitando = (async () => { for (let i = 0; seguir; i++) { const r = await Promise.race([mandar(lia2, 'ao vivo ' + i), sleep(1500).then(() => null)]); if (r?.ok) mandadas.push('ao vivo ' + i); else break; await sleep(700); } })();
    await sleep(2200);
    const c = await ligar(P_B, { publico: b.url });
    seguir = false; await digitando;
    checks.antigoParou = (await fetch(b.url + '/api/voice')).status === 503 && (await fetch(b.url + '/')).ok && (await fetch(b.url + '/api/health')).ok;
    const lia3 = await entrar(c, { token });
    const vivas = await ler(lia3);
    checks.nadaSePerdeuNaTroca = mandadas.length > 1 && mandadas.every(t => vivas.includes(t));
    await matar(b);
    checks.passagemSoComProva = (await fetch(c.url + '/api/passagem', { method: 'POST', headers: { 'x-nitegr-quando': String(Date.now()), 'x-nitegr-prova': 'a'.repeat(64) } })).status === 404;

    // 4. apagar vale também depois de voltar
    const m = await mandar(lia3, 'vai sumir');
    await lia3.pedir('message:delete', { channelId: canal, messageId: m.message?.id || m.id });
    await quieto();
    lia3.close(); await matar(c);
    const d = await ligar(P_A);
    const lia4 = await entrar(d, { token });
    const l4 = await ler(lia4);
    checks.apagadaNaoVolta = !l4.includes('vai sumir') && l4.includes('primeira');

    // 5. cofre fora do ar: o app continua, e o que faltou vai depois
    foraDoAr = true;
    checks.appSegueSemCofre = (await mandar(lia4, 'sem cofre')).ok === true;
    await sleep(1200);
    foraDoAr = false;
    await ate(() => /Voltou a guardar/.test(d.saida), 30000);
    await quieto();
    lia4.close(); await matar(d);
    // e um servidor novo não abre vazio com o cofre fora do ar
    foraDoAr = true;
    const semCofre = ligar(P_A);
    await sleep(3500);
    let abriuVazio = false;
    try { abriuVazio = (await fetch(`http://127.0.0.1:${P_A}/api/health`)).ok; } catch {}
    checks.naoAbreVazio = !abriuVazio;
    foraDoAr = false;
    const e = await semCofre;
    const lia5 = await entrar(e, { token });
    checks.recuperouDepois = (await ler(lia5)).includes('sem cofre');

    // 6. a atualização não deu certo: o antigo volta a atender
    lia5.close(); await matar(e);
    const f = await ligar(P_A, { extra: { NITEGR_COFRE_ESPERA_S: '4' } });
    const g = await ligar(P_B, { publico: f.url });
    checks.antigoEspera = (await fetch(f.url + '/api/voice')).status === 503;
    await matar(g);
    checks.antigoVoltou = await ate(async () => (await fetch(f.url + '/api/voice')).status === 401, 12000);
    const lia6 = await entrar(f, { token });
    checks.antigoAceitaDeNovo = (await mandar(lia6, 'depois da volta')).ok === true;
    await quieto();
    lia6.close(); await matar(f);
    const h2 = await ligar(P_A);
    checks.guardouDepoisDaVolta = (await ler(await entrar(h2, { token }))).includes('depois da volta');
    checks.assinaturas = assinaturasRuins === 0;
    checks.limpaFotosVelhas = contas().filter(k => k.startsWith('banco/')).length <= 3;

    // 7. configuração pela metade não liga
    const torto = await ligar(P_B, { extra: { NITEGR_COFRE_CHAVE: '' } });
    checks.configuracaoPelaMetade = torto.p.exitCode === 1 && /NITEGR_COFRE_CHAVE/.test(torto.saida);
  } catch (e) { erro = e; for (const s of ligados) console.error('---', s.saida.slice(-900)); }
  for (const s of ligados) s.p.kill('SIGKILL');
  loja.close();
  await sleep(400);
  fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const falhas = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (erro) console.error('  cofre: FALHOU —', erro.stack);
  if (falhas.length) console.error('  cofre: falharam: ' + falhas.join(', '));
  if (erro || falhas.length) process.exit(1);
  console.log(`  cofre: OK (${Object.keys(checks).length} verificações)`);
  process.exit(0);
})();
