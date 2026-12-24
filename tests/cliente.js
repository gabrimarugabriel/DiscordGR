// Os scripts do app dividem o mesmo espaço de nomes: dois arquivos com a mesma função impedem o app de abrir.
const fs = require('fs'), path = require('path'), vm = require('vm');
const pub = path.join(__dirname, '..', 'public');
const arquivos = [...fs.readFileSync(path.join(pub, 'index.html'), 'utf8').matchAll(/<script src="(js\/[^"?]+)/g)].map(m => m[1]);
try {
  for (const a of arquivos) new vm.Script(fs.readFileSync(path.join(pub, a), 'utf8'), { filename: a });
  new vm.Script(arquivos.map(a => fs.readFileSync(path.join(pub, a), 'utf8')).join('\n;\n'), { filename: 'todos juntos' });
  console.log(`  cliente: OK (${arquivos.length} arquivos abrem juntos)`);
} catch (e) { console.error('  cliente: FALHOU —', e.message); process.exitCode = 1; }
