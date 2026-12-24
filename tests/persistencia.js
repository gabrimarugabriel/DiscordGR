// Teste de durabilidade e performance do banco (roda com `npm test`).
// 1) mede save() incremental contra a varredura completa antiga;
// 2) edita, reage, fixa, apaga, poda e remove canais;
// 3) reabre o arquivo e confere que tudo chegou ao disco.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dgr-persist-'));
process.env.NITEGR_DADOS = process.env.DISCORDGR_DADOS = DIR;
const database = require('../server/database');

const ctx = { isAdmin: () => false, isBanned: () => false };
const user = {
  id: '1', displayName: 'Teste', createdAt: 1, lastSeen: 1, points: 2000, xp: 0,
  inventory: [], equipped: {}, friends: [], incoming: [], outgoing: [], blocked: [], notes: {}, dms: [],
  recoveryCodes: [], gr: { tier: 'none', expiresAt: 0, lifetime: false }, daily: { last: '', streak: 0 },
  settings: { friendRequests: 'everyone' }, profileColors: null, ips: [], devices: [], globalMuteUntil: 0, notices: [],
  password: { hash: 'a'.repeat(32) + ':' + 'b'.repeat(128), mode: 'fixed', expiresAt: 0, history: [], changedAt: 1 }
};
const TOTAL = 10000;
const messages = Array.from({ length: TOTAL }, (_, i) => ({
  id: 'm' + String(i).padStart(6, '0'), channelId: 'geral', authorId: '1', content: 'Mensagem ' + i,
  attachments: [], reactions: {}, thread: [], createdAt: 1700000000000 + i
}));
messages[1].content = 'Mensagem 1 AGULHA_UNICA';
messages[2].content = 'Ação acentuada';
const db = {
  meta: { nextUserId: 2, createdAt: Date.now() }, users: { '1': user }, sessions: {},
  messages: { geral: messages }, uploads: {}, servers: [], groups: [], reports: [],
  platformBans: [], adminLog: [], shopItems: [], flags: []
};
db.meta.pixOrders = [{ id: 'pix-teste', uid: '1', to: '1', tier: 'lite', amount: 4.9, status: 'under_review', createdAt: 1, expiresAt: 9999999999999, payload: '000201-pedido-teste', paidAt: 2 }];

let p = database.createPersistence(ctx);
if (!p) throw new Error('SQLite indisponível neste Node.js');
p.save(db);

const checks = {
  nadaMudouNadaGrava: p.save(db) === 0 && p.save(db, { full: true }) === 0
};

function measure(fn, n = 8) {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) fn(i);
  return Number(process.hrtime.bigint() - t0) / 1e6 / n;
}
const oldMs = measure(() => p.save(db, { full: true }));
const newMs = measure((i) => {
  db.messages.geral.push({ id: 'nova' + i, channelId: 'geral', authorId: '1', content: 'nova', createdAt: Date.now() });
  p.save(db);
});
console.log(`  mensagens: ${TOTAL} | varredura antiga: ${oldMs.toFixed(1)} ms | incremental: ${newMs.toFixed(1)} ms (${(oldMs / Math.max(newMs, 0.01)).toFixed(1)}x)`);

const tail = db.messages.geral.length;
const ids = Object.fromEntries(Object.entries({ editada: tail - 5, reacao: tail - 4, fixada: tail - 3, topico: tail - 2, apagada: tail - 1 }).map(([k, i]) => [k, db.messages.geral[i].id]));
for (const m of db.messages.geral) {
  if (m.id === ids.editada) m.content = 'EDITADA';
  if (m.id === ids.reacao) m.reactions = { '🔥': ['1'] };
  if (m.id === ids.fixada) m.pinned = true;
  if (m.id === ids.topico) m.thread = [{ id: 't1', authorId: '1', content: 'resposta', createdAt: 1 }];
  if (Object.values(ids).includes(m.id)) p.markMessage('geral', m.id);
}
db.messages.geral.splice(db.messages.geral.findIndex(m => m.id === ids.apagada), 1);
p.save(db);
p.close();

p = database.createPersistence(ctx);
{
  const reopened = p.load().db;
  checks.reabrirNaoRegrava = p.save(reopened) === 0;
  const list = reopened.messages.geral;
  const byId = new Map(list.map(m => [m.id, m]));
  Object.assign(checks, {
    edicao: byId.get(ids.editada)?.content === 'EDITADA',
    reacao: byId.get(ids.reacao)?.reactions?.['🔥']?.[0] === '1',
    fixacao: byId.get(ids.fixada)?.pinned === true,
    topico: byId.get(ids.topico)?.thread?.[0]?.content === 'resposta',
    exclusao: !byId.has(ids.apagada)
  });
}
db.messages.temp = [{ id: 'x1', authorId: '1', content: 'temporária', createdAt: 1 }];
p.save(db);
db.messages.geral = db.messages.geral.slice(-5000);
delete db.messages.temp;
p.save(db);
p.close();

p = database.createPersistence(ctx);
{
  const loaded = p.load().db;
  const list = loaded.messages.geral;
  Object.assign(checks, {
    poda: list.length === 5000 && list.some(m => m.id === ids.editada),
    canalRemovido: !loaded.messages.temp,
    podaTiraAsAntigas: !list.some(m => m.id === 'm000001'),
    ordem: list.every((m, i) => i === 0 || m.id >= list[i - 1].id || m.id.startsWith('nova')),
    pixOrdersPersistem: loaded.meta?.pixOrders?.some(o => o.id === 'pix-teste' && o.status === 'under_review' && o.paidAt === 2)
  });
}
// apaga e acrescenta no mesmo intervalo, com o tamanho igual: as duas mudanças chegam ao disco
{
  const live = p.load().db;
  p.save(live);
  const g = live.messages.geral;
  const removed = g.splice(100, 1)[0].id;
  g.push({ id: 'troca', channelId: 'geral', authorId: '1', content: 'entrou', createdAt: 5 });
  p.save(live);
  const seen = p.load().db.messages.geral;
  checks.trocaMesmoTamanho = seen.length === g.length && !seen.some(m => m.id === removed) && seen.some(m => m.id === 'troca');

  // gravação que falha no meio: o que foi apagado da memória não pode voltar depois
  const other = require('node:sqlite').DatabaseSync;
  const lock = new other(p.path);
  lock.exec("CREATE TRIGGER falha BEFORE INSERT ON sessoes BEGIN SELECT RAISE(ABORT, 'disco cheio (teste)'); END");
  const gone = g.pop().id;
  g[0].content = 'mudou durante a falha';
  p.markMessage('geral', g[0].id);
  live.sessions.s1 = { uid: '1', expiresAt: 1 };
  live.shopItems = [];
  let failed = false;
  try { p.save(live); } catch { failed = true; }
  lock.exec('DROP TRIGGER falha');
  lock.close();
  p.save(live);
  const after = p.load().db;
  checks.falhaNaoRessuscita = failed && !after.messages.geral.some(m => m.id === gone)
    && after.messages.geral[0].content === 'mudou durante a falha' && !!after.sessions.s1;
}
{
  const name = p.backup('teste');
  checks.nomeDoBackup = /^nitegr-.*-teste\.db$/.test(name) && p.listBackups()[0] === name;
}
p.close();

const falhas = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
if (falhas.length) { console.error('  FALHOU:', falhas.join(', ')); process.exit(1); }
console.log('  persistência: OK (' + Object.keys(checks).length + ' verificações)');
