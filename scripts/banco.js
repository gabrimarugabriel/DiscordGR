// Mostra as contas guardadas no banco de dados do Zênite GR.
// Uso: npm run banco            (lista todo mundo)
//      npm run banco -- 5       (mostra só o ID 5)
//      npm run banco -- --backup     (cria e verifica um backup agora)
//      npm run banco -- --verificar  (roda o quick_check no banco)
const fs = require('fs');
const path = require('path');
const database = require('../server/database');

const driver = database.loadDriver();
if (!driver) {
  console.log('Este Node.js não tem SQLite. Instale o Node 22 ou mais novo (ou rode "npm install").');
  process.exit(1);
}
if (!fs.existsSync(database.DB_PATH)) {
  console.log(`Ainda não existe banco em ${database.DB_PATH}. Ligue o servidor uma vez para criar.`);
  process.exit(0);
}

const cmd = process.argv[2];
if (cmd === '--backup' || cmd === '--verificar') {
  if (cmd === '--backup') {
    const persist = database.createPersistence({ isAdmin: () => false, isBanned: () => false });
    if (!persist) { console.log('SQLite indisponível neste Node. Rode "npm install" ou atualize o Node.'); process.exit(1); }
    try {
      const name = persist.backup('manual');
      console.log(`Backup criado e verificado: ${path.join(database.BACKUP_DIR, name)}`);
    } catch (e) {
      console.error('Falha no backup:', e.message);
      process.exitCode = 1;
    } finally { persist.close(); }
    process.exit();
  }
  const connCheck = driver.open(database.DB_PATH);
  const r = connCheck.prepare('PRAGMA quick_check').get();
  const verdict = String(Object.values(r)[0]).toLowerCase();
  console.log(`Banco: ${database.DB_PATH}\nIntegridade: ${verdict}`);
  connCheck.close();
  process.exit(verdict === 'ok' ? 0 : 1);
}
const conn = driver.open(database.DB_PATH);
const only = process.argv[2] ? String(process.argv[2]).replace(/\D/g, '') : null;
const rows = only
  ? conn.prepare('SELECT * FROM usuarios WHERE id = ?').all(Number(only))
  : conn.prepare('SELECT * FROM usuarios ORDER BY id').all();

console.log(`\nBanco: ${database.DB_PATH}\n`);
const cols = [
  ['id', 'ID', 5], ['nome', 'Nome', 18], ['admin', 'ADM', 4], ['gr', 'GR', 3], ['gr_plano', 'Plano', 6],
  ['cristais', 'Cristais', 10], ['banido', 'Ban', 4], ['silenciado', 'Mudo', 5], ['criado_em', 'Criada em', 17], ['ultimo_acesso', 'Último acesso', 17]
];
const cut = (v, n) => { const t = v === null || v === undefined ? '-' : String(v); return t.length > n ? t.slice(0, n - 1) + '…' : t.padEnd(n); };
console.log(cols.map(([, h, n]) => cut(h, n)).join(' '));
console.log(cols.map(([, , n]) => '-'.repeat(n)).join(' '));
for (const r of rows) console.log(cols.map(([k, , n]) => cut(r[k], n)).join(' '));
console.log(`\n${rows.length} conta(s). Colunas 1/0: 1 = sim, 0 = não.`);
console.log('Para editar (nome, cristais, admin, gr, gr_plano, gr_vitalicio, gr_expira_em), abra o arquivo no "DB Browser for SQLite".');
console.log('O servidor aplica a mudança sozinho em poucos segundos.\n');
conn.close();
