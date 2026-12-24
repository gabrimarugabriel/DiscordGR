// Gera a pasta pronta: dist/NiteGR (NiteGR.exe + servidor em 1 arquivo + interface).
// Uso: npm run build            -> tudo (precisa do Rust para o .exe)
//      npm run build -- --web   -> só servidor e interface
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const pkg = require('../package.json');
const OUT = path.join(ROOT, 'dist', 'NiteGR');
const SERVER = path.join(OUT, 'servidor');
const PUB = path.join(ROOT, 'public');
const webOnly = process.argv.includes('--web');
const kb = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';

function icon() {
  // .ico com PNGs dentro (aceito desde o Windows Vista)
  const sizes = [16, 24, 32, 48, 256];
  const imgs = sizes.map(s => [s, path.join(PUB, `icon-${s}.png`)]).filter(([, f]) => fs.existsSync(f));
  const extra = path.join(ROOT, 'desktop', 'icones');
  if (fs.existsSync(extra)) for (const s of sizes) {
    const f = path.join(extra, `${s}.png`);
    if (fs.existsSync(f) && !imgs.some(([n]) => n === s)) imgs.push([s, f]);
  }
  if (!imgs.length) return;
  const data = imgs.map(([, f]) => fs.readFileSync(f));
  const head = Buffer.alloc(6 + 16 * imgs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(imgs.length, 4);
  let offset = head.length;
  imgs.forEach(([s], i) => {
    const p = 6 + 16 * i;
    head[p] = head[p + 1] = s === 256 ? 0 : s;
    head.writeUInt16LE(1, p + 4); head.writeUInt16LE(32, p + 6);
    head.writeUInt32LE(data[i].length, p + 8); head.writeUInt32LE(offset, p + 12);
    offset += data[i].length;
  });
  fs.writeFileSync(path.join(ROOT, 'desktop', 'nitegr.ico'), Buffer.concat([head, ...data]));
}

function web() {
  fs.rmSync(SERVER, { recursive: true, force: true });
  const pub = path.join(SERVER, 'public');
  fs.mkdirSync(path.join(pub, 'js'), { recursive: true });

  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'server.js')], outfile: path.join(SERVER, 'nitegr.js'),
    bundle: true, platform: 'node', target: 'node22', format: 'cjs', minifySyntax: true, minifyWhitespace: true, legalComments: 'none',
    // opcionais: só existem se a pessoa instalar a moderação por imagem
    external: ['better-sqlite3', '@tensorflow/tfjs', 'nsfwjs', 'sharp', '@huggingface/transformers', 'bufferutil', 'utf-8-validate'],
    logLevel: 'warning'
  });

  // Junta os scripts na ordem do index.html. São scripts globais: não renomear identificadores.
  let html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  const tags = [...html.matchAll(/[ \t]*<script src="([^"?]+)[^"]*"><\/script>\r?\n?/g)];
  const sources = tags.map(([, src]) => {
    const file = src.includes('socket.io') ? path.join(ROOT, 'node_modules/socket.io-client/dist/socket.io.min.js') : path.join(PUB, src);
    return { boot: src.includes('boot-guard'), code: fs.readFileSync(file, 'utf8').replace(/^\/\/# sourceMappingURL.*$/gm, '') };
  });
  const min = (code) => esbuild.transformSync(code, { minifyWhitespace: true, minifySyntax: false, legalComments: 'none', target: 'chrome110' }).code;
  // o guarda de boot fica separado para continuar vivo se o resto falhar
  fs.writeFileSync(path.join(pub, 'js', 'boot-guard.js'), min(sources.filter(s => s.boot).map(s => s.code).join('\n;\n')));
  fs.writeFileSync(path.join(pub, 'js', 'app.js'), min(sources.filter(s => !s.boot).map(s => s.code).join('\n;\n')));
  for (const [tag] of tags) html = html.replace(tag, '');
  const v = Date.now().toString(36);
  html = html.replace(/(<link rel="stylesheet")/, `<script src="js/boot-guard.js?v=${v}"></script>\n  $1`) // antes do CSS: o tema já nasce certo
    .replace('</body>', `<script src="js/app.js?v=${v}"></script>\n</body>`)
    .replace(/style\.css\?v=[^"]*/, `style.css?v=${v}`).replace(/<!--[\s\S]*?-->\s*/g, '');
  fs.writeFileSync(path.join(pub, 'index.html'), html);
  fs.writeFileSync(path.join(pub, 'style.css'), esbuild.transformSync(fs.readFileSync(path.join(PUB, 'style.css'), 'utf8'), { loader: 'css', minify: true, target: 'chrome111' }).code);
  for (const name of fs.readdirSync(PUB)) {
    if (['js', 'index.html', 'style.css'].includes(name)) continue;
    fs.cpSync(path.join(PUB, name), path.join(pub, name), { recursive: true });
  }
}

function exe() {
  icon();
  const target = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'Temp', 'nitegr-target'); // fora do projeto: são milhares de arquivos
  const env = { CARGO_TARGET_DIR: target, ...process.env, NITEGR_URL: pkg.nitegr.serverUrl };
  // o compilador grava o caminho das pastas dentro do programa: troca pelo genérico, sem o nome de quem compilou
  const pasta = require('os').homedir();
  env.CARGO_ENCODED_RUSTFLAGS = [`--remap-path-prefix=${ROOT}=nitegr`, `--remap-path-prefix=${pasta}=~`].join('\x1f');
  const r = spawnSync('cargo', ['build', '--release'], { cwd: path.join(ROOT, 'desktop'), stdio: 'inherit', env });
  if (r.status !== 0) throw new Error('Não foi possível compilar o NiteGR.exe (o Rust está instalado?)');
  fs.copyFileSync(path.join(env.CARGO_TARGET_DIR, 'release', 'NiteGR.exe'), path.join(OUT, 'NiteGR.exe'));
}

fs.mkdirSync(OUT, { recursive: true });
web();
if (!webOnly) exe();
let n = 0, total = 0;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { n++; total += fs.statSync(f).size; } });
walk(OUT);
console.log(`servidor ${kb(path.join(SERVER, 'nitegr.js'))} | interface ${kb(path.join(SERVER, 'public/js/app.js'))} | total: ${n} arquivos, ${(total / 1048576).toFixed(1)} MB em dist/NiteGR`);
