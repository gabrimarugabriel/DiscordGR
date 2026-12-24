// Pix EMV + gerador de QR Code em JavaScript puro (sem dependências).
// Gera o "pix copia e cola" e a matriz do QR para ser desenhada no navegador.
//
// O gerador de QR abaixo é derivado de qrcodegen.ts, de Project Nayuki
// (https://www.nayuki.io/page/qr-code-generator-library), licença MIT.
// Copyright (c) Project Nayuki. Permissão concedida conforme os termos da MIT.

const crypto = require('crypto');
const { env } = require('./ambiente');

const PIX_KEY = String(env('PIX_CHAVE') || '').trim().slice(0, 77) || 'bmarinalva234@gmail.com'; // quem monta o próprio servidor põe a sua em NITEGR_PIX_CHAVE
const GUI = 'br.gov.bcb.pix'; // identificador do arranjo Pix, exigido pelo Banco Central
const ORDER_TTL_MS = 60 * 60 * 1000; // 60 minutos

// Campos 59 e 60 do BR Code: sem acento, com limite de tamanho.
function sanitize(value, max) {
  return String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .-]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max).trim();
}
const MERCHANT_NAME = sanitize(env('PIX_NOME'), 25) || 'Joao Gabriel A Sartori';
const MERCHANT_CITY = sanitize(env('PIX_CIDADE'), 15) || 'Unai';

function tlv(id, value) {
  const v = String(value);
  const len = Buffer.byteLength(v, 'utf8');
  if (len > 99) throw new Error('Campo Pix muito longo: ' + id);
  return `${id}${String(len).padStart(2, '0')}${v}`;
}

// CRC-16/CCITT-FALSE, polinômio 0x1021, init 0xFFFF (exigido pelo BACEN).
function crc16(payload) {
  let crc = 0xffff;
  const buf = Buffer.from(payload, 'utf8');
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i] << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// Identificador do pedido no Pix (campo 62-05): aparece no extrato de quem recebe.
// O Banco Central só aceita letras e números, até 25 caracteres.
const TXID_PREFIX = { lite: 'NITELITE', plus: 'NITEPRO', ultra: 'NITEULTRA' };
function makeTxid(tier) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = Array.from(crypto.randomBytes(10), b => alphabet[b % alphabet.length]).join('');
  return (TXID_PREFIX[tier] || 'NITEGR') + code;
}
const validTxid = (v) => /^[A-Za-z0-9]{1,25}$/.test(String(v || ''));

// Monta o "copia e cola" de um QR estático com valor (sem o campo 01, que é do QR de uso único).
function buildPayload({ key = PIX_KEY, name = MERCHANT_NAME, city = MERCHANT_CITY, amount, txid } = {}) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Valor do Pix inválido');
  if (!validTxid(txid)) throw new Error('Identificador do Pix inválido');
  const payload = tlv('00', '01')
    + tlv('26', tlv('00', GUI) + tlv('01', key))
    + tlv('52', '0000') + tlv('53', '986') + tlv('54', value.toFixed(2)) + tlv('58', 'BR')
    + tlv('59', sanitize(name, 25) || MERCHANT_NAME) + tlv('60', sanitize(city, 15) || MERCHANT_CITY)
    + tlv('62', tlv('05', txid)) + '6304';
  return payload + crc16(payload);
}

// ---------------- QR Code (ISO/IEC 18004, byte mode, ECC M) ----------------
// Tabelas por versão. Índice 0 é padding; usamos o índice 1 (Medium).
const ECC_CODEWORDS_PER_BLOCK = [
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
];
const NUM_ERROR_CORRECTION_BLOCKS = [
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
];
const ECC_ORDINAL = 1; // Medium
const FORMAT_BITS = 0; // Medium => 0b00

const getBit = (x, i) => ((x >>> i) & 1) !== 0;
function appendBits(val, len, bb) {
  for (let i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
}
function numCharCountBits(ver) { return ver <= 9 ? 8 : 16; }
function numRawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}
function numDataCodewords(ver) {
  return Math.floor(numRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ECC_ORDINAL][ver] * NUM_ERROR_CORRECTION_BLOCKS[ECC_ORDINAL][ver];
}

function reedSolomonDivisor(degree) {
  const result = new Array(degree - 1).fill(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = multiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = multiply(root, 0x02);
  }
  return result;
}
function multiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}
function reedSolomonRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((d, i) => { result[i] ^= multiply(d, factor); });
  }
  return result;
}

