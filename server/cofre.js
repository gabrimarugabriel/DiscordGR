// Cofre: uma cópia viva de tudo fora do servidor, para atualizar ou reiniciar sem perder nada.
//
// Hospedagem grátis (Render e parecidas) apaga o disco em toda atualização. Com o cofre ligado, cada
// mudança do banco vai em segundos para um armazenamento que fala a língua do S3 (Backblaze B2,
// Cloudflare R2 e outros), e o servidor que liga com o disco vazio busca tudo de volta antes de abrir.
//
// O que fica guardado:
//   banco/<foto>.db.gz            o banco inteiro num instante (uma "foto")
//   diario/<foto>/<numero>.gz     só as linhas que mudaram depois daquela foto, na ordem
//   anexos/<id>, quarentena/<id>  os arquivos enviados
//
// Na atualização, o servidor novo pede a passagem ao antigo (que ainda está no ar): o antigo para de
// aceitar mudanças, entrega o que falta e só então o novo lê o cofre. Cada servidor escreve na própria
// foto, então um antigo esquecido ligado não estraga o que o novo gravou.
//
// Regra de ouro: cofre configurado e fora do ar nunca vira "começar vazio". O servidor não abre.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const { env } = require('./ambiente');

const NOMES = ['COFRE_ENDERECO', 'COFRE_NOME', 'COFRE_ID', 'COFRE_CHAVE'];
const RITMO = (Number(env('COFRE_RITMO_S')) || 4) * 1000;
const MB = 1048576;
const DIA = 86400000;
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const hmac = (k, v) => crypto.createHmac('sha256', k).update(v).digest();

