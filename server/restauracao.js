// Backup completo (banco + anexos num arquivo só) e a volta dele pelo painel ou pela tela de entrada.
//
// Um arquivo recebido nunca vira o banco em uso: ele é aberto só para leitura, cada registro é
// conferido e um banco novo é escrito do zero. Assim gatilhos, visões e tabelas estranhas ficam de
// fora, e versões antigas passam pela mesma atualização de sempre (store.normalize).
//
// O backup completo é um .tar comum: nitegr.db primeiro e depois anexos/<id>. Abre em qualquer
// programa de arquivos compactados, se um dia a pessoa precisar olhar dentro.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const express = require('express');

const { env } = require('./ambiente');
const database = require('./database');
const store = require('./store');
const { conferir: conferirCombinado } = require('./combinados');
const { conferir: conferirJogo } = require('./jogos');
const { conferir: conferirBots } = require('./bots');
const { limpar: limparTema } = require('./temas');

const MB = 1048576;
const LIMITE_BANCO = Math.max(1, Number(env('RESTAURAR_MB')) || 256) * MB;
const LIMITE_COMPLETO = Math.max(1, Number(env('BACKUP_COMPLETO_MB')) || 1024) * MB;
const PASTA = path.join(database.DATA_DIR, 'restaurando');
const VALIDADE = 20 * 60000; // tempo entre enviar o arquivo e confirmar
const ID_ANEXO = /^[0-9a-f]{24}$/;

class Recusa extends Error { constructor(texto, status = 422) { super(texto); this.status = status; } }
const NAO_E_BACKUP = 'Este arquivo não é um backup do NiteGR.';
const DANIFICADO = 'O arquivo está danificado ou veio incompleto. Baixe ou copie de novo e tente outra vez.';

// ---------- .tar ----------
function cabecalho(nome, tamanho) {
  const h = Buffer.alloc(512);
  const octal = (n, casas) => n.toString(8).padStart(casas, '0') + '\0';
  h.write(nome, 0, 100);
  h.write(octal(0o600, 7), 100); h.write(octal(0, 7), 108); h.write(octal(0, 7), 116);
  h.write(octal(tamanho, 11), 124); h.write(octal(Math.floor(Date.now() / 1000), 11), 136);
  h.write('        ', 148); h.write('0', 156); h.write('ustar\0' + '00', 257);
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
const sobra = (n) => (512 - (n % 512)) % 512;

// Escolhe o que cabe: primeiro fotos de perfil, ícones e loja, depois os anexos mais novos.
function escolherAnexos(db, espaco) {
  const visiveis = new Set(JSON.stringify([db.users, db.servers, db.groups, db.shopItems]).match(/[0-9a-f]{24}/g) || []);
  const ids = Object.keys(db.uploads).filter(id => ID_ANEXO.test(id))
    .sort((a, b) => visiveis.has(b) - visiveis.has(a) || (db.uploads[b].createdAt || 0) - (db.uploads[a].createdAt || 0));
  const anexos = [];
  let bytes = 0, fora = 0;
  for (const id of ids) {
    const file = store.uploadPath(id);
    if (!file) continue; // já não existe no disco
    const { size } = fs.statSync(file);
    if (bytes + size + 1024 > espaco) { fora++; continue; }
    bytes += size + 1024;
    anexos.push({ nome: `anexos/${id}`, file, size });
  }
  return { anexos, fora };
}

function montarCompleto(db, bancoFile) {
  const banco = { nome: 'nitegr.db', file: bancoFile, size: fs.statSync(bancoFile).size };
  const { anexos, fora } = escolherAnexos(db, LIMITE_COMPLETO - banco.size);
  const itens = [banco, ...anexos];
  const tamanho = itens.reduce((a, i) => a + 512 + i.size + sobra(i.size), 1024);
  async function* partes() {
    for (const i of itens) {
      yield cabecalho(i.nome, i.size);
      let lido = 0;
      if (i.size) for await (const p of fs.createReadStream(i.file, { end: i.size - 1 })) { lido += p.length; yield p; }
      if (lido !== i.size) throw new Error(`${i.nome} mudou durante o backup`);
      yield Buffer.alloc(sobra(i.size));
    }
    yield Buffer.alloc(1024);
  }
  return { tamanho, anexos: anexos.length, fora, fluxo: Readable.from(partes(), { objectMode: false }) };
}

// Lista o conteúdo sem extrair nada. Só aceita os nomes que o próprio NiteGR escreve.
function lerIndice(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const total = fs.fstatSync(fd).size;
    const h = Buffer.alloc(512);
    let pos = 0, banco = null;
    const anexos = new Map();
    for (;;) {
      if (fs.readSync(fd, h, 0, 512, pos) !== 512) throw new Recusa(DANIFICADO);
      if (h.every(b => b === 0)) break;
      const soma = parseInt(h.toString('latin1', 148, 156), 8);
      h.fill(32, 148, 156);
      if (soma !== h.reduce((a, b) => a + b, 0)) throw new Recusa(DANIFICADO);
      const nome = h.toString('latin1', 0, 100).replace(/\0.*$/s, '');
      const size = parseInt(h.toString('latin1', 124, 136), 8);
      const item = { pos: pos + 512, size };
      pos += 512 + size + sobra(size);
      if (!Number.isSafeInteger(size) || size < 0 || pos > total) throw new Recusa(DANIFICADO);
      const id = /^anexos\/(.+)$/.exec(nome)?.[1];
      if (!banco && nome === 'nitegr.db') banco = item;
      else if (banco && ID_ANEXO.test(id || '')) anexos.set(id, item);
      else throw new Recusa(NAO_E_BACKUP);
    }
    if (!banco) throw new Recusa(NAO_E_BACKUP);
    return { banco, anexos };
  } finally { fs.closeSync(fd); }
}
const copiarTrecho = (de, item, para) => (item.size
  ? pipeline(fs.createReadStream(de, { start: item.pos, end: item.pos + item.size - 1 }), fs.createWriteStream(para))
  : fs.promises.writeFile(para, ''));

