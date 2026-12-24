// Gera public/previa.png, a imagem que aparece quando alguém manda um link do NiteGR numa conversa.
// Só é preciso rodar se o logo ou a fachada mudarem: node scripts/gerar-previa.js (usa o Edge sem janela)
const fs = require('fs');
const path = require('path');
const { abrirNavegador } = require('../tests/navegador');

const PUB = path.join(__dirname, '..', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f));
const fonte = (n) => `url(data:font/woff2;base64,${ler(`fonts/${n}.woff2`).toString('base64')})`;
const fachada = ler('index.html').toString('utf8').match(/<!-- fachada -->([\s\S]*?)<!-- \/fachada -->/)[1];
const html = `<!DOCTYPE html><meta charset="utf-8"><style>
@font-face{font-family:Gabarito;src:${fonte('gabarito-latin-800-normal')};font-weight:800}
@font-face{font-family:"Hanken Grotesk";src:${fonte('hanken-grotesk-latin-400-normal')}}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;display:flex;background:#0c2925;color:#f6efd9;overflow:hidden}
.arte{width:630px;height:630px;flex:none}.arte>svg{display:block;width:100%;height:100%}
${(ler('style.css').toString('utf8').match(/\.art-(big|small) \{[^}]*\}/g) || []).join('')}
main{flex:1;display:flex;flex-direction:column;justify-content:center;padding:0 56px}
.logo{width:168px;height:168px}h1{margin-top:30px;font:800 108px/1 Gabarito}p{margin-top:20px;font:38px/1.3 "Hanken Grotesk";color:#cbdccd}
</style><div class="arte">${fachada}</div><main><div class="logo">${ler('icon.svg')}</div><h1>NiteGR</h1><p>Conversa e chamada com a sua turma</p></main>`;

(async () => {
  const nav = await abrirNavegador();
  if (!nav) throw new Error('o Microsoft Edge não está instalado');
  try {
    const p = await nav.novaPagina({ nome: 'previa', largura: 1200, altura: 630 });
    const { frameTree } = await p.cdp('Page.getFrameTree');
    await p.cdp('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
    await p.rodar(() => document.fonts.ready.then(() => true));
    await p.foto(path.join(PUB, 'previa.png'));
  } finally { await nav.fechar(); }
  console.log(`public/previa.png: ${(fs.statSync(path.join(PUB, 'previa.png')).size / 1024).toFixed(0)} KB`);
})().catch((e) => { console.error(e); process.exit(1); });
