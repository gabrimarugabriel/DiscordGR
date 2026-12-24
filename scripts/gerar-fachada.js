// Desenha a fachada da tela de entrada e os desenhos das telas vazias.
// Tudo é feito de quadros de 100x100, como azulejos: node scripts/gerar-fachada.js
const fs = require('fs');
const path = require('path');
const C = { v: '#1b5247', e: '#0c2925', m: '#f5b82e', t: '#ec5b38', r: '#f7b9b0', c: '#f6efd9', a: '#6aa9de' };
const INK = '#12312c';

const chao = (cor) => `<path fill="${C[cor]}" d="M0 0h100v100H0z"/>`;
const forma = {
  quarto: 'M0 0H100A100 100 0 0 1 0 100Z',
  folha: 'M0 100A100 100 0 0 1 100 0A100 100 0 0 1 0 100Z',
  meias: 'M0 50A50 50 0 0 1 100 50ZM0 100A50 50 0 0 1 100 100Z',
  arco: 'M0 100V50A50 50 0 0 1 100 50V100H72V50A22 22 0 0 0 28 50V100Z'
};
const azulejo = (nome, fundo, cor, giro = 0) => `${chao(fundo)}<path fill="${C[cor]}" d="${forma[nome]}"${giro ? ` transform="rotate(${giro} 50 50)"` : ''}/>`;

const cabelo = {
  cacheado: [`<path d="M50 8a13 13 0 0 1 14 5 12 12 0 0 1 12 12 12 12 0 0 1 3 17 12 12 0 0 1-8 15H29a12 12 0 0 1-8-15 12 12 0 0 1 3-17 12 12 0 0 1 12-12 13 13 0 0 1 14-5Z"/>`, ''],
  longo: ['<path d="M25 46a25 27 0 0 1 50 0V82H25Z"/>', '<path d="M32 40Q46 38 54 25Q58 36 68 40V32Q62 19 50 20Q36 19 32 33Z"/>'],
  curto: ['', '<path d="M31 41Q27 17 50 17T69 41Q66 30 56 30Q42 32 31 41Z"/>'],
  bone: ['<path d="M31 34h38v14H31z"/>', '']
};
function pessoa(fundo, pele, cab, corCab, roupa, extra = '') {
  const [tras, frente] = cabelo[cab];
  return `${chao(fundo)}<g fill="${corCab}">${tras}</g><path fill="${C[roupa]}" d="M8 100C8 76 27 71 50 71S92 76 92 100Z"/>`
    + `<path fill="${pele}" d="M42 56h16v16a8 8 0 0 1-16 0Z"/><ellipse fill="${pele}" cx="50" cy="43" rx="18.500" ry="21"/><g fill="${corCab}">${frente}</g>`
    + `<g fill="${INK}"><circle cx="43" cy="43" r="2.200"/><circle cx="57" cy="43" r="2.200"/></g><path d="M43 52q7 6.500 14 0" fill="none" stroke="${INK}" stroke-width="2.200" stroke-linecap="round"/>${extra}`;
}
const bone = `<path fill="${C.t}" d="M31 34A19 18 0 0 1 69 34H86a3 3 0 0 1 0 5H31Z"/>`;
const oculos = `<g fill="none" stroke="${INK}" stroke-width="2.400"><circle cx="42" cy="43" r="6.500"/><circle cx="58" cy="43" r="6.500"/></g>`;
const fone = `<path d="M30 44V40A20 21 0 0 1 70 40v4" fill="none" stroke="${C.c}" stroke-width="5"/><g fill="${C.t}"><rect x="25" y="38" width="9" height="17" rx="4"/><rect x="66" y="38" width="9" height="17" rx="4"/></g>`;

