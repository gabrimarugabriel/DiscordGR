function escapeHtml(str) {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderMarkdown(rawText, profiles = {}, onChannelClickName = '') {
  if (!rawText) return '';
  let text = escapeHtml(rawText);

  // Blocos de código ```lang ... ```
  const codeBlocks = [];
  text = text.replace(/```(\w+)?\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<div class="code-block-wrap"><div class="code-block-head"><span>${lang || 'código'}</span><button class="copy-code-btn" onclick="copyCodeBlock(this)">Copiar</button></div><pre><code>${code.trim()}</code></pre></div>`);
    return `__CODE_BLOCK_${idx}__`;
  });

  // Código inline `...`
  text = text.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');

  // Títulos #, ##, ###
  text = text.replace(/^### (.+)$/gm, '<h4 class="md-h3">$1</h4>');
  text = text.replace(/^## (.+)$/gm, '<h3 class="md-h2">$1</h3>');
  text = text.replace(/^# (.+)$/gm, '<h2 class="md-h1">$1</h2>');

  // Citações >>> e >
  text = text.replace(/^&gt;&gt;&gt; ([\s\S]+)$/gm, '<blockquote class="md-quote">$1</blockquote>');
  text = text.replace(/^&gt; (.+)$/gm, '<blockquote class="md-quote">$1</blockquote>');

  // Formatações
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*(.+?)\*/g, '<em>$1</em>');
  text = text.replace(/__(.+?)__/g, '<u>$1</u>');
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');

  // Spoiler ||texto||
  text = text.replace(/\|\|(.+?)\|\|/g, '<span class="md-spoiler" onclick="this.classList.add(\'revealed\')">$1</span>');

  // Links mascarados [texto](url) e URLs soltas
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" class="md-link">$1</a>');
  text = text.replace(/(^|[^"'>])(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" class="md-link">$2</a>');

  // Menções @everyone, @here e @usuario
  text = text.replace(/(@everyone|@here)/g, '<span class="mention-tag global">$1</span>');
  text = text.replace(/@([a-zA-Z0-9_.-]+)/g, (full, uname) => {
    const label = profiles[uname]?.displayName || uname;
    return `<span class="mention-tag" onclick="openViewProfile('${uname}')">@${label}</span>`;
  });

  // Referência de canais #nome
  text = text.replace(/(^|\s)#([a-zA-Z0-9_-]+)/g, '$1<span class="channel-tag">#$2</span>');

  // Restaura blocos de código
  codeBlocks.forEach((html, i) => { text = text.replace(`__CODE_BLOCK_${i}__`, html); });
  return text.replace(/\n/g, '<br>');
}

function extractEmbeds(rawText) {
  if (!rawText) return '';
  let html = '';
  const ytMatch = rawText.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (ytMatch) {
    html += `<div class="embed-card"><div class="embed-title">▶ YouTube Preview</div><iframe width="360" height="202" src="https://www.youtube.com/embed/${ytMatch[1]}" frameborder="0" allowfullscreen></iframe></div>`;
  }
  const imgMatch = rawText.match(/(https?:\/\/[^\s]+\.(?:png|jpg|jpeg|gif|webp))/i);
  if (imgMatch) {
    html += `<div class="embed-card"><img src="${imgMatch[1]}" class="embed-img" /></div>`;
  }
  return html;
}

window.copyCodeBlock = function(btn) {
  const code = btn.closest('.code-block-wrap').querySelector('code').innerText;
  navigator.clipboard.writeText(code);
  btn.textContent = 'Copiado!';
  setTimeout(() => (btn.textContent = 'Copiar'), 1500);
};
