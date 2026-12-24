// Gera todos os ícones (web, Windows, Android, iPhone) a partir de public/icon.svg.
// Só é preciso rodar se o logo mudar: npm install --no-save sharp && node scripts/gerar-icones.js
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(ROOT, 'public', 'icon.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const FUNDO = '#f5b82e';
const mark = inner.replace(/<rect[^>]*\/>/, '');
const wrap = (body, w = 512, h = 512) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const scaled = (k) => `<g transform="translate(${256 * (1 - k)} ${256 * (1 - k)}) scale(${k})">${mark}</g>`;

const rounded = wrap(inner);
const full = wrap(`<rect width="512" height="512" fill="${FUNDO}"/>${mark}`);
const safe = wrap(`<rect width="512" height="512" fill="${FUNDO}"/>${scaled(0.76)}`);
const front = wrap(scaled(0.62));
const round = wrap(`<circle cx="256" cy="256" r="256" fill="${FUNDO}"/>${scaled(0.8)}`);

async function png(source, size, file, flat = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let img = sharp(Buffer.from(source), { density: Math.min(2400, Math.max(72, 72 * size / 256)) }).resize(size, size);
  if (flat) img = img.flatten({ background: FUNDO }); // a Apple não aceita transparência
  await img.png({ compressionLevel: 9, palette: size <= 512 }).toFile(file);
}
async function splash(file) {
  const { width: w, height: h } = await sharp(file).metadata();
  const s = Math.round(Math.min(w, h) * 0.3);
  const logo = await sharp(Buffer.from(rounded), { density: 72 * s / 256 }).resize(s, s).png().toBuffer();
  const buf = await sharp({ create: { width: w, height: h, channels: 3, background: FUNDO } }).composite([{ input: logo, gravity: 'centre' }]).png({ compressionLevel: 9, palette: true }).toBuffer();
  fs.writeFileSync(file, buf);
}

(async () => {
  const pub = (n) => path.join(ROOT, 'public', n);
  await png(full, 180, pub('apple-touch-icon.png'), true);
  await png(rounded, 192, pub('icon-192.png'));
  await png(rounded, 512, pub('icon-512.png'));
  await png(safe, 512, pub('icon-maskable-512.png'));
  for (const s of [16, 24, 32, 48, 256]) await png(rounded, s, path.join(ROOT, 'desktop', 'icones', `${s}.png`));

  const ios = path.join(ROOT, 'mobile/ios/App/App/Assets.xcassets');
  await png(full, 1024, path.join(ios, 'AppIcon.appiconset/AppIcon-512@2x.png'), true);
  for (const n of fs.readdirSync(path.join(ios, 'Splash.imageset')).filter(n => n.endsWith('.png'))) await splash(path.join(ios, 'Splash.imageset', n));

  const res = path.join(ROOT, 'mobile/android/app/src/main/res');
  for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
    const dir = path.join(res, `mipmap-${d}`);
    await png(rounded, 48 * k, path.join(dir, 'ic_launcher.png'));
    await png(round, 48 * k, path.join(dir, 'ic_launcher_round.png'));
    await png(front, 108 * k, path.join(dir, 'ic_launcher_foreground.png'));
  }
  for (const d of fs.readdirSync(res)) { const f = path.join(res, d, 'splash.png'); if (fs.existsSync(f)) await splash(f); }
  console.log('Ícones gerados.');
})().catch((e) => { console.error(e); process.exit(1); });
