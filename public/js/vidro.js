// Vidro líquido: a borda de cada peça entorta o que passa por trás, como uma lente de verdade.
// O navegador só sabe borrar; a curva vem de um mapa desenhado aqui no tamanho exato da peça e usado
// num filtro SVG. Só no PC (Chromium). Nos outros o vidro continua, com o borrado comum.
(() => {
  const html = document.documentElement;
  if (html.classList.contains('iphone') || !/Chrome\//.test(navigator.userAgent) || !CSS.supports('backdrop-filter', 'url(#a)')) return;
  const ALVOS = '.topbar, .composer, .composer-lock, .rail, .menu, .jump';
  const FLUTUA = ['doca', 'lateral', 'ilhas'];
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
  document.body.appendChild(svg);
  const prontos = new Map(); // medida -> <filter>

  // Vermelho guarda o desvio de lado e verde o desvio de altura; 128 é "não mexe".
  // O miolo fica reto e o desvio cresce perto da borda, com a curva de um vidro grosso.
  function mapa(w, h, r) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d'), img = g.createImageData(w, h), d = img.data;
    const borda = Math.min(24, h / 2, w / 2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const px = x + .5 - w / 2, py = y + .5 - h / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      const fora = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)), dentro = -(fora + Math.min(Math.max(qx, qy), 0) - r);
      const i = (y * w + x) * 4;
      let dx = 0, dy = 0;
      if (dentro > 0 && dentro < borda) {
        const t = 1 - dentro / borda, forca = 1 - Math.sqrt(1 - t * t);
        let nx, ny;
        if (qx > 0 && qy > 0) { nx = qx / (fora || 1); ny = qy / (fora || 1); } else if (qx > qy) { nx = 1; ny = 0; } else { nx = 0; ny = 1; }
        dx = -nx * Math.sign(px) * forca; dy = -ny * Math.sign(py) * forca;
      }
      d[i] = 128 + dx * 127; d[i + 1] = 128 + dy * 127; d[i + 2] = 128; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  }
  function filtro(w, h, r) {
    const chave = `${w}-${h}-${r}`;
    if (prontos.has(chave)) { const f = prontos.get(chave); prontos.delete(chave); prontos.set(chave, f); return f.id; }
    const f = document.createElementNS(NS, 'filter');
    f.id = `lente-${chave}`;
    for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
    f.innerHTML = `<feImage href="${mapa(w, h, r)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>
      <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="b"/><feDisplacementMap in="b" in2="m" scale="58" xChannelSelector="R" yChannelSelector="G"/>`;
    svg.appendChild(f);
    prontos.set(chave, f);
    // tamanhos antigos não ficam ocupando memória; os que ainda estão numa peça da tela ficam
    if (prontos.size > 14) {
      const emUso = [...document.querySelectorAll(ALVOS)].map(e => e.style.backdropFilter).join(' ');
      for (const [k, velho] of prontos) {
        if (prontos.size <= 14) break;
        if (k !== chave && !emUso.includes(`#${velho.id}"`)) { prontos.delete(k); velho.remove(); }
      }
    }
    return f.id;
  }

  const ligado = () => html.dataset.vidro === 'liquido' && html.dataset.effects !== 'off' && !matchMedia('(prefers-reduced-transparency: reduce)').matches;
  let espera = 0;
  const medidor = new ResizeObserver((lista) => { for (const { target } of lista) sujos.add(target); clearTimeout(espera); espera = setTimeout(aplicar, 90); });
  const sujos = new Set(), vistos = new WeakSet();
  function aplicar() {
    const sim = ligado();
    for (const el of sujos) {
      if (!el.isConnected) { medidor.unobserve(el); continue; }
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      const vale = sim && w > 30 && h > 24 && w * h < 420000 && (!el.classList.contains('rail') || (innerWidth > 960 && FLUTUA.includes(html.dataset.layout))) && !el.matches('.jump.tem-novas');
      const r = Math.min(Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0), Math.floor(Math.min(w, h) / 2));
      el.style.backdropFilter = vale ? `url(#${filtro(w, h, r)}) saturate(1.75) brightness(1.05)` : '';
    }
    sujos.clear();
  }
  function procurar(raiz) {
    const novos = [...(raiz.matches?.(ALVOS) ? [raiz] : []), ...raiz.querySelectorAll(ALVOS)];
    for (const el of novos) if (!vistos.has(el)) { vistos.add(el); medidor.observe(el, { box: 'border-box' }); }
  }
  procurar(document);
  // menus nascem direto no body
  new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1 && n.matches('.menu')) { procurar(n); sujos.add(n); aplicar(); } }).observe(document.body, { childList: true });
  const refazer = () => { document.querySelectorAll(ALVOS).forEach(e => sujos.add(e)); setTimeout(aplicar, 320); };
  matchMedia('(prefers-reduced-transparency: reduce)').addEventListener('change', refazer);
  new MutationObserver(refazer).observe(html, { attributes: true, attributeFilter: ['data-vidro', 'data-effects', 'data-layout', 'data-corners'] });

  // o brilho da borda acompanha o mouse
  let ponto = null;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || html.dataset.effects !== 'full') return;
    if (!ponto) requestAnimationFrame(() => {
      const a = Math.atan2(ponto.clientY - innerHeight / 2, ponto.clientX - innerWidth / 2) * 180 / Math.PI;
      ponto = null;
      for (const el of document.querySelectorAll('.topbar, .composer, .rail')) el.style.setProperty('--angulo', `${Math.round(a - 65)}deg`);
    });
    ponto = e;
  }, { passive: true });
})();