// Descobre se é banco puro ou backup completo e devolve o caminho do banco e os anexos.
async function abrirPacote(file) {
  const inicio = Buffer.alloc(512);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, inicio, 0, 512, 0); } finally { fs.closeSync(fd); }
  if (inicio.toString('latin1', 0, 16) === 'SQLite format 3\0') {
    if (fs.statSync(file).size > LIMITE_BANCO) throw new Recusa('O banco deste backup é grande demais para restaurar por aqui.', 413);
    return { banco: file, anexos: new Map() };
  }
  if (inicio.toString('latin1', 257, 262) !== 'ustar') throw new Recusa(NAO_E_BACKUP);
  const { banco, anexos } = lerIndice(file);
  if (banco.size > LIMITE_BANCO) throw new Recusa('O banco deste backup é grande demais para restaurar por aqui.', 413);
  const saida = file + '.db';
  await copiarTrecho(file, banco, saida);
  return { banco: saida, anexos };
}

// ---------- leitura e conferência do banco recebido ----------
const objeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v) => typeof v === 'string';
const idSimples = (v) => texto(v) && /^[\w:.-]{1,120}$/.test(v) && !v.includes('..') && v !== '__proto__';

const numeroDeConta = (v) => texto(v) && /^\d{1,9}$/.test(v);

