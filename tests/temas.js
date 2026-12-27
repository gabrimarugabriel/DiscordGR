// Galeria de temas: só cores e opções conhecidas entram, limites, quem apaga, uso contado uma vez por
// pessoa, volta do disco e as mesmas listas de opções no servidor, na tela e no boot.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nite-temas-'));
process.env.NITEGR_DADOS = process.env.DISCORDGR_DADOS = DIR;
process.env.NITEGR_ANEXOS = path.join(DIR, 'anexos');
const criarTemas = require('../server/temas');
const { buildTables } = require('../server/database');
const conta = require('../server/conta');
const checks = {};

try {
  let hora = 1e6, n = 0;
  const db = { temas: [], users: Object.fromEntries(['1', '4', '5'].map(id => [id, { id, displayName: 'Conta ' + id }])) };
  const esperas = {}, ev = {};
  criarTemas({
    db: () => db, now: () => ++hora, str: (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').slice(0, max), nome: (v, max) => String(v ?? '').trim().slice(0, max),
    id: () => 'tem-' + (++n), espera: (k, ms) => { if (hora - (esperas[k] ?? -Infinity) < ms) return false; esperas[k] = hora; return true; }, salvar() {}, registrar() {},
    adm: (u) => u === '1', impedido: () => null
  }).registrar((nome, fn) => { ev[nome] = (uid, data = {}) => fn(data, db.users[uid]); });
  const cores = { fundo: '#101426', destaque: '#7CC4FF', segunda: '#ff9ed2', aviso: '#ff5a5a' };

  const t = ev['temas:publicar']('4', { ...cores, nome: 'Noite azul', layout: 'doca', vidro: 'x;}body{display:none', css: 'body{}', claro: 1 });
  checks.publica = t.ok && t.tema.destaque === '#7cc4ff' && t.tema.layout === 'doca' && t.tema.claro === true;
  checks.descartaOQueNaoConhece = t.tema.vidro === 'liquido' && !('css' in t.tema) && !('css' in db.temas[0]);
  checks.espera = !ev['temas:publicar']('4', { ...cores, nome: 'De novo' }).ok;
  hora += 20001;
  checks.corInvalida = !ev['temas:publicar']('4', { ...cores, fundo: 'url(//x)', nome: 'Ruim' }).ok && !ev['temas:publicar']('4', { ...cores, fundo: ['#000000'], nome: 'Ruim' }).ok;
  checks.semNome = !ev['temas:publicar']('4', { ...cores, nome: ' ' }).ok;
  for (let i = 0; i < 12; i++) { hora += 20001; ev['temas:publicar']('4', { ...cores, nome: 'Tema ' + i }); }
  checks.limite = db.temas.length === 10;
  ev['temas:usar']('5', { id: t.tema.id }); ev['temas:usar']('5', { id: t.tema.id }); ev['temas:usar']('4', { id: t.tema.id });
  const lista = ev['temas:lista']('5', { ordem: 'usados' });
  checks.usoUmaVez = lista.temas[0].id === t.tema.id && lista.temas[0].usos === 1;
  checks.semNumeroDeQuemUsou = !JSON.stringify(lista).includes('"uid"') && Array.isArray(lista.temas) && typeof lista.temas[0].usos === 'number';
  checks.meus = ev['temas:lista']('5', { ordem: 'meus' }).total === 0 && ev['temas:lista']('4', { ordem: 'meus' }).total === 10;
  checks.pularTorto = ev['temas:lista']('5', { pular: 'abc' }).ok && ev['temas:lista']('5', { pular: 8 }).temas.length === 2;
  checks.soODonoApaga = !ev['temas:apagar']('5', { id: t.tema.id }).ok && ev['temas:apagar']('1', { id: t.tema.id }).ok && ev['temas:apagar']('4', { id: db.temas[0].id }).ok;
  checks.apagouDeVez = !ev['temas:usar']('5', { id: t.tema.id }).ok && db.temas.length === 8;
  checks.tabela = buildTables({ isAdmin: () => false, isBanned: () => false }).find(x => x.name === 'temas')?.row(db.temas[0]).usuario_id === '4';

  // as três listas de opções precisam dizer a mesma coisa
  const vm = require('vm'), caixa = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, console };
  const boot = fs.readFileSync(path.join(ROOT, 'public/js/boot-guard.js'), 'utf8');
  const opcoes = vm.runInNewContext('({' + boot.match(/var OPCOES = \{([\s\S]*?)\n  \};/)[1] + '})', caixa);
  const estilos = vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public/js/temas.js'), 'utf8').match(/const ESTILOS = (\[[\s\S]*?\n\]);/)[1], caixa);
  const servidor = criarTemas.limpar({ ...cores, layout: 'ilhas', corners: 'square', vidro: 'cheio', font: 'mono', bubbles: 'flat', wallpaper: 'dots' });
  checks.opcoesIguais = ['layout', 'corners', 'vidro', 'font', 'bubbles', 'wallpaper'].every(k => opcoes[k].every(v => criarTemas.limpar({ ...cores, [k]: v })[k] === v)) && servidor.font === 'mono';
  checks.estilosValidos = estilos.length === 12 && estilos.every(e => Object.keys(opcoes).every(k => !(k in e) || opcoes[k].includes(e[k])));
  const css = fs.readFileSync(path.join(ROOT, 'public/temas.css'), 'utf8') + fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');
  checks.todoTemaTemCor = opcoes.theme.filter(x => x !== 'nite').every(x => css.includes(`[data-theme="${x}"]`) && (x === 'meu' || css.includes(`.tp-${x}`)));
  checks.contaApagada = typeof conta.apagarDados === 'function';
  const falhou = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  if (falhou.length) { console.error('  temas: FALHOU —', falhou.join(', ')); process.exitCode = 1; }
  else console.log(`  temas: OK (${Object.keys(checks).length} verificações)`);
} catch (e) { console.error('  temas: FALHOU —', e); process.exitCode = 1; } finally { fs.rmSync(DIR, { recursive: true, force: true }); }
