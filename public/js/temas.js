// Temas: estilos prontos, posição dos botões, tema próprio e a galeria da comunidade (server/temas.js).
// Cada estilo troca cores, lugar dos botões, cantos, letra e fundo de uma vez; depois dá para mudar cada parte.
const ESTILOS = [
  { id: 'padrao', nome: 'NiteGR', sobre: 'O de sempre', theme: 'nite', layout: 'classico', corners: 'soft', font: 'inter', bubbles: 'bubble', wallpaper: 'none', vidro: 'liquido' },
  { id: 'cristal', nome: 'Cristal', sobre: 'Vidro e botões embaixo', theme: 'cristal', layout: 'doca', corners: 'round', font: 'inter', bubbles: 'bubble', wallpaper: 'none', vidro: 'liquido' },
  { id: 'gelo', nome: 'Gelo', sobre: 'Claro, solto e leve', theme: 'gelo', layout: 'ilhas', corners: 'round', font: 'system', bubbles: 'bubble', wallpaper: 'none', vidro: 'liquido' },
  { id: 'arcade', nome: 'Arcade', sobre: 'Neon, reto e direto', theme: 'neon', layout: 'lateral', corners: 'square', font: 'mono', bubbles: 'flat', wallpaper: 'grid', vidro: 'suave' },
  { id: 'orbita', nome: 'Órbita', sobre: 'Roxo com doca', theme: 'galaxia', layout: 'doca', corners: 'round', font: 'grotesk', bubbles: 'bubble', wallpaper: 'none', vidro: 'liquido' },
  { id: 'estudio', nome: 'Estúdio', sobre: 'Cinza, coluna que abre', theme: 'grafite', layout: 'foco', corners: 'soft', font: 'system', bubbles: 'flat', wallpaper: 'none', vidro: 'suave' },
  { id: 'cafeteria', nome: 'Cafeteria', sobre: 'Quente e aconchegante', theme: 'cafe', layout: 'espelho', corners: 'soft', font: 'rounded', bubbles: 'bubble', wallpaper: 'stars', vidro: 'suave' },
  { id: 'jornal', nome: 'Jornal', sobre: 'Papel, sem distração', theme: 'papel', layout: 'ilhas', corners: 'square', font: 'readable', bubbles: 'flat', wallpaper: 'none', vidro: 'cheio' },
  { id: 'cinema', nome: 'Cinema', sobre: 'Vermelho escuro', theme: 'cereja', layout: 'foco', corners: 'round', font: 'grotesk', bubbles: 'bubble', wallpaper: 'dots', vidro: 'liquido' },
  { id: 'jardim', nome: 'Jardim', sobre: 'Verde claro', theme: 'menta', layout: 'lateral', corners: 'round', font: 'rounded', bubbles: 'bubble', wallpaper: 'aurora', vidro: 'liquido' },
  { id: 'algodao', nome: 'Algodão-doce', sobre: 'Lilás macio', theme: 'lavanda', layout: 'doca', corners: 'round', font: 'rounded', bubbles: 'bubble', wallpaper: 'dots', vidro: 'liquido' },
  { id: 'terminal', nome: 'Silêncio', sobre: 'Preto e nada mais', theme: 'midnight', layout: 'foco', corners: 'soft', font: 'inter', bubbles: 'flat', wallpaper: 'none', vidro: 'cheio' }
];
const PARTES_DO_ESTILO = ['theme', 'layout', 'corners', 'font', 'bubbles', 'wallpaper', 'vidro'];
const POSICOES = [
  ['classico', 'Clássico', 'Servidores em cima'], ['doca', 'Doca', 'Tudo embaixo, no centro'], ['lateral', 'Lateral', 'Coluna de ícones'],
  ['espelho', 'Espelho', 'Conversas à direita'], ['foco', 'Foco', 'A lista abre com o mouse'], ['ilhas', 'Ilhas', 'Barras soltas, sem moldura']
];
const VIDROS = [['liquido', 'Líquido', 'Transparente, com lente na borda'], ['suave', 'Fosco', 'Mais borrado'], ['cheio', 'Sem vidro', 'Cor cheia, mais leve']];
const miniatura = (tema, posicao, estilo = '') => `<span class="mini ${tema ? `tp-${tema}` : ''}" data-l="${posicao}" ${estilo ? `style="${estilo}"` : ''}><i class="r"></i><i class="s"></i><i class="m"></i></span>`;

