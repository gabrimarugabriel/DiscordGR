// Proteções do servidor: endereço real de quem conecta, cotas por conta e por rede,
// e limites de memória por conexão (o plano grátis do Render tem só 512 MB).
const net = require('net');

const normIp = (ip) => String(ip || '').trim().replace(/^::ffff:(?=\d+\.)/i, '');

// Endereço de quem está do outro lado do proxy. O começo do X-Forwarded-For é escrito por
// quem faz o pedido, então serviria para escapar de banimento e do limite de tentativas.
// No Render a Cloudflare grava o endereço real em CF-Connecting-IP (e troca o que vier de fora).
function clientIp(headers, direto, { render = false, fly = false, proxy = false } = {}) {
  const valido = (v) => { const ip = normIp(v); return net.isIP(ip) ? ip : ''; };
  const lista = String(headers['x-forwarded-for'] || '').split(',');
  if (render) return valido(headers['cf-connecting-ip']) || valido(lista[0]) || normIp(direto);
  if (fly) return valido(headers['fly-client-ip']) || normIp(direto);
  if (proxy) return valido(lista.at(-1)) || normIp(direto);
  return normIp(direto);
}

// Em IPv6 cada casa recebe um bloco /64 inteiro: contar por endereço não limitaria ninguém.
function redeIp(ip) {
  ip = normIp(ip);
  if (net.isIP(ip) !== 6) return ip;
  const [ini, fim] = ip.split('%')[0].toLowerCase().split('::');
  const a = ini ? ini.split(':') : [];
  const b = fim ? fim.split(':') : [];
  const partes = fim === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return partes.slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(':') + '::/64';
}

// Contador por janela de tempo: devolve false quando passaria do máximo.
const janelas = new Map(); // chave -> {n, fim}
function cota(chave, max, ms, qtd = 1) {
  const t = Date.now();
  let j = janelas.get(chave);
  if (!j || j.fim <= t) { j = { n: 0, fim: t + ms }; janelas.set(chave, j); }
  if (j.n + qtd > max) return false;
  j.n += qtd;
  return true;
}
function limparCotas() { const t = Date.now(); for (const [k, j] of janelas) if (j.fim <= t) janelas.delete(k); }

// ---------- memória por conexão ----------
// Tamanho máximo de um pacote recebido nesta conexão. O teto geral (8 MB) existe para
// imagens de perfil e da loja; quem ainda nem entrou não precisa de mais que alguns KB.
function limitarPacote(conn, bytes, t = conn.transport) {
  conn.limitePacote = bytes;
  if (!t) return;
  if (t.opts) t.opts = { ...t.opts, maxHttpBufferSize: bytes };
  const r = t.socket?._receiver;
  if (r && '_maxPayload' in r) r._maxPayload = bytes;
}

// Bytes parados nesta conexão: pacote chegando pela metade + respostas que a pessoa não lê.
function pesoDaConexao(conn) {
  const ws = conn.transport?.socket;
  const r = ws?._receiver;
  let n = (ws?.bufferedAmount || 0) + Math.max(r?._bufferedBytes || 0, r?._totalPayloadLength || 0);
  for (const p of conn.writeBuffer || []) n += typeof p.data === 'string' ? p.data.length : p.data?.byteLength || 0;
  return n;
}

// Derruba quem acumula demais; o app reconecta sozinho e pega o estado atual.
function aliviar(conexoes, { porConexao = 10e6, total = 80e6 } = {}) {
  const lista = [...conexoes].map(conn => ({ conn, n: pesoDaConexao(conn) })).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
  let soma = lista.reduce((a, x) => a + x.n, 0), fechadas = 0;
  for (const { conn, n } of lista) {
    if (n <= porConexao && soma <= total) break;
    conn.close(true);
    // sem isto o close() espera a fila esvaziar, e quem não lê nunca esvazia
    const ws = conn.transport?.socket;
    if (ws?.terminate) ws.terminate();
    soma -= n;
    fechadas++;
  }
  return fechadas;
}

module.exports = { normIp, clientIp, redeIp, cota, limparCotas, limitarPacote, aliviar };