function configuracao() {
  const v = Object.fromEntries(NOMES.map(n => [n, String(env(n) || '').trim()]));
  const faltam = NOMES.filter(n => !v[n]);
  if (faltam.length === NOMES.length) return null;
  if (faltam.length) throw new Error(`Falta preencher ${faltam.map(n => 'NITEGR_' + n).join(', ')} para o cofre funcionar.`);
  const base = new URL(/^https?:\/\//.test(v.COFRE_ENDERECO) ? v.COFRE_ENDERECO : 'https://' + v.COFRE_ENDERECO);
  const regiao = env('COFRE_REGIAO') || (/\.r2\.cloudflarestorage\.com$/.test(base.hostname) ? 'auto' : base.hostname.match(/^s3[.-]([a-z0-9-]+)\./)?.[1]) || 'us-east-1';
  return { base, regiao, balde: v.COFRE_NOME, id: v.COFRE_ID, chave: v.COFRE_CHAVE };
}

// ---------- conversa com o armazenamento (S3, assinatura v4) ----------
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function assinar({ metodo, caminho, busca = '', cabecalhos, corpo, regiao, id, chave, quando }) {
  const dia = quando.slice(0, 8), h = Object.fromEntries(Object.entries({ ...cabecalhos, 'x-amz-content-sha256': corpo, 'x-amz-date': quando }).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const nomes = Object.keys(h).sort(), escopo = `${dia}/${regiao}/s3/aws4_request`;
  const pedido = [metodo, caminho, busca, ...nomes.map(n => `${n}:${h[n]}`), '', nomes.join(';'), corpo].join('\n');
  const texto = ['AWS4-HMAC-SHA256', quando, escopo, sha(pedido)].join('\n');
  const k = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac('AWS4' + chave, dia), regiao));
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${id}/${escopo},SignedHeaders=${nomes.join(';')},Signature=${hmac(k, texto).toString('hex')}` };
}

function armazem(cfg) {
  // corpo: Buffer, { arquivo, tamanho } ou nada. Devolve a resposta com o corpo ainda por ler.
  function pedir(metodo, chave, { busca = {}, corpo } = {}) {
    const caminho = (cfg.base.pathname.replace(/\/$/, '') + `/${cfg.balde}` + (chave ? '/' + chave.split('/').map(codificar).join('/') : ''));
    const q = Object.keys(busca).sort().map(k => `${codificar(k)}=${codificar(String(busca[k]))}`).join('&');
    const tamanho = Buffer.isBuffer(corpo) ? corpo.length : corpo?.tamanho;
    const cabecalhos = { host: cfg.base.host, ...(corpo ? { 'content-length': tamanho } : {}) };
    const resumo = Buffer.isBuffer(corpo) ? sha(corpo) : corpo ? 'UNSIGNED-PAYLOAD' : sha('');
    const headers = assinar({ metodo, caminho, busca: q, cabecalhos, corpo: resumo, regiao: cfg.regiao, id: cfg.id, chave: cfg.chave, quando: new Date().toISOString().replace(/[-:]|\.\d+/g, '') });
    return new Promise((ok, no) => {
      const req = (cfg.base.protocol === 'http:' ? http : https).request({ method: metodo, hostname: cfg.base.hostname, port: cfg.base.port || undefined, path: caminho + (q ? '?' + q : ''), headers }, ok);
      req.setTimeout(30000, () => req.destroy(new Error('o cofre demorou para responder')));
      req.on('error', no);
      if (Buffer.isBuffer(corpo) || !corpo) return req.end(corpo);
      const f = fs.createReadStream(corpo.arquivo);
      f.on('error', (e) => req.destroy(e));
      f.pipe(req);
    });
  }
  async function texto(res) { const p = []; for await (const c of res) p.push(c); return Buffer.concat(p); }
  async function feito(res, aceitos = []) {
    if (res.statusCode >= 200 && res.statusCode < 300 || aceitos.includes(res.statusCode)) return res;
    const corpo = (await texto(res)).toString().match(/<Code>([^<]+)/)?.[1] || '';
    throw Object.assign(new Error(`o cofre respondeu ${res.statusCode} ${corpo}`.trim()), { status: res.statusCode });
  }
  return {
    async guardar(chave, corpo) { await texto(await feito(await pedir('PUT', chave, { corpo }))); },
    async ler(chave) { return texto(await feito(await pedir('GET', chave))); },
    async baixar(chave, destino) {
      const res = await feito(await pedir('GET', chave)), parcial = destino + '.vindo';
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      try {
        await pipeline(res, fs.createWriteStream(parcial));
        const certo = Number(res.headers['content-length']);
        if (Number.isFinite(certo) && fs.statSync(parcial).size !== certo) throw new Error('o arquivo veio incompleto');
        fs.renameSync(parcial, destino);
      } catch (e) { fs.rmSync(parcial, { force: true }); throw e; }
    },
    async apagar(chave) { await texto(await feito(await pedir('DELETE', chave), [404])); },
    async listar(prefixo) {
      const itens = [];
      for (let token; ;) {
        const xml = (await texto(await feito(await pedir('GET', '', { busca: { 'list-type': 2, prefix: prefixo, ...(token ? { 'continuation-token': token } : {}) } })))).toString();
        for (const [, c] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) itens.push({ chave: c.match(/<Key>([^<]*)/)[1], tamanho: Number(c.match(/<Size>(\d+)/)?.[1]) || 0 });
        token = /<IsTruncated>true/.test(xml) && xml.match(/<NextContinuationToken>([^<]*)/)?.[1].replace(/&amp;/g, '&');
        if (!token) return itens.sort((a, b) => (a.chave < b.chave ? -1 : 1));
      }
    }
  };
}

async function insistir(fn, vezes = 5, pausa = 2000) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= vezes || e.status === 403 || e.status === 401) throw e;
      await espera(pausa * i);
    }
  }
}

// ---------- passagem de um servidor para o outro ----------
const provaDaPassagem = (cfg, quando) => crypto.createHmac('sha256', 'nitegr-passagem|' + cfg.chave).update(String(quando)).digest('hex');
function passagemCerta(cfg, quando, prova) {
  if (Math.abs(Date.now() - Number(quando)) > 5 * 60000) return false;
  const a = Buffer.from(provaDaPassagem(cfg, quando)), b = Buffer.from(String(prova || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function pedirPassagem(cfg, publico) {
  if (!publico) return;
  let saude = null;
  try { saude = await (await fetch(publico + '/api/health', { signal: AbortSignal.timeout(6000) })).json(); } catch { return; } // ninguém no ar
  if (!saude?.cofre) return;
  console.log('[cofre] Pedindo ao servidor que está no ar para entregar as últimas mudanças…');
  await insistir(async () => {
    const quando = Date.now();
    const r = await fetch(publico + '/api/passagem', { method: 'POST', headers: { 'x-nitegr-quando': String(quando), 'x-nitegr-prova': provaDaPassagem(cfg, quando) }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`o servidor antigo não conseguiu entregar os dados (${r.status})`);
  }, 3, 3000);
}

// ---------- buscar tudo (roda antes de o banco abrir) ----------
const fotoDe = (chave) => chave.match(/^banco\/([\w-]+)\.db\.gz$/)?.[1];
async function trazer(database, cfg = configuracao()) {
  if (!cfg || fs.existsSync(database.DB_PATH)) return null;
  await pedirPassagem(cfg, process.env.RENDER_EXTERNAL_URL || env('COFRE_ANTERIOR'));
  const loja = armazem(cfg);
  const fotos = (await insistir(() => loja.listar('banco/'))).map(i => fotoDe(i.chave)).filter(Boolean).reverse();
  if (!fotos.length) { console.log('[cofre] O cofre está vazio: este é o começo.'); return null; }
  const pronto = database.DB_PATH + '.do-cofre';
  let ultimo;
  for (const foto of fotos) {
    let banco;
    // falha de rede não pode virar "usa a foto velha": só foto estragada passa para a anterior
    const gz = await insistir(() => loja.ler(`banco/${foto}.db.gz`));
    const partes = (await insistir(() => loja.listar(`diario/${foto}/`))).map(i => i.chave);
    const diario = [];
    for (let i = 0; i < partes.length; i += 8) diario.push(...await Promise.all(partes.slice(i, i + 8).map(p => insistir(() => loja.ler(p)))));
    try {
      banco = zlib.gunzipSync(gz);
      fs.mkdirSync(path.dirname(pronto), { recursive: true });
      fs.writeFileSync(pronto, banco);
      const linhas = [];
      for (let i = 0; i < partes.length; i++) {
        if (Number(partes[i].match(/(\d+)\.gz$/)?.[1]) !== i + 1) { console.error(`[cofre] falta a parte ${i + 1} do diário; usando até ali.`); break; }
        let parte;
        try { parte = JSON.parse(zlib.gunzipSync(diario[i])); }
        catch { console.error(`[cofre] a parte ${i + 1} do diário está ruim; usando até ali.`); break; }
        for (const l of parte) linhas.push(l);
      }
      const contas = database.aplicarDiario(pronto, linhas);
      fs.renameSync(pronto, database.DB_PATH);
      console.log(`[cofre] Banco de volta: ${contas} contas (foto ${foto} + ${linhas.length} mudanças).`);
      return { foto, contas };
    } catch (e) { ultimo = e; console.error(`[cofre] a foto ${foto} não serviu: ${e.message}`); }
  }
  throw new Error('nenhuma cópia do cofre abriu: ' + ultimo?.message);
}

// ---------- guardar enquanto o servidor trabalha ----------
// s: { db, pasta, caminhoDoAnexo(id), fotografar(arquivo), temporario, avisar(texto) }
function criar(s, cfg = configuracao()) {
  if (!cfg) return null;
  const loja = armazem(cfg);
  const instancia = crypto.randomBytes(8).toString('hex');
  let fila = [], foto = null, numero = 0, bytesDiario = 0, tamanhoFoto = 0, fotoEm = 0;
  let precisaFoto = true, congelado = false, relogio = null, correndo = null, falhas = 0, guardadoEm = 0;
  const la = new Map();        // o que já está no cofre: chave -> tamanho
  const enviar = new Set(), apagar = new Set();
  let conhecido = false;

  const local = (chave) => (chave.startsWith('anexos/') ? s.caminhoDoAnexo(chave.slice(7)) : s.caminhoDoAnexo(chave));
  function marcarArquivo(chave, saiu) {
    if (saiu) { enviar.delete(chave); if (chave.startsWith('anexos/')) apagar.add(chave); }
    else if (!la.has(chave)) { apagar.delete(chave); enviar.add(chave); }
  }
  // chamado pelo banco logo depois de cada gravação que deu certo
  function aoGravar(linhas) {
    for (const [tabela, chave, resto] of linhas) {
      if (tabela === 'anexos') marcarArquivo('anexos/' + chave, !resto);
      if (tabela === 'moderacao' && resto) marcarArquivo('quarentena/' + chave, false);
    }
    if (!precisaFoto) fila.push(...linhas);
    if (fila.length > 50000) { fila = []; precisaFoto = true; } // cofre fora do ar há tempo: a próxima foto leva tudo
    marcar();
  }
  function marcar(ms = RITMO) {
    if (relogio || congelado) return;
    relogio = setTimeout(() => { relogio = null; rodar().catch(() => {}); }, ms);
    relogio.unref?.();
  }

  async function novaFoto() {
    // outro servidor já assumiu? Então este não escreve mais nada.
    const antes = (await loja.listar('banco/')).map(i => fotoDe(i.chave)).filter(Boolean);
    if (foto && antes.some(f => f > foto)) {
      congelado = true;
      console.error('[cofre] Outro servidor assumiu o cofre. Este parou de guardar.');
      return antes;
    }
    const nova = `${String(Math.max(Date.now(), Number(antes.at(-1)?.split('-')[0] || 0) + 1)).padStart(15, '0')}-${instancia}`;
    const arq = path.join(s.temporario, `cofre-${nova}.db`);
    const estava = precisaFoto;
    let gz, marca = 0;
    try {
      s.fotografar(arq);
      // Até aqui a foto já tem. O que mudar durante o envio entra na fila e vai para o diário dela.
      marca = fila.length;
      precisaFoto = false;
      gz = await new Promise((ok, no) => zlib.gzip(fs.readFileSync(arq), { level: 6 }, (e, b) => (e ? no(e) : ok(b))));
      await loja.guardar(`banco/${nova}.db.gz`, gz);
    } catch (e) { precisaFoto = precisaFoto || estava; throw e; } finally { fs.rmSync(arq, { force: true }); }
    fila.splice(0, marca);
    foto = nova; numero = 0; bytesDiario = 0; tamanhoFoto = gz.length; fotoEm = Date.now();
    return [...antes, nova];
  }
  // ficam as 2 últimas fotos e uma por dia da última semana
  async function podar(fotos) {
    const dias = new Set(), fica = new Set(fotos.slice(-2));
    for (const f of [...fotos].reverse()) {
      const t = Number(f.split('-')[0]), dia = Math.floor(t / DIA);
      if (Date.now() - t < 7 * DIA && !dias.has(dia)) { dias.add(dia); fica.add(f); }
    }
    for (const f of fotos) {
      if (fica.has(f)) continue;
      for (const i of await loja.listar(`diario/${f}/`)) await loja.apagar(i.chave);
      await loja.apagar(`banco/${f}.db.gz`);
    }
  }
  async function mandarDiario() {
    const n = fila.length;
    if (!n) return;
    const gz = zlib.gzipSync(JSON.stringify(fila.slice(0, n)));
    await loja.guardar(`diario/${foto}/${String(numero + 1).padStart(6, '0')}.gz`, gz);
    fila.splice(0, n);
    numero++; bytesDiario += gz.length;
  }
  async function mandarArquivos() {
    if (!conhecido) {
      for (const p of ['anexos/', 'quarentena/']) for (const i of await loja.listar(p)) la.set(i.chave, i.tamanho);
      for (const id of Object.keys(s.db.uploads)) if (!la.has('anexos/' + id)) enviar.add('anexos/' + id);
      conhecido = true;
    }
    for (const chave of [...enviar]) {
      const arquivo = local(chave);
      if (arquivo && !la.has(chave)) {
        const { size } = fs.statSync(arquivo);
        await loja.guardar(chave, size ? { arquivo, tamanho: size } : Buffer.alloc(0));
        la.set(chave, size);
      }
      enviar.delete(chave);
    }
    for (const chave of [...apagar]) { await loja.apagar(chave); la.delete(chave); apagar.delete(chave); }
  }

  async function volta() {
    const velha = fotoEm && Date.now() - fotoEm > DIA && fila.length;
    if (precisaFoto || numero >= 1000 || bytesDiario > Math.max(2 * MB, tamanhoFoto * 2) || velha) {
      const fotos = await novaFoto();
      if (congelado) return;
      await mandarDiario();
      await podar(fotos).catch(e => console.warn('[cofre] limpeza:', e.message));
    } else await mandarDiario();
    await mandarArquivos();
    guardadoEm = Date.now();
  }
  // uma volta por vez; quem chama durante uma volta espera a próxima
  function rodar() {
    if (correndo) return correndo.then(rodar, rodar);
    if (congelado) return Promise.resolve();
    correndo = volta().then(() => {
      if (falhas) console.log('[cofre] Voltou a guardar normalmente.');
      falhas = 0;
      correndo = null;
      if (fila.length || enviar.size || apagar.size || precisaFoto) marcar();
    }, (e) => {
      correndo = null;
      if (!falhas++) { console.error('[cofre] NÃO CONSEGUI GUARDAR:', e.message, '— tentando de novo.'); }
      if (falhas === 5) s.avisar?.(e.message);
      marcar(Math.min(60000, RITMO * 2 ** Math.min(falhas, 5)));
      throw e;
    });
    return correndo;
  }
  const sobra = () => fila.length || precisaFoto || enviar.size || apagar.size;
  // manda tudo o que falta agora (desligamento ou passagem)
  async function despejar(prazo = 20000) {
    const fim = Date.now() + prazo;
    let erro = null;
    do {
      try { await rodar(); erro = null; } catch (e) { erro = e; await espera(400); }
      if (congelado) return;
    } while ((erro || sobra()) && Date.now() < fim);
    if (erro || sobra()) throw erro || new Error('não deu tempo de guardar tudo');
  }
  function congelar() { congelado = true; clearTimeout(relogio); relogio = null; }
  function descongelar() { congelado = false; foto = null; precisaFoto = true; fila = []; marcar(50); }
  // o banco inteiro foi trocado (backup restaurado)
  function recomecar() { precisaFoto = true; fila = []; for (const id of Object.keys(s.db.uploads)) marcarArquivo('anexos/' + id, false); marcar(50); }

  const vindo = new Map();
  function buscarArquivo(chave) {
    if (!vindo.has(chave)) vindo.set(chave, loja.baixar(chave, path.join(s.pasta, chave.replace(/^anexos\//, ''))).finally(() => vindo.delete(chave)));
    return vindo.get(chave);
  }
  // Os arquivos voltam por trás, com o app já aberto. Quem pedir um que ainda não veio espera só por ele.
  async function buscarArquivos() {
    let n = 0;
    const faltam = [...Object.keys(s.db.uploads).map(id => 'anexos/' + id), ...(s.db.flags || []).map(f => 'quarentena/' + f.id)].filter(c => !local(c));
    if (!faltam.length) return 0;
    const tem = new Map();
    for (const p of ['anexos/', 'quarentena/']) for (const i of await insistir(() => loja.listar(p))) tem.set(i.chave, i.tamanho);
    const lista = faltam.filter(c => tem.has(c));
    await Promise.all([0, 1, 2].map(async () => {
      for (let c; (c = lista.shift());) {
        if (local(c)) continue;
        const d = fs.statfsSync(s.pasta);
        if (Number(d.bavail) * Number(d.bsize) < tem.get(c) + 2048 * MB) return; // disco pequeno: vem só quando alguém pedir
        try { await insistir(() => buscarArquivo(c), 3); n++; } catch (e) { console.error(`[cofre] ${c}: ${e.message}`); }
      }
    }));
    if (n) console.log(`[cofre] ${n} arquivo(s) de volta.`);
    return n;
  }

  return {
    instancia, aoGravar, despejar, congelar, descongelar, recomecar, buscarArquivo, buscarArquivos,
    ligar() { marcar(50); buscarArquivos().catch(e => console.error('[cofre] arquivos:', e.message)); },
    passagemCerta: (quando, prova) => passagemCerta(cfg, quando, prova),
    get congelado() { return congelado; },
    estado: () => ({ ligado: true, guardadoEm, falhando: falhas > 0, pendente: !!sobra(), bytes: tamanhoFoto + bytesDiario + [...la.values()].reduce((a, b) => a + b, 0), arquivos: la.size })
  };
}

module.exports = { configuracao, assinar, armazem, trazer, criar };