function temasHtml(a) {
  const celular = document.documentElement.classList.contains('iphone');
  const igual = (e) => PARTES_DO_ESTILO.every(p => e[p] === a[p] || (celular && p === 'layout'));
  return `<section class="set-sec"><div class="row between wrap"><h3>Estilos prontos</h3><button class="btn sm" id="tm-galeria">${icon('users', 15)} Temas da comunidade</button></div>
      <p class="muted small">Um toque muda cores, letras, cantos e o lugar dos botões.</p>
      <div class="estilos">${ESTILOS.map(e => `<button class="estilo ${igual(e) ? 'active' : ''}" data-estilo="${e.id}" aria-pressed="${igual(e)}">${miniatura(e.theme, celular ? 'classico' : e.layout)}<span><b>${e.nome}</b><br><small>${e.sobre}</small></span></button>`).join('')}</div></section>
    ${celular ? '' : `<section class="set-sec"><h3>Lugar dos botões</h3>
      <div class="estilos">${POSICOES.map(([k, l, d]) => `<button class="estilo ${a.layout === k ? 'active' : ''}" data-layout-opt="${k}" aria-pressed="${a.layout === k}">${miniatura('', k)}<span><b>${l}</b><br><small>${d}</small></span></button>`).join('')}</div></section>`}
    <section class="set-sec"><h3>Vidro das barras</h3>
      <div class="segmented">${VIDROS.map(([k, l, d]) => `<button class="seg ${a.vidro === k ? 'active' : ''}" data-ap="vidro" data-v="${k}" aria-pressed="${a.vidro === k}"><strong>${l}</strong><small>${d}</small></button>`).join('')}</div></section>`;
}
const CORES_DO_TEMA = [['fundo', 'Fundo'], ['destaque', 'Destaque'], ['segunda', 'Segunda cor'], ['aviso', 'Avisos']];
// quem nunca criou um tema começa pelas cores que já estão na tela
function coresDeAgora() {
  const css = getComputedStyle(document.documentElement), cor = (n) => css.getPropertyValue(n).trim();
  const c = { fundo: cor('--bg0'), destaque: cor('--accent'), segunda: cor('--accent-3'), aviso: cor('--punch') };
  return Object.values(c).every(x => /^#[0-9a-f]{6}$/i.test(x)) ? { ...c, claro: document.documentElement.hasAttribute('data-claro') } : {};
}
function meuTemaHtml(a) {
  const t = { ...niteAparencia.meuTema(), ...(safeGet('dgr_meu_tema') ? {} : coresDeAgora()) }, usando = a.theme === 'meu';
  return `<div class="meu-tema"><header><h4>Meu tema</h4><div class="row gap">${safeGet('dgr_meu_tema_antes') ? '<button class="btn sm" id="tm-voltar">Restaurar</button>' : ''}<button class="btn sm ${usando ? '' : 'primary'}" id="tm-usar">${usando ? 'Em uso' : 'Usar o meu tema'}</button></div></header>
    ${CORES_DO_TEMA.map(([k, l]) => `<label class="cor-campo"><input type="color" value="${t[k]}" data-minha-cor="${k}" /> ${l}</label>`).join('')}
    <label class="switch-row inline"><span>Tema claro</span><input type="checkbox" class="switch" id="tm-claro" ${t.claro ? 'checked' : ''} /></label>
    <div class="row gap wrap"><button class="btn sm" id="tm-publicar">${icon('upload', 15)} Publicar na comunidade</button><button class="btn sm" id="tm-copiar">${icon('copy', 15)} Copiar código</button><button class="btn sm" id="tm-colar">${icon('download', 15)} Usar um código</button></div></div>`;
}

const guardarMeuTema = (t) => { safeJsonSet('dgr_meu_tema', t); return niteAparencia.mudar('theme', 'meu'); };
function usarEstilo(e) { for (const p of PARTES_DO_ESTILO) if (e[p]) niteAparencia.mudar(p, e[p]); niteAparencia.mudar('accent', null); }

// código para mandar o tema a alguém: as cores e as escolhas, nada da conta
function codigoDoTema(t) {
  const a = niteAparencia.atual();
  const b = new TextEncoder().encode(JSON.stringify({ ...t, ...Object.fromEntries(PARTES_DO_ESTILO.slice(1).map(p => [p, a[p]])) }));
  return 'NITE1.' + btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function lerCodigoDoTema(txt) {
  try {
    const c = String(txt).trim().match(/^NITE1\.([\w-]{20,1200})$/)?.[1];
    const t = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(c.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0))));
    return CORES_DO_TEMA.every(([k]) => /^#[0-9a-f]{6}$/i.test(t[k])) ? t : null;
  } catch { return null; }
}
function usarTemaDeFora(t) {
  // o tema criado pela pessoa fica guardado; o que veio de fora leva a marca para não tomar o lugar dele
  const antes = safeJson('dgr_meu_tema', null);
  if (antes && !antes.deFora) safeJsonSet('dgr_meu_tema_antes', antes);
  guardarMeuTema({ deFora: true, nome: String(t.nome || 'Meu tema').slice(0, 30), claro: !!t.claro, ...Object.fromEntries(CORES_DO_TEMA.map(([k]) => [k, t[k]])) });
  for (const p of PARTES_DO_ESTILO.slice(1)) if (niteAparencia.OPCOES[p].includes(t[p])) niteAparencia.mudar(p, t[p]);
  niteAparencia.mudar('accent', null);
  applyAppearance();
}

