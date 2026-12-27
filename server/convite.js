// Páginas públicas dos links que a pessoa manda para os amigos: /convite/CÓDIGO e /amigo/NÚMERO.
// São HTML puro, sem script, porque quem abre primeiro é o robô do WhatsApp montando a prévia.
const { cota, redeIp } = require('./protecao');
const { idiomaDe, tradutor } = require('./convite-idiomas');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Aceita o código sozinho, /convite/CÓDIGO ou /?convite=CÓDIGO. Aplicativos de conversa
// costumam grudar "?fbclid=..." no fim do link, e isso não pode virar o código.
function codigoDoConvite(texto) {
  const t = String(texto || '').trim();
  const m = t.match(/[?&]convite=([\w-]+)/) || t.match(/\/convite\/([\w-]+)/);
  return m ? m[1] : t.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^.*[/=]/, '');
}

// Endereço que a pessoa digitou, e não o de dentro do Render: lá o HTTPS termina no proxy,
// que conta isso em X-Forwarded-Proto. O valor só volta para quem fez o pedido.
function enderecoPublico(req) {
  const host = String(req.headers.host || '').replace(/[^A-Za-z0-9.:[\]-]/g, '');
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return `${req.secure || proto === 'https' ? 'https' : 'http'}://${host}`;
}

const PREVIA = { arquivo: '/previa.png', largura: 1200, altura: 630 };
function etiquetas(req, { titulo, descricao, caminho }) {
  const base = enderecoPublico(req);
  const og = {
    'og:type': 'website', 'og:site_name': 'NiteGR', 'og:locale': 'pt_BR', 'og:title': titulo, 'og:description': descricao, 'og:url': base + caminho,
    'og:image': base + PREVIA.arquivo, 'og:image:type': 'image/png', 'og:image:width': PREVIA.largura, 'og:image:height': PREVIA.altura, 'og:image:alt': 'NiteGR'
  };
  return Object.entries(og).map(([k, v]) => `<meta property="${k}" content="${esc(v)}" />`).join('\n') + '\n<meta name="twitter:card" content="summary_large_image" />\n';
}

const CSS = `
@font-face{font-family:Gabarito;src:url(/fonts/gabarito-latin-800-normal.woff2) format("woff2");font-weight:700 900;font-display:swap}
@font-face{font-family:"Hanken Grotesk";src:url(/fonts/hanken-grotesk-latin-400-normal.woff2) format("woff2");font-weight:400 500;font-display:swap}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;background:#0c2925;color:#f6efd9;font:1.06rem/1.5 "Hanken Grotesk","Segoe UI",system-ui,sans-serif}
.faixa{display:block;width:100%;height:56px;flex:none}
main{width:100%;max-width:480px;margin:auto;padding:28px 20px calc(28px + env(safe-area-inset-bottom))}
.marca{display:flex;align-items:center;gap:10px;margin-bottom:20px;color:inherit;text-decoration:none;font:800 1.3rem Gabarito,system-ui,sans-serif}
.cartao{padding:28px 24px;border-radius:0 28px 28px 28px;background:#184a40}
.foto{display:grid;place-items:center;width:84px;height:84px;margin-bottom:18px;border-radius:0 24px 24px 24px;overflow:hidden;background:#f7b9b0;color:#0f2f28;font:800 2rem Gabarito,system-ui,sans-serif}
.foto img{width:100%;height:100%;object-fit:cover}
h1{font:800 2rem/1.12 Gabarito,system-ui,sans-serif;overflow-wrap:anywhere}
p{margin-top:8px;color:#cbdccd}
.antes{margin:0 0 4px;color:#f5b82e;font-weight:700}
.btn{display:block;margin-top:14px;padding:14px 18px;border-radius:14px;background:#2a6759;color:#f6efd9;text-align:center;text-decoration:none;font:700 1.1rem Gabarito,system-ui,sans-serif}
.btn.sim{margin-top:24px;background:#f5b82e;color:#0f2f28}
.btn:hover{filter:brightness(1.08)}
a:focus-visible{outline:3px solid #f7b9b0;outline-offset:3px}
.codigo{margin-top:18px;padding:16px 20px;border-radius:20px;background:#11372f;font-size:.96rem}
.codigo p{margin:0}
.codigo b{display:block;margin-top:6px;color:#f6efd9;font:700 1.35rem Consolas,ui-monospace,monospace;letter-spacing:.06em;user-select:all;-webkit-user-select:all}
`;
// os azulejos da fachada da tela de entrada, numa tira só
const FAIXA = (() => {
  const cores = [['#1b5247', '#f5b82e'], ['#f7b9b0', '#ec5b38'], ['#6aa9de', '#f6efd9'], ['#ec5b38', '#12312c'], ['#f5b82e', '#1b5247'], ['#f6efd9', '#6aa9de']];
  const peca = ([fundo, petala], i) => `<g transform="translate(${i * 56} 0)"><path fill="${fundo}" d="M0 0h56.5v56H0z"/><path fill="${petala}" d="M0 0h56A56 56 0 0 1 0 56z" transform="rotate(${i % 4 * 90} 28 28)"/></g>`;
  return `<svg class="faixa" aria-hidden="true"><defs><pattern id="az" width="336" height="56" patternUnits="userSpaceOnUse">${cores.map(peca).join('')}</pattern></defs><rect width="100%" height="56" fill="url(#az)"/></svg>`;
})();