// campo com o tipo errado volta ao valor padrão: um registro torto não pode derrubar o servidor depois
function consertar(alvo, padrao) {
  for (const [k, v] of Object.entries(padrao)) {
    const atual = alvo[k];
    if (atual === undefined) continue; // o normalize preenche
    const certo = v === null ? atual === null || objeto(atual)
      : Array.isArray(v) ? Array.isArray(atual)
        : objeto(v) ? objeto(atual) : typeof atual === typeof v;
    if (!certo) alvo[k] = structuredClone(v);
  }
}
const CONFERIR = {
  usuarios(u, chave) {
    if (!/^\d{1,9}$/.test(chave) || !objeto(u) || String(u.id) !== chave || !texto(u.displayName)) return false;
    u.id = chave;
    consertar(u, store.defaultUserFields());
    for (const k of ['friends', 'incoming', 'outgoing', 'blocked', 'dms', 'inventory', 'ips', 'devices']) if (u[k]) u[k] = u[k].filter(texto);
    for (const k of ['recoveryCodes', 'notices']) if (u[k]) u[k] = u[k].filter(objeto);
    const p = objeto(u.password) ? u.password : {};
    u.password = { ...p, hash: texto(p.hash) ? p.hash : '', mode: p.mode === 'temp' ? 'temp' : 'fixed', history: Array.isArray(p.history) ? p.history.filter(texto) : [] };
    return true;
  },
  sessoes: (s, chave) => /^[0-9a-f]{64}$/.test(chave) && objeto(s) && texto(s.uid) && Number.isFinite(s.expiresAt),
  mensagens(m) {
    if (!objeto(m) || !idSimples(String(m.id)) || !texto(m.content ?? '')) return false;
    consertar(m, { attachments: [], reactions: {}, thread: [], content: '' });
    for (const k of ['attachments', 'thread']) if (m[k]) m[k] = m[k].filter(objeto);
    for (const k of Object.keys(m.reactions || {})) if (!Array.isArray(m.reactions[k])) delete m.reactions[k];
    // cartão torto sai, e a mensagem continua com o texto que já dizia a mesma coisa
    if (m.combinado !== undefined && !(m.combinado = conferirCombinado(m.combinado))) delete m.combinado;
    if (m.jogo !== undefined && !(m.jogo = conferirJogo(m.jogo))) delete m.jogo;
    return true;
  },
  servidores(s) {
    if (!objeto(s) || !idSimples(s.id) || !texto(s.name) || !Array.isArray(s.channels) || !Array.isArray(s.roles)) return false;
    consertar(s, { members: {}, timeouts: {}, bans: [], auditLog: [], invites: [] });
    s.channels = s.channels.filter(c => objeto(c) && idSimples(c.id) && texto(c.name));
    s.roles = s.roles.filter(r => objeto(r) && idSimples(r.id) && Array.isArray(r.permissions));
    if (s.invites) s.invites = s.invites.filter(i => objeto(i) && texto(i.code));
    for (const [k, v] of Object.entries(s.members || {})) if (!Array.isArray(v)) delete s.members[k];
    if (s.bots !== undefined) s.bots = conferirBots(s.bots);
    return true;
  },
  grupos: (g) => objeto(g) && idSimples(g.id) && Array.isArray(g.members),
  ideias(i) {
    if (!objeto(i) || !idSimples(i.id) || !texto(i.titulo)) return false;
    if (!numeroDeConta(i.uid)) i.uid = null;
    i.votos = Array.isArray(i.votos) ? [...new Set(i.votos.filter(numeroDeConta))] : [];
    if (!texto(i.texto)) i.texto = '';
    if (!texto(i.resposta)) i.resposta = '';
    if (!['aberta', 'fazendo', 'pronta', 'nao'].includes(i.situacao)) i.situacao = 'aberta';
    return true;
  },
  temas(t) {
    const limpo = objeto(t) && idSimples(t.id) && numeroDeConta(t.uid) && texto(t.nome) ? limparTema(t) : null;
    if (!limpo) return false;
    t.nome = t.nome.slice(0, 30);
    t.usos = Array.isArray(t.usos) ? [...new Set(t.usos.filter(numeroDeConta))] : [];
    t.createdAt = Number(t.createdAt) || 0;
    Object.assign(t, limpo);
    return true;
  },
  // a tela Hoje conta os pedidos quando a equipe entra: um torto impediria o dono de entrar
  pedidos_suporte(t) {
    if (!objeto(t) || !idSimples(t.id) || !texto(t.title) || !texto(t.text) || !(numeroDeConta(t.uid) || objeto(t.visitante))) return false;
    t.replies = Array.isArray(t.replies) ? t.replies.filter(r => objeto(r) && texto(r.text)) : [];
    return true;
  },
  // o id vira nome de arquivo: fora do formato, não entra
  anexos: (a, chave) => ID_ANEXO.test(chave) && objeto(a) && texto(a.mime) && texto(a.name),
  moderacao: (f) => objeto(f) && /^[\w-]{1,80}$/.test(String(f.id)),
  config(v, chave) {
    if (!idSimples(chave)) return false;
    if (chave === 'pixOrders' && Array.isArray(v)) v.splice(0, v.length, ...v.filter(objeto));
    if (['pixOrders', 'extraAdmins', 'hiddenItems'].includes(chave)) return Array.isArray(v);
    if (chave === 'nextUserId') return Number.isSafeInteger(v) && v > 0;
    if (chave === 'automod') return objeto(v) && ['sexual', 'gore'].every(k => v[k] === undefined || objeto(v[k]));
    return true;
  }
};