function ligarTemas(box, change) {
  box.querySelectorAll('[data-estilo]').forEach(b => b.onclick = () => { const e = ESTILOS.find(x => x.id === b.dataset.estilo); usarEstilo(e); change('theme', e.theme); });
  box.querySelectorAll('[data-layout-opt]').forEach(b => b.onclick = () => change('layout', b.dataset.layoutOpt));
  const meu = () => ({ ...niteAparencia.meuTema(), claro: box.querySelector('#tm-claro').checked, ...Object.fromEntries([...box.querySelectorAll('[data-minha-cor]')].map(i => [i.dataset.minhaCor, i.value])) });
  // a "Cor de destaque" escolhida por cima do tema vai junto: é ela que está na tela
  const paraMandar = () => { const a = niteAparencia.atual(); return { ...meu(), ...(a.theme === 'meu' && a.accent ? { destaque: a.accent } : {}) }; };
  const usar = (mais = {}) => { niteAparencia.mudar('accent', null); guardarMeuTema({ ...meu(), ...mais }); };
  box.querySelectorAll('[data-minha-cor]').forEach(i => { i.oninput = () => usar(); i.onchange = () => { usar(); change('theme', 'meu'); }; });
  box.querySelector('#tm-claro').onchange = (e) => {
    // trocar de claro para escuro com o mesmo fundo deixaria tudo ilegível: o fundo vai junto
    const f = box.querySelector('[data-minha-cor="fundo"]'), n = parseInt(f.value.slice(1), 16), brilho = ((n >> 16) * .3 + (n >> 8 & 255) * .59 + (n & 255) * .11);
    if (e.target.checked && brilho < 170) f.value = '#eaf1fb';
    if (!e.target.checked && brilho > 90) f.value = '#101426';
    usar(); change('theme', 'meu');
  };
  // só voltar a usar não transforma o tema de fora em tema da pessoa
  box.querySelector('#tm-usar').onclick = () => { usar({ deFora: safeJson('dgr_meu_tema', {}).deFora }); change('theme', 'meu'); };
  box.querySelector('#tm-voltar')?.addEventListener('click', () => {
    const copia = safeJson('dgr_meu_tema_antes', null);
    if (copia) { niteAparencia.mudar('accent', null); guardarMeuTema(copia); }
    safeRemove('dgr_meu_tema_antes');
    change('theme', 'meu');
  });
  box.querySelector('#tm-copiar').onclick = () => copyText(codigoDoTema(paraMandar()), 'Código copiado. Quem colar em Aparência usa o mesmo tema.');
  box.querySelector('#tm-colar').onclick = async () => {
    const txt = await promptDialog('Usar um código', { label: 'Código do tema', placeholder: 'NITE1.…', ok: 'Usar', maxlength: 1300 });
    if (!txt) return;
    const t = lerCodigoDoTema(txt);
    if (!t) return toast('Este código não é de um tema do NiteGR.', 'error');
    usarTemaDeFora(t); change('theme', 'meu');
  };
  box.querySelector('#tm-publicar').onclick = async () => {
    const t = paraMandar(), nome = await promptDialog('Publicar na comunidade', { label: 'Nome do tema', value: t.nome === 'Meu tema' ? '' : t.nome, ok: 'Publicar', maxlength: 30 });
    if (!nome) return;
    const a = niteAparencia.atual();
    const res = await rpc('temas:publicar', { ...t, ...Object.fromEntries(PARTES_DO_ESTILO.slice(1).map(p => [p, a[p]])), nome });
    if (!res.ok) return;
    niteAparencia.mudar('accent', null);
    guardarMeuTema({ ...t, nome });
    change('theme', 'meu');
    toast('Tema publicado. Todo mundo pode usar.', 'success');
  };
  box.querySelector('#tm-galeria').onclick = () => galeriaDeTemas(() => change('theme', niteAparencia.atual().theme));
}

