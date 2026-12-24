// Auditoria do fluxo Pix ponta a ponta (usa o servidor já rodando; crie um de teste para isto).
//   NITEGR_URL=http://127.0.0.1:3000 node scripts/audit-pix.js
const crypto = require('crypto');
const { io } = require('socket.io-client');

const URL = process.env.NITEGR_URL || process.env.DGR_URL || 'http://127.0.0.1:3000';

function connect() {
  return new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false, auth: { device: 'audit-' + crypto.randomBytes(12).toString('hex') } });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
    setTimeout(() => reject(new Error('sem conexão com ' + URL)), 8000).unref();
  });
}
const emitAck = (s, ev, data, t = 10000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error('sem resposta: ' + ev)), t);
  s.emit(ev, data, (r) => { clearTimeout(to); res(r); });
});

// Leitor e CRC próprios: não usam server/pix.js, senão um erro lá passaria despercebido aqui.
function tlv(text) {
  const out = {};
  for (let i = 0; i < text.length;) {
    const id = text.slice(i, i + 2), size = Number(text.slice(i + 2, i + 4));
    if (!/^\d\d$/.test(id) || !Number.isInteger(size) || i + 4 + size > text.length) throw new Error('código malformado na posição ' + i);
    out[id] = text.slice(i + 4, i + 4 + size);
    i += 4 + size;
  }
  return out;
}
function crc(text) {
  let c = 0xffff;
  for (const b of Buffer.from(text)) for (let bit = 7; bit >= 0; bit--) {
    const flip = ((b >> bit) & 1) ^ (c >> 15);
    c = ((c << 1) & 0xffff) ^ (flip ? 0x1021 : 0);
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}

let failures = 0;
const check = (name, okay, detail = '') => { if (!okay) failures++; console.log(`${okay ? 'ok   ' : 'FALHA'} ${name}${detail ? ` (${detail})` : ''}`); };

(async () => {
  check('CRC de referência', crc('123456789') === '29B1');
  const s = await connect();
  const reg = await emitAck(s, 'auth:register', { displayName: 'auditoria', password: 'Au1' + crypto.randomBytes(9).toString('hex'), passwordMode: 'fixed' });
  if (!reg?.ok) throw new Error('cadastro: ' + reg?.error);
  const session = await emitAck(s, 'auth:resume', { token: reg.token });
  if (!session?.ok) throw new Error('sessão: ' + session?.error);
  console.log('conta de teste #' + reg.id);

  const tiers = Object.values(session.shop?.grTiers || {}).filter(t => Number(t.priceBRL) > 0);
  check('planos pagos no catálogo', tiers.length === 3);
  if (reg.isCreator) console.log('A conta #1 já tem GR vitalício e não gera Pix. Rode de novo para auditar com a conta #2.');
  else {
    let last = null;
    for (const t of tiers) {
      const o = await emitAck(s, 'pix:create', { tier: t.id });
      if (!o?.ok) { check(`${t.name}: pedido`, false, o?.error); continue; }
      last = o;
      const f = tlv(o.payload), conta = tlv(f['26'] || '');
      check(`${t.name}: recebedor`, conta['00'] === 'br.gov.bcb.pix' && conta['01'] === o.key, conta['01']);
      check(`${t.name}: código estático`, f['00'] === '01' && f['01'] === undefined);
      check(`${t.name}: moeda e país`, f['53'] === '986' && f['58'] === 'BR' && f['52'] === '0000');
      check(`${t.name}: valor`, f['54'] === Number(t.priceBRL).toFixed(2) && o.amount === t.priceBRL, 'R$ ' + f['54']);
      check(`${t.name}: nome e cidade`, /^[ -~]{1,25}$/.test(f['59'] || '') && /^[ -~]{1,15}$/.test(f['60'] || ''), `${f['59']} / ${f['60']}`);
      const txid = tlv(f['62'] || '')['05'];
      check(`${t.name}: código do pedido`, /^[A-Za-z0-9]{1,25}$/.test(txid || '') && txid === o.txid, txid);
      check(`${t.name}: CRC`, crc(o.payload.slice(0, -4)) === o.payload.slice(-4));
      check(`${t.name}: QR`, String(o.svg || '').startsWith('<svg'));
    }
    const mine = await emitAck(s, 'pix:list-mine', {});
    check('pedidos na lista da conta', mine.ok && mine.orders.length === tiers.length);
    if (last) {
      check('"já paguei" vai para conferência', (await emitAck(s, 'pix:confirm', { orderId: last.orderId })).ok);
      const after = (await emitAck(s, 'pix:list-mine', {})).orders.find(o => o.id === last.orderId);
      check('não aprova sozinho', after?.status === 'under_review');
      check('não cancela depois de avisar', !(await emitAck(s, 'pix:cancel', { orderId: last.orderId })).ok);
    }
  }
  s.close();
  console.log(failures ? `AUDITORIA PIX: ${failures} FALHA(S)` : 'AUDITORIA PIX OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('AUDITORIA PIX FALHOU:', e.message); process.exit(1); });
