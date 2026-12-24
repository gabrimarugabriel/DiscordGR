// Gera ícones e splash screens do Zênite GR para iOS e Android.
// Uso: node mobile/scripts/gerar-icones.js   (precisa do pacote sharp instalado)
const fs = require('fs');
const path = require('path');

let sharp;
try { sharp = require('sharp'); } catch {
  console.error('Instale o sharp antes de rodar: npm i -D sharp');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..');
const IOS_ASSETS = path.join(ROOT, 'ios', 'App', 'App', 'Assets.xcassets');
const ANDROID_RES = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');

const GRADIENT = `
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#38e8ff"/>
    <stop offset=".36" stop-color="#6d7cff"/>
    <stop offset=".68" stop-color="#c55cff"/>
    <stop offset="1" stop-color="#ff5cc8"/>
  </linearGradient>`;

const gradientDefs = (w, h) => `
  <defs>
    ${GRADIENT}
    <radialGradient id="pink" cx="86%" cy="6%" r="65%">
      <stop offset="0" stop-color="#ff5cc8" stop-opacity=".34"/>
      <stop offset="1" stop-color="#ff5cc8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cyan" cx="8%" cy="96%" r="65%">
      <stop offset="0" stop-color="#38e8ff" stop-opacity=".28"/>
      <stop offset="1" stop-color="#38e8ff" stop-opacity="0"/>
    </radialGradient>
  </defs>`;

/** Ícone quadrado "cheio" (iOS e legado Android). */
function iconSvg(size, { rounded = false } = {}) {
  const r = rounded ? Math.round(size * 0.225) : 0;
  const clip = rounded
    ? `<clipPath id="clip"><rect width="${size}" height="${size}" rx="${r}"/></clipPath>`
    : '';
  const fs_ = Math.round(size * 0.39);
  const y = Math.round(size * 0.635);
  const ls = -Math.round(size * 0.012);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>${GRADIENT}${clip}</defs>
  <g${rounded ? ' clip-path="url(#clip)"' : ''}>
    <rect width="${size}" height="${size}" fill="url(#bg)"/>
    <circle cx="${size * 0.85}" cy="${size * 0.12}" r="${size * 0.34}" fill="#ffffff" opacity=".14"/>
    <circle cx="${size * 0.1}" cy="${size * 0.95}" r="${size * 0.3}" fill="#04121f" opacity=".16"/>
    <text x="${size / 2}" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fs_}" letter-spacing="${ls}" fill="#ffffff">GR</text>
  </g>
</svg>`;
}

/** Ícone redondo (legado Android). */
function roundIconSvg(size) {
  const fs_ = Math.round(size * 0.39);
  const y = Math.round(size * 0.635);
  const ls = -Math.round(size * 0.012);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>${GRADIENT}</defs>
  <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="url(#bg)"/>
  <circle cx="${size * 0.82}" cy="${size * 0.16}" r="${size * 0.26}" fill="#ffffff" opacity=".14"/>
  <text x="${size / 2}" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fs_}" letter-spacing="${ls}" fill="#ffffff">GR</text>
</svg>`;
}

/** Camada da frente do ícone adaptativo (108dp, só o "GR" branco). */
function foregroundSvg(size) {
  const fs_ = Math.round(size * 0.36);
  const y = Math.round(size * 0.625);
  const ls = -Math.round(size * 0.014);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <text x="${size / 2}" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fs_}" letter-spacing="${ls}" fill="#ffffff">GR</text>
