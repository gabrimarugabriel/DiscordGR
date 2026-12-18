// Auditoria do fluxo Pix ponta a ponta (usa o servidor já rodando em :3000)
const { io } = require('socket.io-client');

const URL = process.env.DGR_URL || 'http://127.0.0.1:3000';

function connect() {
  return new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false, auth: { device: 'audit-' + require('crypto').randomBytes(12).toString('hex'), shell: '3.2.0' } });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
    setTimeout(() => reject(new Error('timeout connect')), 8000);
  });
}
const emitAck = (s, ev, data, t = 10000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error('timeout ack ' + ev)), t);
  s.emit(ev, data, (r) => { clearTimeout(to); res(r); });
});

(async () => {
  const s = await connect();
  const stamp = Date.now().toString(36).slice(-6);
  const name = 'audit' + stamp;

  const reg = await emitAck(s, 'auth:register', { displayName: name, password: 'Senha12345', passwordMode: 'fixed' });
  if (!reg || !reg.ok) throw new Error('registro falhou: ' + JSON.stringify(reg));
  console.log('registro ok, conta #' + reg.id);

  const resume = await emitAck(s, 'auth:resume', { token: reg.token });
  if (!resume || !resume.ok) throw new Error('resume falhou: ' + JSON.stringify(resume));
  const tiers = resume.shop?.grTiers || {};
  console.log('resume ok. planos:', Object.entries(tiers).map(([id, t]) => `${id}=R$${Number(t.priceBRL || 0).toFixed(2)}`).join(' '));

  const tier = Object.values(tiers).find(t => Number(t.priceBRL) > 0);
  if (!tier) throw new Error('nenhum plano pago no catálogo');
  const order = await emitAck(s, 'pix:create', { tier: tier.id });
  if (!order || !order.ok) throw new Error('pix:create falhou: ' + JSON.stringify(order));
  console.log('pedido pix criado:', order.orderId, 'valor R$' + order.amount.toFixed(2), 'plano:', order.tierName);
  console.log('payload início:', order.payload.slice(0, 26), '| fim:', order.payload.slice(-4));
  console.log('QR svg presente:', !!order.svg && order.svg.startsWith('<svg'));
  console.log('chave pix:', order.key);

  const pixMod = require('../server/pix');
  console.log('CRC confere:', pixMod.crc16(order.payload.slice(0, -4)) === order.payload.slice(-4));
  console.log('valor no payload:', order.payload.includes('5405' + order.amount.toFixed(2)) || order.payload.includes(order.amount.toFixed(2)));

  const mine = await emitAck(s, 'pix:list-mine', {});
  console.log('pix:list-mine ok:', mine.ok, 'pedidos:', mine.orders?.length);

  const conf = await emitAck(s, 'pix:confirm', { orderId: order.orderId });
  console.log('pix:confirm ok:', conf.ok, conf.error || '');

  const canc = await emitAck(s, 'pix:cancel', { orderId: order.orderId });
  console.log('pix:cancel após confirmar (deve recusar):', canc.ok === false ? 'recusado ok' : 'FALHA DE REGRA');

  s.close();
  console.log('AUDITORIA PIX OK');
  process.exit(0);
})().catch((e) => { console.error('AUDITORIA PIX FALHOU:', e.message); process.exit(1); });