function lerBanco(file) {
  const driver = database.loadDriver();
  if (!driver) throw new Recusa('Este servidor está sem SQLite e não consegue restaurar backups.', 501);
  let c = null;
  try {
    try {
      c = driver.open(file, { readOnly: true });
      c.exec('PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON;');
      if (Object.values(c.prepare('PRAGMA integrity_check(1)').get())[0] !== 'ok') throw new Error('integridade');
    } catch { throw new Recusa(DANIFICADO); }
    const versao = c.prepare('PRAGMA user_version').get().user_version;
    if (versao > database.VERSAO_ESQUEMA) throw new Recusa('Este backup foi feito por um NiteGR mais novo que este. Atualize o servidor e tente de novo.');
    const tabelas = new Set(c.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE 'CREATE TABLE%'").all().map(r => r.name));
    const colunas = (t) => new Set(c.prepare(`PRAGMA table_info(${t})`).all().map(r => r.name));
    for (const t of ['usuarios', 'mensagens', 'config']) {
      const tem = tabelas.has(t) ? colunas(t) : new Set();
      if (!tem.has('chave') || !tem.has('dados') || (t === 'mensagens' && !tem.has('canal'))) throw new Recusa(NAO_E_BACKUP);
    }
    const db = { meta: {}, users: {}, sessions: {}, messages: {}, uploads: {}, servers: [], groups: [], reports: [], platformBans: [], adminLog: [], shopItems: [], flags: [], tickets: [], ideias: [], temas: [] };
    let ignoradas = 0;
    for (const t of database.buildTables({ isAdmin: () => false, isBanned: () => false })) {
      if (!tabelas.has(t.name)) continue; // tabela criada numa versão mais nova
      const tem = colunas(t.name);
      if (!tem.has('chave') || !tem.has('dados')) throw new Recusa(NAO_E_BACKUP);
      const ordem = t.name === 'mensagens' || !tem.has('pos') ? 'rowid' : 'pos, rowid';
      const q = c.prepare(`SELECT chave, dados${t.name === 'mensagens' ? ', canal' : ''} FROM ${t.name} ORDER BY ${ordem}`);
      for (const r of q.iterate ? q.iterate() : q.all()) {
        const chave = String(r.chave);
        let v, serve = false;
        try {
          v = JSON.parse(r.dados);
          serve = chave !== '__proto__' && (CONFERIR[t.name] || objeto)(v, chave) && (t.kind !== 'nested' || idSimples(r.canal));
        } catch { /* linha ilegível */ }
        if (!serve) {
          // conta que não dá para ler é perda grave: melhor recusar do que voltar faltando gente
          if (t.name === 'usuarios') throw new Recusa(DANIFICADO);
          ignoradas++;
        } else if (t.kind === 'nested') (db.messages[r.canal] ||= []).push(v);
        else if (t.kind === 'list') t.get(db).push(v);
        else t.get(db)[chave] = v;
      }
    }
    if (!db.users['1']) throw new Recusa('Este backup não tem a conta #1, então não dá para saber de quem ele é.');
    db.meta.nextUserId = Math.max(db.meta.nextUserId || 1, ...Object.keys(db.users).map(id => Number(id) + 1));
    for (const [k, s] of Object.entries(db.sessions)) if (!db.users[s.uid] || s.expiresAt < Date.now()) delete db.sessions[k];
    store.normalize(db);
    db.version = store.DB_VERSION;
    return { db, ignoradas };
  } catch (e) {
    if (e instanceof Recusa) throw e;
    console.error('[restauração] leitura do backup:', e.message);
    throw new Recusa(DANIFICADO);
  } finally { try { c && c.close(); } catch {} }
}

function resumir(db, anexos, ignoradas) {
  let mensagens = 0, ultima = 0;
  const visto = (t) => { if (Number.isFinite(t) && t > ultima && t <= Date.now()) ultima = t; };
  for (const lista of Object.values(db.messages)) { mensagens += lista.length; visto(lista.at(-1)?.createdAt); }
  for (const u of Object.values(db.users)) { visto(u.lastSeen); visto(u.createdAt); }
  return {
    contas: Object.keys(db.users).length, servidores: db.servers.length, mensagens, dono: db.users['1'].displayName,
    anexosNoBanco: Object.keys(db.uploads).length, anexosNoArquivo: [...anexos.keys()].filter(id => db.uploads[id]).length,
    ultimaAtividade: ultima, ignoradas
  };
}

// Copia os anexos antes da troca do banco. Só acrescenta arquivos; devolve os que criou,
// para poder desfazer se a restauração parar no meio.
async function trazerAnexos(pacote, file, uploads) {
  const criados = [];
  try {
    for (const [id, item] of pacote.anexos) {
      const meta = uploads[id];
      if (!meta || (meta.size && meta.size !== item.size)) continue;
      const destino = path.join(store.UPLOAD_DIR, id);
      const existe = fs.existsSync(destino);
      if (existe && fs.statSync(destino).size === item.size) continue;
      await copiarTrecho(file, item, destino + '.restaurando');
      await fs.promises.rename(destino + '.restaurando', destino);
      if (!existe) criados.push(destino);
    }
  } catch (e) { desfazerAnexos(criados); throw e; }
  return criados;
}
function desfazerAnexos(criados) { for (const f of criados) try { fs.rmSync(f, { force: true }); } catch {} }

// ---------- rotas ----------
// s: { usuario(req), ip(req), contas(), hashDoDono(), livre(), podeRestaurar(), pedeChave, chaveCerta(v), trocar(db, resumo, { vazio }) }
function rotas(app, s) {
  fs.rmSync(PASTA, { recursive: true, force: true }); // sobras de uma tentativa interrompida
  const recebidos = new Map(); // ticket -> { file, pacote, hash, resumo, ate }
  const envios = new Map();    // ip -> [instantes]
  const erros = new Map();     // quem -> { n, ate }
  let recebendo = 0, aplicando = false;

  const descartar = (ticket) => {
    const r = recebidos.get(ticket);
    recebidos.delete(ticket);
    if (r) for (const ext of ['', '.db', '.db-wal', '.db-shm', '-wal', '-shm']) fs.rm(r.file + ext, { force: true }, () => {});
  };
  setInterval(() => {
    const t = Date.now();
    for (const [k, r] of recebidos) if (r.ate < t && !r.emUso) descartar(k);
    for (const [k, l] of envios) if (l.at(-1) < t - 600000) envios.delete(k);
    for (const [k, e] of erros) if (e.ate < t - 600000) erros.delete(k);
  }, 60000).unref();

  // Só a conta #1, ou qualquer pessoa enquanto o servidor não tem nenhuma conta.
  function permissao(req) {
    if (s.usuario(req)?.id === '1') return 'dono';
    if (s.contas() === 0) return 'vazio';
    throw new Recusa('Só a conta #1 pode restaurar um backup.', 403);
  }
  const rota = (fn) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const r = await fn(req, res);
      if (!res.headersSent) res.json({ ok: true, ...r });
    } catch (e) {
      if (!(e instanceof Recusa)) console.error('[restauração]', e);
      if (res.headersSent || res.destroyed) return;
      const semLer = req.headers['content-type'] === 'application/octet-stream' && !req.complete;
      if (semLer) { req.resume(); res.set('Connection', 'close'); res.on('finish', () => setTimeout(() => req.destroy(), 500)); }
      res.status(e instanceof Recusa ? e.status : 500).json({
        ok: false, error: e instanceof Recusa ? e.message : 'Não deu para restaurar. Nada foi trocado, seus dados continuam como estavam.', ...e.extra
      });
    }
  };

  app.get('/api/restaurar', rota(() => ({ vazio: s.contas() === 0 && s.podeRestaurar(), chave: s.pedeChave })));

  app.post('/api/restaurar/enviar', rota(async (req) => {
    permissao(req);
    if (!s.podeRestaurar()) throw new Recusa('Este servidor está sem SQLite e não consegue restaurar backups.', 501);
    if (aplicando) throw new Recusa('Já existe uma restauração em andamento.', 409);
    const ip = s.ip(req), t = Date.now();
    const meus = (envios.get(ip) || []).filter(x => t - x < 600000);
    if (meus.length >= 6) throw new Recusa('Muitas tentativas. Espere 10 minutos e tente de novo.', 429);
    if (recebendo >= 2) throw new Recusa('Já existe um backup sendo enviado. Espere um pouco e tente de novo.', 429);
    envios.set(ip, [...meus, t]);
    const limite = LIMITE_COMPLETO + MB;
    const declarado = Number(req.headers['content-length'] || 0);
    if (declarado > limite) throw new Recusa(`O arquivo é grande demais. O limite é ${Math.round(LIMITE_COMPLETO / MB)} MB.`, 413);
    const livre = s.livre();
    if (livre !== null && livre < declarado * 2 + 200 * MB) throw new Recusa('O servidor está sem espaço em disco para receber este backup.', 507);

    // o envio novo substitui o anterior da mesma pessoa, e no máximo 3 esperam confirmação
    const parados = [...recebidos].filter(([, r]) => !r.emUso);
    parados.forEach(([k, r], i) => { if (r.ip === ip || i < parados.length - 2) descartar(k); });
    const ticket = crypto.randomBytes(16).toString('hex');
    const file = path.join(PASTA, ticket);
    const registro = { file, ip, ate: t + VALIDADE };
    fs.mkdirSync(PASTA, { recursive: true });
    recebendo++;
    try {
      let bytes = 0;
      req.setTimeout(60000, () => req.destroy(new Error('envio parado')));
      await pipeline(req, async function* (origem) {
        for await (const p of origem) {
          bytes += p.length;
          if (bytes > limite) throw new Recusa(`O arquivo é grande demais. O limite é ${Math.round(LIMITE_COMPLETO / MB)} MB.`, 413);
          yield p;
        }
      }, fs.createWriteStream(file, { mode: 0o600 }));
      req.setTimeout(0);
      if (bytes < 512) throw new Recusa(NAO_E_BACKUP);
      registro.pacote = await abrirPacote(file);
      const { db, ignoradas } = lerBanco(registro.pacote.banco);
      registro.hash = db.users['1'].password.hash;
      registro.resumo = resumir(db, registro.pacote.anexos, ignoradas);
      registro.ate = Date.now() + VALIDADE;
      recebidos.set(ticket, registro);
      return { ticket, resumo: registro.resumo };
    } catch (e) {
      recebidos.set(ticket, registro);
      descartar(ticket);
      throw e;
    } finally { recebendo--; }
  }));

  app.post('/api/restaurar/aplicar', express.json({ limit: '8kb' }), rota(async (req) => {
    const modo = permissao(req);
    const quem = modo === 'dono' ? 'dono' : s.ip(req);
    const e = erros.get(quem) || { n: 0, ate: 0 };
    if (e.ate > Date.now()) throw new Recusa(`Muitas tentativas. Tente de novo em ${Math.ceil((e.ate - Date.now()) / 60000)} min.`, 429);
    const r = recebidos.get(String(req.body?.ticket || ''));
    if (!r || r.ate < Date.now()) throw new Recusa('O envio expirou. Escolha o arquivo de novo.', 410);
    const senha = String(req.body?.senha ?? '').slice(0, 200);
    const errou = (texto) => {
      e.n++;
      if (e.n >= 5) { e.n = 0; e.ate = Date.now() + 5 * 60000; }
      erros.set(quem, e);
      throw new Recusa(texto, 403);
    };
    if (modo === 'vazio' && !s.chaveCerta(req.body?.chave)) errou('A chave do dono não confere. Ela está no painel do Render, em NITEGR_CHAVE_DONO.');
    if (!store.verifyPassword(senha, modo === 'dono' ? s.hashDoDono() : r.hash)) {
      errou(modo === 'dono' ? 'Senha incorreta.' : 'Esta não é a senha que a conta #1 tinha neste backup.');
    }
    erros.delete(quem);
    const mesmaSenha = store.verifyPassword(senha, r.hash);
    if (!mesmaSenha && req.body?.ciente !== true) {
      const aviso = new Recusa('Neste backup a conta #1 tem outra senha. Depois de restaurar, só ela vai funcionar.', 409);
      aviso.extra = { outraSenha: true };
      throw aviso;
    }
    if (aplicando) throw new Recusa('Já existe uma restauração em andamento.', 409);
    aplicando = r.emUso = true;
    let criados = [];
    try {
      const { db } = lerBanco(r.pacote.banco);
      criados = await trazerAnexos(r.pacote, r.file, db.uploads);
      // Daqui em diante é tudo de uma vez, sem pausa. Enquanto os anexos eram copiados alguém
      // pode ter criado uma conta ou a sessão do dono pode ter acabado: confere de novo.
      if (permissao(req) !== modo) throw new Recusa('Algo mudou no servidor durante a restauração. Tente de novo.', 409);
      const feito = s.trocar(db, r.resumo, { vazio: modo === 'vazio' });
      console.log(`[restauração] Backup restaurado: ${feito.contas} contas, ${feito.servidores} servidores, ${feito.mensagens} mensagens, ${criados.length} anexos.`);
      return { ...feito, anexos: criados.length, mesmaSenha };
    } catch (err) {
      desfazerAnexos(criados);
      throw err;
    } finally {
      aplicando = r.emUso = false;
      descartar(String(req.body.ticket));
    }
  }));
}

module.exports = { rotas, montarCompleto, lerBanco, abrirPacote, resumir, Recusa };