function makeQr(text) {
  const bytes = Array.from(Buffer.from(String(text), 'utf8'));
  let ver = 1;
  for (; ver <= 40; ver++) {
    if (4 + numCharCountBits(ver) + bytes.length * 8 <= numDataCodewords(ver) * 8) break;
  }
  if (ver > 40) throw new Error('Texto longo demais para QR Code');
  const size = ver * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  // bits de dados: modo byte + contagem + payload
  const bb = [];
  appendBits(4, 4, bb);
  appendBits(bytes.length, numCharCountBits(ver), bb);
  bytes.forEach(b => appendBits(b, 8, bb));
  const capBits = numDataCodewords(ver) * 8;
  appendBits(0, Math.min(4, capBits - bb.length), bb);
  appendBits(0, (8 - bb.length % 8) % 8, bb);
  for (let pad = 0xec; bb.length < capBits; pad ^= 0xec ^ 0x11) appendBits(pad, 8, bb);
  const data = [];
  bb.forEach((b, i) => { data[i >>> 3] = (data[i >>> 3] || 0) | (b << (7 - (i & 7))); });

  const setFunction = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };
  const drawFinder = (x, y) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(x + dx, y + dy, dist !== 2 && dist !== 4);
    }
  };
  const drawAlignment = (x, y) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      setFunction(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  };
  const drawFormat = (mask) => {
    const d = (FORMAT_BITS << 3) | mask;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((d << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFunction(8, i, getBit(bits, i));
    setFunction(8, 7, getBit(bits, 6));
    setFunction(8, 8, getBit(bits, 7));
    setFunction(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFunction(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, getBit(bits, i));
    setFunction(8, size - 8, true);
  };
  const drawVersion = () => {
    if (ver < 7) return;
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const on = getBit(bits, i);
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      setFunction(a, b, on);
      setFunction(b, a, on);
    }
  };

  // padrões de função
  for (let i = 0; i < size; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);
  const alignPos = [];
  if (ver > 1) {
    const numAlign = Math.floor(ver / 7) + 2;
    const step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
    alignPos.push(6);
    for (let pos = size - 7; alignPos.length < numAlign; pos -= step) alignPos.splice(1, 0, pos);
    alignPos.forEach((x, i) => alignPos.forEach((y, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === alignPos.length - 1) || (i === alignPos.length - 1 && j === 0)) return;
      drawAlignment(x, y);
    }));
  }
  drawFormat(0);
  drawVersion();

  // ECC + interleave
  const rawCodewords = Math.floor(numRawDataModules(ver) / 8);
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ECC_ORDINAL][ver];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ECC_ORDINAL][ver];
  const numShortBlocks = numBlocks - rawCodewords % numBlocks;
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const divisor = reedSolomonDivisor(blockEccLen);
  const blocks = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const len = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const dat = data.slice(k, k + len);
    k += len;
    const ecc = reedSolomonRemainder(dat, divisor);
    if (i < numShortBlocks) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const allCodewords = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((block, j) => {
    if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) allCodewords.push(block[i]);
  });

  // desenha em zig-zag
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bit < allCodewords.length * 8) {
          modules[y][x] = getBit(allCodewords[bit >>> 3], 7 - (bit & 7));
          bit++;
        }
      }
    }
  }
  // máscara 0 e formato final
  const appliedMask = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
    if (!isFunction[y][x] && (x + y) % 2 === 0) modules[y][x] = !modules[y][x];
  drawFormat(appliedMask);

  return { size, modules };
}

function qrSvg(text, { scale = 6, margin = 4, dark = '#171320', light = '#ffffff' } = {}) {
  const { size, modules } = makeQr(text);
  const dim = (size + margin * 2) * scale;
  let rects = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (modules[y][x]) rects += `<rect x="${(x + margin) * scale}" y="${(y + margin) * scale}" width="${scale}" height="${scale}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" role="img" aria-label="QR Code do Pix"><rect width="${dim}" height="${dim}" fill="${light}"/><g fill="${dark}">${rects}</g></svg>`;
}

module.exports = { PIX_KEY, GUI, MERCHANT_NAME, MERCHANT_CITY, ORDER_TTL_MS, makeTxid, validTxid, buildPayload, crc16, makeQr, qrSvg, sanitize };
