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

// Pix: payload EMV, CRC e matriz do QR — sem depender de biblioteca externa.
const payload = pix.buildPayload({ amount: 4.9, orderId: 'ABC123' });
check('pix chave da loja', pix.PIX_KEY === 'bmarinalva234@gmail.com' && payload.includes('0023' + pix.PIX_KEY));
check('pix moeda e valor', payload.includes('520400005303986') && payload.includes('54044.90'));
check('pix crc16', payload.slice(-4) === pix.crc16(payload.slice(0, -4)) && /^[0-9A-F]{4}$/.test(payload.slice(-4)));
check('pix matriz qr', (() => {
  const q = pix.makeQr(payload);
  return q.size === 49 && q.modules.length === 49 && q.modules.every(row => row.length === 49 && row.every(v => typeof v === 'boolean'));
})());
check('pix svg gerado', pix.qrSvg(payload).startsWith('<svg') && pix.qrSvg(payload).includes('</svg>'));
check('pix validade 60min', pix.ORDER_TTL_MS === 60 * 60 * 1000);

// Os destaques são determinísticos e válidos, inclusive antes de 1970.
const early = c.featuredItems(new Date('1960-01-01T00:00:00Z'));
const sameDay = c.featuredItems(new Date('1960-01-01T23:59:59Z'));
check('destaques estáveis no dia', JSON.stringify(early) === JSON.stringify(sameDay));
check('destaques únicos e elegíveis', early.items.length === 4 && new Set(early.items).size === 4 && early.items.every(id => c.SHOP_ITEMS.some(item => item.id === id && !item.grOnly)) && early.discount === 0.2);
const duplicateRun = require('child_process').spawnSync(process.execPath, ['-e', "const c = require('./server/catalog'); c.SHOP_ITEMS.splice(0, c.SHOP_ITEMS.length, {id:'a'}, {id:'a'}, {id:'b'}, {id:'b'}); if (c.featuredItems().items.length !== 2) process.exit(1);"], { cwd: require('path').join(__dirname, '..'), timeout: 3000 });
check('destaques não travam com IDs duplicados', duplicateRun.status === 0 && !duplicateRun.error);
console.log(`  planos: OK (${n} verificações)`);