</svg>`;
}

/** Splash com o fundo Aurora, logo e nome. */
function splashSvg(w, h) {
  const m = Math.min(w, h);
  const icon = m * 0.27;
  const cx = w / 2;
  const cy = h * 0.43;
  const rx = icon * 0.245;
  const titleSize = m * 0.058;
  const titleY = cy + icon / 2 + m * 0.095;
  const subSize = m * 0.024;
  const subY = titleY + m * 0.055;
  const font = 'Arial, Helvetica, sans-serif';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  ${gradientDefs(w, h)}
  <rect width="${w}" height="${h}" fill="#05070f"/>
  <rect width="${w}" height="${h}" fill="url(#pink)"/>
  <rect width="${w}" height="${h}" fill="url(#cyan)"/>
  <rect x="${cx - icon / 2 - m * 0.035}" y="${cy - icon / 2 - m * 0.035}" width="${icon + m * 0.07}" height="${icon + m * 0.07}" rx="${rx + m * 0.035}" fill="#c55cff" opacity=".22"/>
  <rect x="${cx - icon / 2}" y="${cy - icon / 2}" width="${icon}" height="${icon}" rx="${rx}" fill="url(#bg)"/>
  <text x="${cx}" y="${cy + icon * 0.17}" text-anchor="middle" font-family="${font}" font-weight="800" font-size="${icon * 0.42}" letter-spacing="${-icon * 0.012}" fill="#ffffff">GR</text>
  <text x="${cx}" y="${titleY}" text-anchor="middle" font-family="${font}" font-weight="700" font-size="${titleSize}" letter-spacing="${titleSize * 0.01}" fill="#f2f5ff">Zênite GR</text>
  <text x="${cx}" y="${subY}" text-anchor="middle" font-family="${font}" font-weight="500" font-size="${subSize}" letter-spacing="${subSize * 0.08}" fill="#9aa6c8">CONVERSAS · CALLS · GR</text>
</svg>`;
}

async function writePng(svg, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = await sharp(Buffer.from(svg), { density: 144 }).png().toBuffer();
  fs.writeFileSync(file, buf);
  console.log('ok', path.relative(ROOT, file));
}

/** Redimensiona uma imagem preservando suas dimensões originais (para os splashes Android). */
async function splashTo(file, w, h) {
  const buf = await sharp(Buffer.from(splashSvg(w, h)), { density: 144 }).resize(w, h).png().toBuffer();
  fs.writeFileSync(file, buf);
  console.log('ok', path.relative(ROOT, file), `${w}x${h}`);
}

(async () => {
  // ---------- iOS ----------
  const iosIcon = path.join(IOS_ASSETS, 'AppIcon.appiconset', 'AppIcon-512@2x.png');
  await writePng(iconSvg(1024), iosIcon);
  const iosSplashDir = path.join(IOS_ASSETS, 'Splash.imageset');
  for (const name of fs.readdirSync(iosSplashDir).filter((f) => f.endsWith('.png'))) {
    await splashTo(path.join(iosSplashDir, name), 2732, 2732);
  }

  // ---------- Android: ícones ----------
  const densities = [
    ['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]
  ];
  for (const [d, scale] of densities) {
    const dir = path.join(ANDROID_RES, `mipmap-${d}`);
    fs.mkdirSync(dir, { recursive: true });
    await writePng(iconSvg(Math.round(48 * scale), { rounded: true }), path.join(dir, 'ic_launcher.png'));
    await writePng(roundIconSvg(Math.round(48 * scale)), path.join(dir, 'ic_launcher_round.png'));
    await writePng(foregroundSvg(Math.round(108 * scale)), path.join(dir, 'ic_launcher_foreground.png'));
  }

  // Fundo adaptativo em gradiente Aurora
  const bgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient
        android:angle="315"
        android:startColor="#38E8FF"
        android:centerColor="#6D7CFF"
        android:endColor="#FF5CC8"
        android:type="linear" />
</shape>
`;
  fs.writeFileSync(path.join(ANDROID_RES, 'drawable', 'ic_launcher_background.xml'), bgXml);
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const f = path.join(ANDROID_RES, 'mipmap-anydpi-v26', name);
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
    fs.writeFileSync(f, xml);
    console.log('ok', path.relative(ROOT, f));
  }

  // ---------- Android: splash ----------
  for (const dirName of fs.readdirSync(ANDROID_RES)) {
    if (!dirName.startsWith('drawable')) continue;
    const f = path.join(ANDROID_RES, dirName, 'splash.png');
    if (!fs.existsSync(f)) continue;
    const meta = await sharp(f).metadata();
    await splashTo(f, meta.width, meta.height);
  }
  console.log('Ícones e splashes gerados.');
})().catch((e) => { console.error(e); process.exit(1); });
