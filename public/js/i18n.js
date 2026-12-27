// Idiomas. O app é escrito em português; aqui os textos da tela são trocados na hora em que
// aparecem, usando as listas de public/i18n (pt.json tem os originais; as outras, na mesma ordem).
// O que as pessoas escrevem (mensagens, nomes, pedidos) nunca é traduzido.
const IDIOMAS = {
  pt: ['Português', 'pt-BR'], en: ['English', 'en'], es: ['Español', 'es'], fr: ['Français', 'fr'], de: ['Deutsch', 'de'],
  it: ['Italiano', 'it'], nl: ['Nederlands', 'nl'], pl: ['Polski', 'pl'], ro: ['Română', 'ro'], ru: ['Русский', 'ru'],
  uk: ['Українська', 'uk'], tr: ['Türkçe', 'tr'], ar: ['العربية', 'ar'], fa: ['فارسی', 'fa'], ur: ['اردو', 'ur'],
  hi: ['हिन्दी', 'hi'], bn: ['বাংলা', 'bn'], id: ['Bahasa Indonesia', 'id'], vi: ['Tiếng Việt', 'vi'], th: ['ไทย', 'th'],
  zh: ['简体中文', 'zh-CN'], ja: ['日本語', 'ja'], ko: ['한국어', 'ko'], tl: ['Filipino', 'fil'], sw: ['Kiswahili', 'sw']
};

const idiomaEscolhido = (() => { try { const l = localStorage.getItem('dgr_idioma'); return IDIOMAS[l] ? l : ''; } catch { return ''; } })();
const IDIOMA = idiomaEscolhido || (() => {
  for (const l of navigator.languages || [navigator.language || 'pt']) {
    const base = l.toLowerCase().split('-')[0];
    const cod = base === 'fil' ? 'tl' : base;
    if (IDIOMAS[cod]) return cod;
  }
  return 'en';
})();
const LOCAL = IDIOMAS[IDIOMA][1];
document.documentElement.lang = LOCAL;
if (['ar', 'fa', 'ur'].includes(IDIOMA)) document.documentElement.dir = 'rtl';

function mudarIdioma(cod) {
  try { if (cod) localStorage.setItem('dgr_idioma', cod); else localStorage.removeItem('dgr_idioma'); } catch { }
  location.reload();
}
const opcoesDeIdioma = (atual) => Object.entries(IDIOMAS).map(([c, [nome]]) => `<option value="${c}" ${c === atual ? 'selected' : ''}>${nome}</option>`).join('');

// traduz um texto solto (avisos do sistema, por exemplo)
let traduzir = (t) => t;

