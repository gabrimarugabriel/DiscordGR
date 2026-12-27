// Combinados: "sexta às 21h, quem vai?" como cartão na conversa, com lembrete e arquivo de calendário.
//
// O cartão mora dentro da própria mensagem (msg.combinado). O texto da mensagem diz a mesma coisa por
// extenso: é o que aparece em apps antigos, na busca, nas respostas e nos avisos.
// A lista em memória existe só para o relógio não percorrer todas as mensagens; é refeita ao ligar.
const crypto = require('crypto');

const MIN = 60000, ANO = 366 * 86400000, AVISO = 10 * MIN;
const MAX_POR_PESSOA = 10, RESPOSTAS = ['vou', 'talvez', 'nao'];
const CHAVE = /^[0-9a-f]{24}$/;

// Um título não pode chamar ninguém: "@everyone" no cartão furaria a permissão de mencionar todos.
const semChamar = (t) => t.replace(/@/g, '@\u200b');
const QUANDO = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

function porExtenso(c) {
  if (c.cancelado) return semChamar(`Combinado cancelado: ${c.titulo}`);
  const onde = c.onde || (c.sala ? 'sala de voz' : '');
  return semChamar(`Combinado: ${c.titulo}\n${QUANDO.format(c.inicio)} às ${HORA.format(c.inicio)} (horário de Brasília)${onde ? `\nOnde: ${onde}` : ''}`);
}