const gato = (corpo = INK) => `<g fill="${corpo}"><path d="M30 100C26 78 31 62 37 56L33 27L46 37Q52 35 58 37L71 27L67 56C76 64 78 80 76 100Z"/><path d="M74 96C92 98 95 82 88 72" fill="none" stroke="${corpo}" stroke-width="7" stroke-linecap="round"/></g><g fill="${C.m}"><ellipse cx="45" cy="48" rx="3.400" ry="4.200"/><ellipse cx="59" cy="48" rx="3.400" ry="4.200"/></g><path fill="${C.r}" d="M49 55h6l-3 4Z"/>`;
const planta = `<g fill="${C.v}"><path d="M50 72C30 66 20 50 22 30C42 34 52 50 50 72Z"/><path d="M50 72C52 48 60 26 80 20C86 42 74 62 50 72Z"/><path d="M50 72C42 48 44 24 52 10C62 26 60 52 50 72Z"/></g><path fill="${C.t}" d="M31 68H69L64 100H36Z"/>`;
const cafe = `<path fill="${C.c}" d="M22 50H70V74A20 20 0 0 1 50 94H42A20 20 0 0 1 22 74Z"/><path d="M70 57h5a9 9 0 0 1 0 19h-6" fill="none" stroke="${C.c}" stroke-width="6"/><g fill="none" stroke="${C.c}" stroke-width="4" stroke-linecap="round"><path d="M38 40c-6-8 6-12 0-22"/><path d="M54 40c-6-8 6-12 0-22"/></g>`;

const q = azulejo;
const PELE = ['#8d5636', '#d49a6c', '#5f3a26', '#ecbd95', '#b5764c'];
const parede = [
  [q('quarto', 'v', 'm', 180), pessoa('a', PELE[0], 'cacheado', '#2a1a14', 'm'), q('meias', 'r', 't'), q('quarto', 'e', 'v', 90), q('quarto', 'e', 'v'), pessoa('m', PELE[3], 'bone', '#6b3d22', 'v', bone)],
  [q('quarto', 'v', 'm', 90), q('folha', 'e', 'r'), chao('m') + gato(), q('arco', 'v', 'a'), pessoa('t', PELE[2], 'longo', '#1c1210', 'c'), q('quarto', 'c', 'v', 270)],
  [null, null, null, null, q('quarto', 'm', 't', 180), pessoa('r', PELE[1], 'curto', '#43261a', 'a', fone)],
  [null, null, null, null, chao('c') + planta, q('quarto', 'm', 't', 0)],
  [q('meias', 'a', 'e', 180), pessoa('r', PELE[4], 'curto', '#d9d5c8', 't', oculos), q('quarto', 'v', 'c', 90), q('quarto', 'v', 'c', 180), chao('t') + cafe, q('folha', 'a', 'e', 90)],
  [q('quarto', 't', 'r', 270), q('arco', 'm', 'e'), pessoa('m', PELE[3], 'longo', '#b0512a', 'v'), q('meias', 'e', 'm'), q('quarto', 'r', 'v', 180), pessoa('a', PELE[2], 'cacheado', '#1c1210', 'r')]
];
let s = '<svg viewBox="0 0 600 600" preserveAspectRatio="xMinYMid slice">';
parede.forEach((linha, y) => linha.forEach((t, x) => { if (t) s += `<svg x="${x * 100}" y="${y * 100}" width="100.700" height="100.700" viewBox="0 0 100 100">${t}</svg>`; }));
s += `<path fill="${C.c}" d="M0 199.500h401V401H0z"/><g fill="${INK}"><text class="art-big" x="32" y="288" textLength="342" lengthAdjust="spacingAndGlyphs">Chega mais.</text><text class="art-small" x="34" y="326">Aqui você entra com um número só seu.</text><text class="art-small" x="34" y="348">Sem e-mail, sem @ repetido.</text></g></svg>`;

const limpa = (t) => t.replace(/(\.\d*?)0+(?=["\s])/g, '$1').replace(/\.(?=["\s])/g, '');
function troca(arquivo, ini, fim, novo) {
  const f = path.join(__dirname, '..', arquivo), txt = fs.readFileSync(f, 'utf8'), a = txt.indexOf(ini), b = txt.indexOf(fim, a);
  if (a < 0 || b < 0) throw new Error('marcas não encontradas em ' + arquivo);
  fs.writeFileSync(f, txt.slice(0, a + ini.length) + '\n' + novo + '\n' + txt.slice(b));
}
const quadro = (t) => limpa(`<svg class="desenho" viewBox="0 0 100 100" width="132" height="132" aria-hidden="true">${t}</svg>`);
troca('public/index.html', '<!-- fachada -->', '<!-- /fachada -->', limpa(s));
troca('public/js/icons.js', '/* desenhos */', '/* /desenhos */', `const DESENHOS = ${JSON.stringify({ gato: quadro(chao('m') + gato()), cafe: quadro(chao('t') + cafe), planta: quadro(chao('r') + planta) })};`);
console.log('Fachada desenhada.');
