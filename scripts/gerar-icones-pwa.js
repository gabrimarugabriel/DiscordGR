// Gera os ícones PNG do PWA (iPhone "Adicionar à Tela de Início" e Android/Chrome).
// Uso: node scripts/gerar-icones-pwa.js (na raiz do projeto; usa o sharp instalado).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const OUT = path.join(__dirname, '..', 'public');
const GRADIENT = `
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#38e8ff"/>
    <stop offset=".36" stop-color="#6d7cff"/>
    <stop offset=".68" stop-color="#c55cff"/>
    <stop offset="1" stop-color="#ff5cc8"/>
  </linearGradient>`;

function iconSvg(size, { glyph = 0.39, rounded = 0 } = {}) {
  const r = Math.round(size * rounded);
  const clip = rounded ? `<clipPath id="c"><rect width="${size}" height="${size}" rx="${r}"/></clipPath>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs>${GRADIENT}${clip}</defs>
    <g${rounded ? ' clip-path="url(#c)"' : ''}>
      <rect width="${size}" height="${size}" fill="url(#bg)"/>
      <circle cx="${size * 0.85}" cy="${size * 0.12}" r="${size * 0.34}" fill="#ffffff" opacity=".14"/>
      <circle cx="${size * 0.1}" cy="${size * 0.95}" r="${size * 0.3}" fill="#04121f" opacity=".16"/>
      <text x="${size / 2}" y="${Math.round(size * (0.5 + glyph * 0.36))}" text-anchor="middle"
        font-family="Arial, Helvetica, sans-serif" font-weight="800"
        font-size="${Math.round(size * glyph)}" letter-spacing="${-Math.round(size * glyph * 0.03)}"
        fill="#ffffff">GR</text>
    </g>
  </svg>`;
}

const targets = [
  ['apple-touch-icon.png', 180, { glyph: 0.39 }],        // iPhone/iPad (tela inicial)
  ['icon-192.png', 192, { glyph: 0.39, rounded: 0.225 }],
  ['icon-512.png', 512, { glyph: 0.39, rounded: 0.225 }],
  ['icon-maskable-512.png', 512, { glyph: 0.31 }]         // zona segura do Android adaptativo
];

(async () => {
  for (const [name, size, opts] of targets) {
    await sharp(Buffer.from(iconSvg(size, opts)), { density: 144 }).resize(size, size).png().toFile(path.join(OUT, name));
    console.log('ok', name, size + 'x' + size);
  }
})().catch((e) => { console.error(e); process.exit(1); });