// ---------- galeria da comunidade ----------
function galeriaDeTemas(aoUsar) {
  let ordem = 'usados', temas = [], total = 0;
  const j = openModal({ title: 'Temas da comunidade', size: 'lg', cls: 'galeria', body: `<div class="chips">${[['usados', 'Mais usados'], ['novos', 'Mais novos'], ['meus', 'Os meus']].map(([k, l]) => `<button class="chip ${k === ordem ? 'active' : ''}" data-ordem="${k}">${l}</button>`).join('')}</div><div class="galeria-lista"></div><div class="galeria-mais"></div>` });
  const alvo = j.el.querySelector('.galeria-lista');
  const desenhar = () => {
    alvo.innerHTML = temas.map(t => `<div class="estilo">${miniatura('', t.layout, `--mf:${t.fundo};--md:${t.destaque};--ms:${t.segunda}`)}<span><b data-nt>${esc(t.nome)}</b><br><small><span data-nt>${esc(t.autor || '')}</span><br>${t.usos === 1 ? '1 pessoa usou' : `${t.usos} pessoas usaram`}</small></span>
      <div class="row"><button class="btn sm primary" data-usar="${t.id}">Usar</button>${t.podeApagar ? `<button class="ghost-icon" data-apagar="${t.id}" title="Apagar tema" aria-label="Apagar tema">${icon('trash-2', 16)}</button>` : ''}</div></div>`).join('')
      || '<p class="muted">Ninguém publicou ainda. Crie o seu em Aparência e seja a primeira pessoa.</p>';
    j.el.querySelector('.galeria-mais').innerHTML = temas.length < total ? '<button class="btn wide" data-mais-temas>Mostrar mais</button>' : '';
  };
  const buscar = async (mais) => {
    const r = await rpc('temas:lista', { ordem, pular: mais ? temas.length : 0 });
    if (!r.ok) return;
    temas = mais ? [...temas, ...r.temas] : r.temas; total = r.total;
    desenhar();
  };
  j.el.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ordem) { ordem = b.dataset.ordem; j.el.querySelectorAll('[data-ordem]').forEach(x => x.classList.toggle('active', x === b)); return buscar(); }
    if (b.dataset.maisTemas !== undefined) return buscar(true);
    const t = temas.find(x => x.id === (b.dataset.usar || b.dataset.apagar));
    if (!t) return;
    if (b.dataset.usar) { usarTemaDeFora(t); rpc('temas:usar', { id: t.id }, { silent: true }); aoUsar?.(); return toast('Tema aplicado.', 'success'); }
    if (await confirmDialog('Apagar tema', 'Ele sai da galeria. Quem já usa continua com as cores.', { ok: 'Apagar', danger: true })) { const r = await rpc('temas:apagar', { id: t.id }); if (r.ok) buscar(); }
  });
  buscar();
}
