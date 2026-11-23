// Verifica o catálogo de planos e o bônus de GR sem precisar subir o servidor.
const c = require('../server/catalog');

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

console.log(`  planos: OK (${n} verificações)`);
