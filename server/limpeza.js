// Anexos que ninguém mais usa.
//
// Apagar a mensagem não apagava a foto: quem guardou o link continuava abrindo. Agora o link para
// de funcionar logo depois, e o arquivo sai do disco uma semana mais tarde. Esse tempo existe para
// um engano (ou um backup restaurado) não custar um arquivo que ainda faz falta.
//
// Regra de ouro: na dúvida o arquivo fica. Só sai o que não aparece em lugar nenhum do banco, e a
// conferência é refeita do zero no instante de apagar.
const fs = require('fs');
const path = require('path');

const { env } = require('./ambiente');
const store = require('./store');

const DIA = 86400000;
// Sem ajuste nenhum, só sai do disco o que alguém apagou de propósito (mensagem, foto trocada, servidor).
// Arquivo antigo que já estava sem uso fica: ninguém pediu para apagar. NITEGR_LIMPEZA_DIAS=30 inclui esses também.
// NITEGR_LIMPEZA_DIAS=0 nunca apaga arquivos do disco (o link de anexo apagado para de funcionar do mesmo jeito)
const DIAS = env('LIMPEZA_DIAS') === undefined || env('LIMPEZA_DIAS') === '' ? 7 : Math.max(0, Number(env('LIMPEZA_DIAS')) || 0);
const SO_PEDIDOS = !env('LIMPEZA_DIAS');
const ESPERA = (Number(env('LIMPEZA_ESPERA_S')) || 5) * 1000;
const INICIO = (Number(env('LIMPEZA_INICIO_S')) || 600) * 1000;

const ID = /(?<![0-9a-f])[0-9a-f]{24}(?![0-9a-f])/g;
// campo do banco que guarda um arquivo. As aspas não têm como vir do texto de uma pessoa: no JSON elas saem como \"
const CAMPO = /"(?:avatar|banner|icon|icone|image|imagem|foto|sound|som)":"\/uploads\/([0-9a-f]{24})"/g;
const NO_TEXTO = /\/uploads\/([0-9a-f]{24})/g;
const ids = (coisa) => String(typeof coisa === 'string' ? coisa : JSON.stringify(coisa) || '').match(ID) || [];

// certos: o arquivo está em uso de verdade (anexo de mensagem, avatar, banner, ícone, item da loja).
// citados: o id aparece em algum outro canto do banco. Também segura o arquivo, mas não traz de
// volta um link que já parou de funcionar: colar o endereço numa conversa não desfaz o apagar.
function usos(db) {
  const certos = new Set(), citados = new Set();
  for (const lista of Object.values(db.messages)) for (const m of lista) {
    for (const a of m.attachments || []) certos.add(a.id);
    // endereço escrito na mensagem: vale o de quem mandou o arquivo, não o de quem copiou o link
    const dono = (texto, autor) => { if (texto?.includes('/uploads/')) for (const [, id] of texto.matchAll(NO_TEXTO)) if (db.uploads[id]?.ownerId === autor) citados.add(id); };
    dono(m.content, m.authorId);
    for (const t of m.thread || []) dono(t.content, t.authorId);
    // o que uma versão nova passar a guardar na mensagem
    for (const k in m) if (m[k] && typeof m[k] === 'object' && !['attachments', 'thread', 'reactions', 'replyTo', 'poll'].includes(k)) for (const id of ids(m[k])) citados.add(id);
  }
  // todas as outras listas, inclusive as que ainda vão existir
  for (const [k, v] of Object.entries(db)) {
    if (['messages', 'uploads', 'sessions'].includes(k)) continue;
    const texto = JSON.stringify(v) || '';
    for (const [, id] of texto.matchAll(CAMPO)) certos.add(id);
    for (const id of texto.match(ID) || []) citados.add(id);
  }
  return { certos, citados };
}

// gravar(): põe o banco no disco agora e diz se deu certo
function criar(db, { gravar, salvarDepois = () => {}, agora = Date.now, dias = DIAS, soPedidos = SO_PEDIDOS, pasta = store.UPLOAD_DIR }) {
  let soltos = new Set(), relogio = null;

  // O registro sai do banco antes do arquivo sair do disco: se a gravação falhar, nada é apagado.
  function apagar(lista) {
    const antes = lista.filter(id => db.uploads[id]).map(id => [id, db.uploads[id]]);
    if (!antes.length) return 0;
    for (const [id] of antes) delete db.uploads[id];
    if (!gravar()) { for (const [id, meta] of antes) db.uploads[id] = meta; return 0; }
    // só na pasta atual; as pastas de versões antigas nunca são alteradas
    for (const [id] of antes) if (/^[0-9a-f]{24}$/.test(id)) try { fs.rmSync(path.join(pasta, id), { force: true }); } catch (e) { console.error(`[anexos] não consegui apagar ${id}: ${e.message}`); }
    const bytes = antes.reduce((a, [, meta]) => a + (meta.size || 0), 0);
    console.log(`[anexos] ${antes.length} arquivo(s) sem uso removido(s) (${(bytes / 1048576).toFixed(1)} MB).`);
    return antes.length;
  }

  function conferir() {
    const largados = soltos;
    soltos = new Set();
    if (!Object.keys(db.uploads).length) return 0;
    const t = agora(), { certos, citados } = usos(db), vencidos = [];
    let mudou = false;
    for (const [id, meta] of Object.entries(db.uploads)) {
      if (certos.has(id)) { if (meta.semUso) { delete meta.semUso; delete meta.pedido; mudou = true; } continue; }
      if (largados.has(id) && !citados.has(id) && !meta.pedido) { meta.pedido = true; mudou = true; }
      if (meta.semUso) { if (dias && (meta.pedido || !soPedidos) && t - meta.semUso > dias * DIA) vencidos.push(id); continue; }
      if (citados.has(id)) continue;
      // arquivo enviado há pouco pode estar numa mensagem que a pessoa ainda está escrevendo
      if (largados.has(id) || t - (meta.createdAt || 0) > DIA) { meta.semUso = t; mudou = true; }
    }
    if (mudou) salvarDepois();
    return apagar(vencidos);
  }

  // Avisa que estas coisas (mensagem, servidor, endereço de avatar) acabaram de ser apagadas ou trocadas.
  function soltar(...coisas) {
    for (const c of coisas) for (const id of ids(c)) if (db.uploads[id]) soltos.add(id);
    if (!soltos.size || relogio) return;
    relogio = setTimeout(() => { relogio = null; try { conferir(); } catch (e) { console.error('[anexos]', e); } }, ESPERA);
    relogio.unref?.();
  }

  // Conta apagada: os arquivos dela que ninguém usa saem na hora, sem a semana de espera.
  function apagarDaConta(uid) {
    const t = agora(), { certos, citados } = usos(db), sair = [];
    for (const [id, meta] of Object.entries(db.uploads)) {
      if (meta.ownerId !== uid || certos.has(id)) continue;
      if (citados.has(id)) meta.semUso ||= t; else sair.push(id);
    }
    return apagar(sair);
  }

  function ligar() {
    const rodar = () => { try { conferir(); } catch (e) { console.error('[anexos]', e); } };
    setTimeout(rodar, INICIO).unref();
    setInterval(rodar, 3600000).unref();
  }
  return { conferir, soltar, apagarDaConta, ligar };
}

module.exports = { criar, usos };