// montar(tr) devolve { titulo, descricao, corpo } no idioma de quem abriu; a prévia (og:) fica sempre em português
function pagina(req, montar, caminho) {
  const idioma = idiomaDe(req), { titulo, descricao, corpo } = montar(tradutor(idioma));
  return `<!DOCTYPE html>
<html lang="${idioma}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#0c2925" />
<meta name="robots" content="noindex" />
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}" />
${caminho ? etiquetas(req, { ...montar(tradutor('pt-BR')), caminho }) : ''}<link rel="icon" type="image/svg+xml" href="/icon.svg" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<style>${CSS}</style>
</head>
<body>
${FAIXA}
<main>
<a class="marca" href="/"><img src="/icon.svg" width="34" height="34" alt="" />NiteGR</a>
${corpo}
</main>
</body>
</html>
`;
}

// as mesmas letras que o app mostra: primeira e última palavra
const iniciais = (nome) => String(nome || '?').trim().split(/\s+/).filter((_, i, a) => !i || i === a.length - 1).map(p => [...p][0]).join('').toUpperCase();
const SEM_CONVITE = { titulo: 'Este convite não vale mais', texto: 'Peça outro para quem te chamou.' };
const SEM_PAGINA = { titulo: 'Não tem nada neste endereço', texto: 'O link pode estar incompleto ou ter mudado de lugar.' };

function instalar(app, { acharServidor, ipOf, temInstalador }) {
  const responder = (res, status, html) => res.status(status).set('Cache-Control', 'no-cache').vary('Accept-Language').type('html').send(html);
  const aviso = (req, res, { titulo, texto }, status = 404) => responder(res, status, pagina(req, (tr) => ({
    titulo: `${tr(titulo)} · NiteGR`, descricao: tr(texto),
    corpo: `<div class="cartao"><h1>${esc(tr(titulo))}</h1><p>${esc(tr(texto))}</p><a class="btn sim" href="/">${esc(tr('Abrir o NiteGR'))}</a></div>`
  })));
  const comLimite = (fn) => (req, res) => {
    if (!cota(`pagina:${redeIp(ipOf(req))}`, 60, 60000)) return aviso(req, res, { titulo: 'Calma aí', texto: 'Foram muitos pedidos seguidos. Espere um minuto e abra o link de novo.' }, 429);
    fn(req, res);
  };
  const baixar = (tr) => (temInstalador() ? `<a class="btn" href="/download">${esc(tr('Baixar para Windows'))}</a>` : '');
  const CONVERSE = 'Converse por texto e por voz. Se não tiver conta, você cria na hora.';

  app.get('/convite/:codigo', comLimite((req, res) => {
    const codigo = String(req.params.codigo);
    const srv = /^[\w-]{1,40}$/.test(codigo) && acharServidor(codigo);
    if (!srv) return aviso(req, res, SEM_CONVITE);
    const n = Object.keys(srv.members).length, membros = (tr) => tr(n === 1 ? '1 membro' : '{0} membros', n);
    responder(res, 200, pagina(req, (tr) => ({
      titulo: tr('Entre em {0} no NiteGR', srv.name), descricao: `${membros(tr)}. ${tr(CONVERSE)}`,
      corpo: `<div class="cartao">
<div class="foto">${srv.icon ? `<img src="${esc(srv.icon)}" alt="" />` : esc(iniciais(srv.name))}</div>
<p class="antes">${esc(tr('Você foi convidado para'))}</p>
<h1>${esc(srv.name)}</h1>
<p>${esc(membros(tr))}</p>
<a class="btn sim" href="/?convite=${codigo}">${esc(tr('Entrar no servidor'))}</a>
${baixar(tr)}</div>
<div class="codigo"><p>${esc(tr('Já tem o aplicativo? Abra o NiteGR, toque no + no alto da tela, depois em “Tenho um convite”, e cole este código:'))}</p><b>${codigo}</b></div>`
    }), `/convite/${codigo}`));
  }));

  // O número é sequencial e a página é aberta a qualquer um: ela não diz o nome nem se a conta existe.
  app.get('/amigo/:id', comLimite((req, res) => {
    const id = String(req.params.id);
    if (!/^[1-9]\d{0,8}$/.test(id)) return aviso(req, res, SEM_PAGINA);
    responder(res, 200, pagina(req, (tr) => ({
      titulo: tr('Me adiciona no NiteGR: #{0}', id), descricao: tr(CONVERSE),
      corpo: `<div class="cartao">
<p class="antes">${esc(tr('Alguém quer conversar com você'))}</p>
<h1>#${id}</h1>
<p>${esc(tr('Esse é o número da pessoa no NiteGR. Entre ou crie sua conta para adicionar.'))}</p>
<a class="btn sim" href="/?amigo=${id}">${esc(tr('Adicionar no NiteGR'))}</a>
${baixar(tr)}</div>
<div class="codigo"><p>${esc(tr('Já tem o aplicativo? Abra o NiteGR, toque em “Adicionar amigo” e digite este número:'))}</p><b>${id}</b></div>`
    }), `/amigo/${id}`));
  }));

  // Só quem está navegando recebe a página; imagem ou script que falta continua com o 404 simples.
  app.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) || req.path.startsWith('/api/') || !String(req.headers.accept || '').includes('text/html')) return next();
    aviso(req, res, SEM_PAGINA);
  });
}

module.exports = { instalar, codigoDoConvite, etiquetas };
