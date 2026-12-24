// Verifica o catálogo de planos e o bônus de GR sem precisar subir o servidor.
const c = require('../server/catalog');
const pix = require('../server/pix');

let n = 0;
function check(name, cond) {
  n++;
  if (!cond) throw new Error('falhou: ' + name);
}

const ids = Object.keys(c.GR_TIERS);
check('quatro planos', ids.length === 4 && ['none', 'lite', 'plus', 'ultra'].every(id => c.GR_TIERS[id]));
check('ordem de upgrade', c.GR_TIER_ORDER.join(',') === 'none,lite,plus,ultra');

const [free, lite, plus, ultra] = ['none', 'lite', 'plus', 'ultra'].map(id => c.GR_TIERS[id]);
check('precos em reais', free.priceBRL === 0 && lite.priceBRL === 4.9 && plus.priceBRL === 10.9 && ultra.priceBRL === 24.9);
check('limites de arquivo', free.uploadMB === 500 && lite.uploadMB === 700 && plus.uploadMB === 2048 && ultra.uploadMB === 7168);
check('multiplicadores', free.multiplier === 1 && lite.multiplier === 5 && plus.multiplier === 8 && ultra.multiplier === 15);
check('transmissoes', free.stream.maxFps === 30 && plus.stream.maxHeight === 2160 && plus.stream.maxFps === 60 && ultra.stream.maxFps === 120 && ultra.stream.maxBitrate === 75000000);
check('beneficios visuais', ultra.exclusiveFrames === true && ultra.ultraBitrate === true && ultra.bonus === 20000);

// O bônus entra uma vez por ativação e nunca mexe em contas antigas sem gr.
const u = { points: 100, gr: { tier: 'ultra', expiresAt: 0, lifetime: false } };
check('bonus concedido', c.grantTierBonus(u, ultra) === 20000 && u.points === 20100);
check('bonus nao duplica', c.grantTierBonus(u, ultra) === 0 && u.points === 20100);
u.gr = { tier: 'lite', expiresAt: 0, lifetime: false };
check('bonus por plano', c.grantTierBonus(u, lite) === 1000 && u.points === 21100);
check('conta antiga intacta', c.grantTierBonus({ points: 50 }, ultra) === 0);

