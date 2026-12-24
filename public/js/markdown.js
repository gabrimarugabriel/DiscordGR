// Markdown seguro do NiteGR.
// Correção: a versão antiga não escapava aspas, permitindo injetar HTML/JS por links e nomes.
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url) {
  return /^https?:\/\/[^\s"'<>]+$/i.test(url) ? url : null;
}

function renderMarkdown(rawText, ctx = {}) {
  if (!rawText) return '';
  const figurinha = figurinhaDe(rawText);
  if (figurinha) return figurinhaHtml(figurinha);
  const profiles = ctx.profiles || {};
  const channels = ctx.channels || [];
  const placeholders = [];
  const hold = (html) => `\u0000${placeholders.push(html) - 1}\u0000`;
  // \u0000 marca os trechos guardados: vindo de fora, faria o laço do final nunca acabar
  let text = escapeHtml(String(rawText).replace(/\u0000/g, ''));

  // blocos de código ```lang ... ```
  text = text.replace(/```([a-z0-9+#-]*)\n?([\s\S]*?)```/gi, (_, lang, code) =>
    hold(`<div class="code-block"><div class="code-head"><span>${lang || 'código'}</span><button class="code-copy" data-copy-code>Copiar</button></div><pre><code>${code.replace(/^\n+|\n+$/g, '')}</code></pre></div>`));
  // código inline
  text = text.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code class="inline-code">${c}</code>`));

  // links mascarados e URLs soltas
  text = text.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => {
    const u = safeUrl(url.replace(/&amp;/g, '&'));
    return u ? hold(`<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" class="md-link">${label}</a>`) : m;
  });
  text = text.replace(/https?:\/\/[^\s<\u0000]+[^\s<.,;:!?)\u0000]/g, (url) => {
    const raw = url.replace(/&amp;/g, '&').replace(/&#39;|&quot;/g, '');
    const u = safeUrl(raw);
    return u ? hold(`<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" class="md-link">${url}</a>`) : url;
  });

  // menções <@ID>, @everyone/@here e canais <#id>
  text = text.replace(/&lt;@(\d{1,9})&gt;/g, (_, id) => {
    const p = profiles[id];
    if (!p) ctx.pedir?.(id);
    const cls = id === ctx.myId ? 'mention me' : 'mention';
    return hold(`<span class="${cls}" data-user="${id}">@${escapeHtml(p ? p.displayName : 'usuário #' + id)}</span>`);
  });
  text = text.replace(/(^|[^\w])@(everyone|here)\b/g, (_, pre, w) => pre + hold(`<span class="mention all">@${w}</span>`));
  text = text.replace(/&lt;#([a-z0-9-]{3,60})&gt;/gi, (m, id) => {
    const ch = channels.find(c => c.id === id);
    return ch ? hold(`<span class="channel-ref" data-channel="${escapeHtml(id)}">#${escapeHtml(ch.name)}</span>`) : m;
  });

  // títulos e citações (início de linha)
  text = text.replace(/^### (.+)$/gm, '<span class="md-h3">$1</span>');
  text = text.replace(/^## (.+)$/gm, '<span class="md-h2">$1</span>');
  text = text.replace(/^# (.+)$/gm, '<span class="md-h1">$1</span>');
  text = text.replace(/^&gt; (.+)$/gm, '<span class="md-quote">$1</span>');
  text = text.replace(/^-# (.+)$/gm, '<span class="md-sub">$1</span>');

  // ênfases
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__(.+?)__/g, '<u>$1</u>');
  text = text.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
  text = text.replace(/\|\|(.+?)\|\|/g, '<span class="spoiler" data-spoiler>$1</span>');

  text = text.replace(/\n/g, '<br>');
  // restaura (aninhado: placeholders podem conter placeholders)
  let prev;
  do { prev = text; text = text.replace(/\u0000(\d+)\u0000/g, (_, i) => placeholders[Number(i)]); } while (text !== prev);
  return text;
}

// Mensagem só com emojis aparece maior
function isEmojiOnly(raw) {
  const t = String(raw || '').trim();
  if (!t || t.length > 24) return false;
  return /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(t) && /\p{Extended_Pictographic}/u.test(t);
}

// Carregar uma imagem de outro site mostra o endereço IP de quem lê para o dono do site. Com a opção
// desligada em Privacidade, a imagem (ou o vídeo) só é pedida quando a pessoa toca.
const deForaLiberados = new Set();
function seguraDeFora(url) {
  if (S.me?.settings?.imagensDeFora !== false || deForaLiberados.has(url)) return false;
  try { return new URL(url).origin !== new URL(S.serverUrl || location.href, location.href).origin; } catch { return true; }
}
function botaoDeFora(url, texto) {
  let site = '';
  try { site = new URL(url).hostname; } catch {}
  return `<button type="button" class="embed-fora" data-de-fora="${escapeHtml(url)}">${icon('image', 18)}<span><b>${texto}</b><small data-nt>${escapeHtml(site)}</small></span></button>`;
}

function extractEmbeds(rawText) {
  if (!rawText) return '';
  let html = '';
  const yt = rawText.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  const video = yt && `https://www.youtube.com/embed/${yt[1]}`;
  if (yt) html += seguraDeFora(video) ? botaoDeFora(video, 'Toque para carregar o vídeo') : `<div class="embed"><iframe src="${video}" title="YouTube" loading="lazy" frameborder="0" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
  const img = rawText.match(/https?:\/\/[^\s"'<>]+\.(?:png|jpe?g|gif|webp)(?:\?[^\s"'<>]*)?/i);
  if (img && safeUrl(img[0])) html += seguraDeFora(img[0]) ? botaoDeFora(img[0], 'Toque para carregar a imagem') : `<div class="embed"><img src="${escapeHtml(img[0])}" class="embed-img" alt="" loading="lazy" decoding="async" data-zoom /></div>`;
  return html;
}