// ---------- arquivo de calendário (RFC 5545) ----------
const icsTexto = (t) => String(t).replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([;,])/g, '\\$1');
const icsData = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
// linhas têm no máximo 75 bytes; a continuação começa com espaço e uma letra acentuada nunca é partida
function icsLinha(linha) {
  let saida = '', bytes = 0;
  for (const letra of linha) {
    const n = Buffer.byteLength(letra);
    if (bytes + n > 74) { saida += '\r\n '; bytes = 1; }
    saida += letra;
    bytes += n;
  }
  return saida;
}
function ics(c, agora = Date.now()) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//NiteGR//Combinados//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${c.chave}@nitegr`, `DTSTAMP:${icsData(agora)}`, `DTSTART:${icsData(c.inicio)}`, `DTEND:${icsData(c.inicio + c.minutos * MIN)}`,
    `SUMMARY:${icsTexto(c.titulo)}`, ...(c.onde ? [`LOCATION:${icsTexto(c.onde)}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT10M', `DESCRIPTION:${icsTexto(c.titulo)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', ''
  ].map(icsLinha).join('\r\n');
}

// Cartão vindo de um backup: devolve só o que é conhecido e está no formato certo, ou null.
function conferir(c) {
  if (!c || typeof c !== 'object' || typeof c.titulo !== 'string' || !c.titulo || typeof c.chave !== 'string' || !CHAVE.test(c.chave)) return null;
  if (typeof c.inicio !== 'number' || typeof c.minutos !== 'number') return null; // hora em texto quebraria o calendário
  if (!(c.inicio > 0 && c.inicio < 8e12) || !(c.minutos >= 1 && c.minutos <= 1440)) return null;
  const respostas = {};
  for (const [uid, r] of Object.entries(c.respostas || {})) if (/^\d{1,9}$/.test(uid) && RESPOSTAS.includes(r)) respostas[uid] = r;
  return {
    titulo: c.titulo.slice(0, 80), inicio: c.inicio, minutos: c.minutos, onde: typeof c.onde === 'string' ? c.onde.slice(0, 80) : '',
    sala: typeof c.sala === 'string' ? c.sala : null, chave: c.chave, respostas, avisado: !!c.avisado, cancelado: !!c.cancelado
  };
}

// s: funções do server.js (resolveChannel, canRead, canViewChannel, hasPerm, interactError, findMessage, cleanName,
// systemMessage, emitToUser, isOnline, mudou(ctx, msg)) e s.db. s.agora só muda nos testes.
function criar(s) {
  const agora = s.agora || Date.now;
  const lista = new Map(); // chave -> { canal, msg }: só os que ainda não terminaram
  const fim = (c) => c.inicio + c.minutos * MIN;
  const falha = (error) => ({ ok: false, error });

  const registrar = (canal, msg) => { if (msg.combinado && !msg.combinado.cancelado && fim(msg.combinado) > agora()) lista.set(msg.combinado.chave, { canal, msg }); };
  function refazer() {
    lista.clear();
    for (const [canal, msgs] of Object.entries(s.db.messages)) for (const m of msgs) if (m.combinado) registrar(canal, m);
  }
  // mensagem, canal ou servidor apagado: o cartão sai da lista na próxima vez que alguém olhar para ele
  function vivo(chave) {
    const e = lista.get(chave);
    if (!e) return null;
    const ctx = s.resolveChannel(e.canal);
    if (ctx && !e.msg.combinado.cancelado && fim(e.msg.combinado) > agora() && s.findMessage(e.canal, e.msg.id) === e.msg) return { ctx, msg: e.msg, c: e.msg.combinado };
    lista.delete(chave);
    return null;
  }

  // o que a pessoa mandou vira o cartão, ou { error }
  function montar(ctx, me, d) {
    const titulo = s.cleanName(d.titulo, 80);
    if (titulo.length < 3) return falha('Escreva o que vocês vão fazer, com pelo menos 3 letras.');
    const inicio = typeof d.inicio === 'number' ? Math.floor(d.inicio) : NaN;
    if (!(inicio > agora())) return falha('Escolha um dia e uma hora que ainda não passaram.');
    if (inicio > agora() + ANO) return falha('Escolha uma data dentro de um ano.');
    const minutos = d.minutos === undefined || d.minutos === null ? 60 : d.minutos;
    if (!Number.isInteger(minutos) || minutos < 15 || minutos > 720) return falha('A duração vai de 15 minutos a 12 horas.');
    let onde = s.cleanName(d.onde, 80), sala = null;
    if (d.sala) {
      const ch = ctx.kind === 'server' && ctx.srv.channels.find(x => x.id === d.sala && x.type === 'voice');
      if (!ch || !s.canViewChannel(ctx.srv, ch, me.id)) return falha('Sala de voz não encontrada.');
      sala = ch.id;
      onde = ch.isPrivate ? '' : ch.name; // nem todo mundo da conversa pode saber que a sala privada existe
    }
    let meus = 0;
    for (const [chave, e] of [...lista]) if (e.msg.authorId === me.id && e.msg.combinado.inicio > agora() && vivo(chave)) meus++;
    if (meus >= MAX_POR_PESSOA) return falha('Você já tem 10 combinados marcados. Espere um passar ou cancele algum.');
    const combinado = { titulo, inicio, minutos, onde, sala, chave: crypto.randomBytes(12).toString('hex'), respostas: { [me.id]: 'vou' }, avisado: false, cancelado: false };
    return { campos: { combinado }, texto: porExtenso(combinado) };
  }

  function responder(ctx, msg, me, resposta) {
    const c = msg?.combinado;
    if (!c) return falha('Combinado não encontrado.');
    const nao = s.interactError(me.id, ctx);
    if (nao) return falha(nao);
    if (c.cancelado) return falha('Este combinado foi cancelado.');
    if (fim(c) <= agora()) return falha('Este combinado já passou.');
    if (!RESPOSTAS.includes(resposta)) return falha('Resposta inválida.');
    if (c.respostas[me.id] === resposta) delete c.respostas[me.id]; else c.respostas[me.id] = resposta;
    s.mudou(ctx, msg);
  }

  function cancelar(ctx, msg, me) {
    const c = msg?.combinado;
    if (!c) return falha('Combinado não encontrado.');
    if (msg.authorId !== me.id && !(ctx.kind === 'server' && s.hasPerm(ctx.srv, me.id, 'MANAGE_MESSAGES'))) return falha('Só quem marcou ou a moderação pode cancelar.');
    if (c.cancelado) return falha('Este combinado já foi cancelado.');
    if (fim(c) <= agora()) return falha('Este combinado já passou.');
    c.cancelado = true;
    msg.content = porExtenso(c);
    lista.delete(c.chave);
    s.mudou(ctx, msg);
    // bloqueado, silenciado ou de castigo: o cartão muda, mas a conversa não recebe mensagem por causa dele
    if (!s.interactError(me.id, ctx)) s.systemMessage(ctx, `O combinado **${emNegrito(c.titulo)}** foi cancelado.`);
  }
  // vai numa mensagem do Sistema: sem marcação nem link que dê para tocar
  const emNegrito = (t) => semChamar(t.replace(/[*_~`|\\<>[\]]/g, '').replace(/:\/\//g, ': //'));

  // chamado pelo relógio: avisa uma vez só, 10 minutos antes. O que passou com o servidor desligado fica sem aviso.
  function avisar() {
    for (const [chave, { msg }] of [...lista]) {
      const c = msg.combinado, falta = c.inicio - agora();
      if (fim(c) <= agora()) { lista.delete(chave); continue; }
      if (c.avisado || falta <= 0 || falta > AVISO) continue;
      const e = vivo(chave);
      if (!e) continue;
      c.avisado = true;
      s.mudou(e.ctx, msg);
      if (e.ctx.kind === 'dm' && s.interactError(msg.authorId, e.ctx)) continue; // os dois não se falam mais
      const min = Math.max(1, Math.round(falta / MIN));
      for (const [uid, r] of Object.entries(c.respostas)) if (r !== 'nao' && s.isOnline(uid) && s.canRead(uid, e.ctx)) s.emitToUser(uid, 'app:notify', { text: `${c.titulo} começa em ${min} min.` });
      // em servidor, só a menção avisa quem está com o programa minimizado ou fechado
      const fora = e.ctx.kind !== 'server' ? [] : Object.entries(c.respostas).filter(([uid, r]) => r !== 'nao' && !s.isOnline(uid) && s.canRead(uid, e.ctx)).slice(0, 30).map(([uid]) => ` <@${uid}>`);
      s.systemMessage(e.ctx, `O combinado **${emNegrito(c.titulo)}** começa em ${min} min.${fora.join('')}`);
    }
  }

  function proximos(me) {
    const saida = [];
    for (const [chave, e] of [...lista].sort((a, b) => a[1].msg.combinado.inicio - b[1].msg.combinado.inicio)) {
      if (saida.length === 10) break;
      if (me.blocked.includes(e.msg.authorId) || !s.canRead(me.id, s.resolveChannel(e.canal)) || !vivo(chave)) continue;
      saida.push({ channelId: e.canal, messageId: e.msg.id, authorId: e.msg.authorId, combinado: e.msg.combinado });
    }
    return { ok: true, proximos: saida };
  }

  // Endereço público, protegido pela chave: o calendário do celular abre sem estar na conta. Não leva o nome de ninguém.
  function calendario(req, res) {
    const e = vivo(/^([0-9a-f]{24})\.ics$/.exec(req.params.arquivo)?.[1]);
    res.setHeader('Cache-Control', 'no-store');
    if (!e) return res.status(404).type('text/plain').send('Este combinado já passou ou foi cancelado.');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="combinado.ics"');
    res.send(ics(e.c, agora()));
  }

  refazer();
  return { montar, registrar, refazer, responder, cancelar, avisar, proximos, calendario };
}

module.exports = { criar, conferir, ics };