if (IDIOMA !== 'pt') (() => {
  let exatos = new Map(), moldes = [], prontos = new Map();
  // nomes de pessoas, servidores e grupos, e tudo o que alguém escreveu
  const NAO = '.msg:not(.system) .msg-content, .uname, .ped-fala, .side-item.dm .side-name, .me-name, textarea, pre, code, script, style, [data-nt], ' +
    '.fr-text b, .tb-title h1[data-user], .activity-card b, .af-card b, .pick-item > span, .mm-who b, .settings-user b, .adm-user > span, .voice-user > span:not(.live), ' +
    '.srv-title > span, .mutual-item, .chan-intro h2, .msg-ref b, .msg-ref:not(.fwd) span, .poll-q strong, .poll-opt span, .thread-root, .thread-msg > div > div:last-child, .result b, .result-text, .pc-status, .pc-sec > p, [data-open-dm] .side-sub, .rail-name';
  const ATRIBUTOS = ['title', 'placeholder', 'aria-label', 'alt'];
  const letras = /[A-Za-zÀ-ú]/;

  function montar(pt, lista) {
    exatos = new Map();
    moldes = [];
    prontos = new Map();
    pt.forEach((original, i) => {
      const novo = lista[i];
      if (!novo) return;
      if (!/\{\d\}/.test(original)) return exatos.set(original, novo);
      const fixo = original.replace(/\{\d\}/g, '');
      if (fixo.replace(/[^A-Za-zÀ-ú]/g, '').length < 3) return;
      const partes = original.split(/(\{\d\})/);
      const ordem = [];
      const re = partes.map((p, j) => {
        // espaço ao lado de um marcador é opcional: às vezes o valor vem vazio. Antes do marcador, sem espaço
        // não pode vir letra: "Yasmin" não é "Ya" + valor + "min"
        if (!/^\{\d\}$/.test(p)) return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ $/, partes[j + 1] ? '(?:\\s+|(?![A-Za-zÀ-ú]))' : ' ').replace(/^ /, partes[j - 1] ? '\\s*' : ' ').replace(/ /g, '\\s+');
        ordem.push(p);
        return /[a-zà-ú]$/.test(partes[j - 1] || '') ? '([a-zà-ú]{0,3}|[\\s(.].*)' // colado na palavra é plural
          : (partes[j + 1] || '')[0] === ' ' ? '([\\s\\S]*?\\s|)' : '([\\s\\S]*?)';
      }).join('');
      moldes.push({ re: new RegExp(`^${re}$`), novo, ordem, peso: fixo.length });
    });
    moldes.sort((a, b) => b.peso - a.peso);
  }

  // Pessoa, servidor ou grupo com nome igual a uma palavra do app ("Rosa") continua com o nome.
  let nomes = new Set(), nomesDe = [], nomesEm = 0;
  function lerNomes() {
    if (typeof S === 'undefined') return;
    const de = [S.profiles, S.servers, S.groups];
    if (Date.now() - nomesEm < 5000 && de.every((x, i) => x === nomesDe[i])) return;
    nomesDe = de;
    nomesEm = Date.now();
    const novos = new Set([...Object.values(S.profiles).map(p => p.displayName), ...S.servers.map(s => s.name), ...S.groups.map(g => g.name)]);
    if (novos.size !== nomes.size || [...novos].some(n => !nomes.has(n))) prontos.clear();
    nomes = novos;
  }

  function achar(limpo, dentro = false) {
    const direto = exatos.get(limpo);
    if (direto) return direto;
    for (const m of moldes) {
      const r = limpo.match(m.re);
      if (r) return m.novo.replace(/\{\d\}/g, (x) => {
        const v = r[m.ordem.indexOf(x) + 1] ?? '', so = v.trim();
        return v.match(/^\s*/)[0] + (nomes.has(so) ? so : exatos.get(so) || (!dentro && so.includes(' ') && achar(so, true)) || so);
      }).trim();
    }
    // "Raro · Disponível": cada pedaço por si
    if (limpo.includes(' · ')) {
      const novo = limpo.split(' · ').map(x => exatos.get(x) || x).join(' · ');
      if (novo !== limpo) return novo;
    }
    return null;
  }
  traduzir = (texto) => {
    const limpo = String(texto ?? '').replace(/\s+/g, ' ').trim();
    if (!limpo || limpo.length > 600 || !letras.test(limpo)) return texto;
    lerNomes();
    let novo = prontos.get(limpo);
    if (novo === undefined) {
      novo = achar(limpo);
      if (prontos.size > 6000) prontos.clear();
      prontos.set(limpo, novo);
    }
    return novo === null ? texto : texto.match(/^\s*/)[0] + novo + texto.match(/\s*$/)[0];
  };

  const tituloDaIA = (el) => el.matches('.chan-intro h2') && el.textContent === 'Assistente';
  const pular = (el) => !el || (el.closest(NAO) && !el.classList.contains('edited') && !tituloDaIA(el)) || el.classList.contains('ped-titulo');
  // o que já saiu traduzido não passa de novo pela lista: "Onde" em italiano não pode virar outra coisa
  const feitos = new WeakMap(), feitosNoElemento = new WeakMap();
  function texto(no) {
    if (feitos.get(no) === no.data || pular(no.parentElement)) return;
    const novo = traduzir(no.data);
    if (novo !== no.data) { no.data = novo; feitos.set(no, novo); }
  }
  function atributos(el) {
    const ja = feitosNoElemento.get(el);
    for (const a of ATRIBUTOS) {
      const v = el.getAttribute(a);
      if (!v || ja?.[a] === v) continue;
      if ((a === 'title' || a === 'alt') && el.matches('[data-server], [data-user], [data-avatar], img') && (lerNomes(), nomes.has(v))) continue;
      const novo = traduzir(v);
      if (novo === v) continue;
      feitosNoElemento.set(el, { ...feitosNoElemento.get(el), [a]: novo });
      el.setAttribute(a, novo);
    }
  }
  function arvore(raiz) {
    if (raiz.nodeType === 3) return texto(raiz);
    if (raiz.nodeType !== 1) return;
    atributos(raiz);
    const passo = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = passo.nextNode(); n; n = passo.nextNode()) if (n.nodeType === 3) texto(n); else atributos(n);
  }

  const versao = document.currentScript?.src.split('?v=')[1] || '';
  let guardado = null;
  try { guardado = JSON.parse(localStorage.getItem('dgr_i18n') || 'null'); } catch { }
  if (guardado?.idioma === IDIOMA) montar(guardado.pt, guardado.lista);
  const ligar = () => {
    arvore(document.body);
    new MutationObserver((lista) => {
      for (const m of lista) {
        if (m.type === 'childList') m.addedNodes.forEach(arvore);
        else if (m.type === 'characterData') texto(m.target);
        else atributos(m.target);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
  };
  if (document.body) ligar(); else document.addEventListener('DOMContentLoaded', ligar);
  // as listas novas valem na hora e ficam guardadas para a próxima abertura já nascer traduzida
  Promise.all(['pt', IDIOMA].map(c => fetch(`i18n/${c}.json?v=${versao}`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })))
    .then(([pt, lista]) => {
      montar(pt, lista);
      try { localStorage.setItem('dgr_i18n', JSON.stringify({ idioma: IDIOMA, pt, lista })); } catch { }
      arvore(document.body);
    }).catch(e => console.warn('[idioma]', e.message));
})();