// Pix: lê o BR Code de verdade (TLV), sem usar as funções que o montaram.
function readTlv(text) {
  const out = [];
  for (let i = 0; i < text.length;) {
    const id = text.slice(i, i + 2), len = Number(text.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(text.slice(i + 2, i + 4)) || i + 4 + len > text.length) throw new Error('TLV quebrado em ' + i);
    out.push([id, text.slice(i + 4, i + 4 + len)]);
    i += 4 + len;
  }
  return out;
}
// CRC escrito à parte, bit a bit, para não conferir a função com ela mesma
function crcRef(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text)) for (let b = 7; b >= 0; b--) {
    const top = ((crc >> 15) & 1) ^ ((byte >> b) & 1);
    crc = ((crc << 1) & 0xffff) ^ (top ? 0x1021 : 0);
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
check('crc vetor conhecido', pix.crc16('123456789') === '29B1' && crcRef('123456789') === '29B1');
check('chave da loja', pix.PIX_KEY === 'bmarinalva234@gmail.com');
for (const [tier, amount, prefix] of [['lite', '4.90', 'NITELITE'], ['plus', '10.90', 'NITEPRO'], ['ultra', '24.90', 'NITEULTRA']]) {
  const txid = pix.makeTxid(tier);
  const code = pix.buildPayload({ amount: c.GR_TIERS[tier].priceBRL, txid, name: 'José da Conceição & Filhos Limitada', city: 'São José dos Campos' });
  const fields = readTlv(code), f = Object.fromEntries(fields);
  check(`${tier}: ordem dos campos`, fields.map(x => x[0]).join() === '00,26,52,53,54,58,59,60,62,63');
  check(`${tier}: formato e moeda`, f['00'] === '01' && f['52'] === '0000' && f['53'] === '986' && f['58'] === 'BR');
  check(`${tier}: QR estático (sem campo 01)`, f['01'] === undefined);
  const account = readTlv(f['26']);
  check(`${tier}: conta 26 = GUI + chave`, account.length === 2 && account[0].join() === '00,br.gov.bcb.pix' && account[1].join() === '01,' + pix.PIX_KEY);
  check(`${tier}: valor`, f['54'] === amount);
  check(`${tier}: nome sem acento, até 25`, f['59'] === 'Jose da Conceicao Filhos' && f['59'].length <= 25);
  check(`${tier}: cidade sem acento, até 15`, f['60'] === 'Sao Jose dos Ca' && f['60'].length <= 15);
  const ref = readTlv(f['62']);
  check(`${tier}: txid`, ref.length === 1 && ref[0][0] === '05' && ref[0][1] === txid && /^[A-Za-z0-9]{1,25}$/.test(txid) && txid.startsWith(prefix));
  check(`${tier}: crc`, f['63'] === crcRef(code.slice(0, -4)));
  const q = pix.makeQr(code);
  check(`${tier}: matriz do QR`, (q.size - 17) % 4 === 0 && q.modules.length === q.size && q.modules.every(row => row.length === q.size));
  check(`${tier}: o QR lido de volta é o mesmo código`, readQr(q.modules) === code);
}
check('txid sempre novo', new Set(Array.from({ length: 500 }, () => pix.makeTxid('lite'))).size === 500);
const refuses = (o) => { try { pix.buildPayload(o); return false; } catch { return true; } };
check('recusa txid e valor inválidos', refuses({ amount: 4.9, txid: 'pix_1' }) && refuses({ amount: 0, txid: 'A' }) && refuses({ amount: NaN, txid: 'A' }));
check('pix svg gerado', pix.qrSvg('teste').startsWith('<svg') && pix.qrSvg('teste').includes('</svg>'));
check('pix validade 60min', pix.ORDER_TTL_MS === 60 * 60 * 1000);

// Leitor de QR mínimo (nível M): máscara, zig-zag, desentrelaçamento e modo byte.
function readQr(m) {
  const size = m.length, ver = (size - 17) / 4;
  const blocks = { 5: [2, 24], 6: [4, 16], 7: [4, 18], 8: [4, 22], 9: [5, 22], 10: [5, 26] }[ver];
  let format = 0;
  for (const [x, y] of [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]]) format = (format << 1) | (m[y][x] ? 1 : 0);
  format ^= 0x5412;
  if (format >> 13 !== 0) throw new Error('nível de correção inesperado');
  const mask = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0][(format >> 10) & 7];
  const step = { 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] }[ver];
  const reserved = (x, y) => (x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8) || x === 6 || y === 6
    || (ver >= 7 && ((x >= size - 11 && y < 6) || (y >= size - 11 && x < 6)))
    || step.some(a => step.some(b => Math.abs(x - a) < 3 && Math.abs(y - b) < 3 && !(a === 6 && b === 6) && !(a === 6 && b === step.at(-1)) && !(a === step.at(-1) && b === 6)));
  const bits = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) for (const x of [right, right - 1]) {
      const y = up ? size - 1 - i : i;
      if (!reserved(x, y)) bits.push(m[y][x] !== mask(x, y) ? 1 : 0);
    }
    up = !up;
  }
  const words = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const [n, ecc] = blocks, total = words.length - n * ecc, short = Math.floor(total / n), longFrom = n - (total % n);
  const data = Array.from({ length: n }, () => []);
  let k = 0;
  for (let i = 0; i <= short; i++) for (let b = 0; b < n; b++) if (i < short || b >= longFrom) data[b].push(words[k++]);
  const stream = data.flat().map(b => b.toString(2).padStart(8, '0')).join('');
  if (stream.slice(0, 4) !== '0100') throw new Error('modo inesperado');
  const lenBits = ver < 10 ? 8 : 16, len = parseInt(stream.slice(4, 4 + lenBits), 2);
  return Buffer.from(Array.from({ length: len }, (_, i) => parseInt(stream.slice(4 + lenBits + i * 8, 12 + lenBits + i * 8), 2))).toString();
}

// Os destaques são determinísticos e válidos, inclusive antes de 1970.
const early = c.featuredItems(new Date('1960-01-01T00:00:00Z'));
const sameDay = c.featuredItems(new Date('1960-01-01T23:59:59Z'));
check('destaques estáveis no dia', JSON.stringify(early) === JSON.stringify(sameDay));
check('destaques únicos e elegíveis', early.items.length === 4 && new Set(early.items).size === 4 && early.items.every(id => c.SHOP_ITEMS.some(item => item.id === id && !item.grOnly)) && early.discount === 0.2);
const duplicateRun = require('child_process').spawnSync(process.execPath, ['-e', "const c = require('./server/catalog'); c.SHOP_ITEMS.splice(0, c.SHOP_ITEMS.length, {id:'a'}, {id:'a'}, {id:'b'}, {id:'b'}); if (c.featuredItems().items.length !== 2) process.exit(1);"], { cwd: require('path').join(__dirname, '..'), timeout: 3000 });
check('destaques não travam com IDs duplicados', duplicateRun.status === 0 && !duplicateRun.error);
console.log(`  planos: OK (${n} verificações)`);
