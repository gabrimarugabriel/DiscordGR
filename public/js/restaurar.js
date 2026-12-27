// Backup do dono: baixar (com ou sem os anexos), lembrar de baixar e restaurar.
// A restauração abre pelo painel ADM ou, com o servidor ainda sem contas, pela tela de entrada.

// ---------- baixar ----------
// No iPhone o app não tem pasta de downloads: o arquivo sai pela folha de compartilhar. O celular Android usa
// as mesmas telas (classe iphone), mas lá o navegador baixa normalmente.
const aparelhoDaApple = () => /iPhone|iPad|iPod/.test(`${navigator.userAgent} ${navigator.platform}`);
function entregarArquivo(blob, nome, titulo = 'Backup pronto') {
  const file = new File([blob], nome, { type: blob.type || 'application/octet-stream' });
  if (document.documentElement.classList.contains('iphone') && aparelhoDaApple() && navigator.canShare?.({ files: [file] })) {
    return new Promise((resolve) => {
      let guardou = false;
      openModal({
        title: titulo, size: 'sm',
        body: '<p class="muted">Toque em Guardar arquivo e escolha Salvar em Arquivos.</p>',
        actions: [{ label: 'Agora não' }, {
          label: 'Guardar arquivo', kind: 'primary',
          fn: async () => { try { await navigator.share({ files: [file] }); guardou = true; } catch { return false; } }
        }],
        onClose: () => resolve(guardou)
      });
    });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return Promise.resolve(true);
}

// arquivo de texto feito na hora (códigos, número e senha)
async function baixarTexto(nome, texto, titulo) {
  if (semDownload()) return download(nome, texto); // mostra o texto para copiar
  if (await entregarArquivo(new Blob([texto], { type: 'text/plain;charset=utf-8' }), nome, titulo)) toast('Arquivo salvo. Guarde em um lugar seguro.', 'ok');
}

async function baixarBackup(botao, completo = false) {
  if (semDownload()) { avisoSemDownload(S.serverUrl); return false; }
  if (botao) botao.disabled = true;
  try {
    const r = await fetch(`${S.serverUrl}/api/admin/backup${completo ? '?completo=1' : ''}`, { headers: { Authorization: `Bearer ${S.token}` }, cache: 'no-store' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não foi possível baixar o backup.');
    const cd = r.headers.get('content-disposition') || '';
    const nome = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/i) || [])[1] || (cd.match(/filename="?([^";]+)"?/i) || [])[1] || `nitegr-backup-${Date.now()}.db`);
    const fora = Number(r.headers.get('x-nitegr-anexos-fora')) || 0;
    if (!(await entregarArquivo(await r.blob(), nome))) return false;
    $('#lembrete-backup')?.remove();
    toast('Backup baixado. Guarde o arquivo em um lugar seguro.', 'ok');
    if (fora) toast(`${fora} arquivos ficaram de fora porque o backup chegou ao tamanho máximo.`, 'error');
    return true;
  } catch (e) {
    toast(e.message === 'Failed to fetch' || e.name === 'TypeError' ? 'O download parou no meio. Tente de novo.' : e.message, 'error');
    return false;
  } finally { if (botao) botao.disabled = false; }
}

// ---------- avisos ----------
function haQuantoTempo(ts) {
  const h = Math.floor((Date.now() - ts) / 3600000);
  if (h < 1) return 'O último backup foi baixado há menos de uma hora.';
  if (h === 1) return 'O último backup foi baixado há 1 hora.';
  if (h < 48) return `O último backup foi baixado há ${h} horas.`;
  return `O último backup foi baixado há ${Math.floor(h / 24)} dias.`;
}

// cartão "Banco de dados" do painel
function avisoDeBackup(d) {
  const c = d.cofre;
  if (c) return `<div class="note backup-aviso ${c.falhando ? 'atrasado' : 'guardado'}">${icon(c.falhando ? 'triangle-alert' : 'shield-check', 16)}<div>
    <b>${c.falhando ? 'O cofre não está respondendo' : 'Cofre ligado'}</b>
    <p>${c.falhando ? 'As últimas mudanças ainda não foram guardadas fora do servidor. O NiteGR continua tentando sozinho.' : 'Tudo é guardado fora do servidor em segundos. Atualizar ou reiniciar não apaga nada.'}</p>
    <p>${(c.bytes / 1048576).toLocaleString(LOCAL, { maximumFractionDigits: 1 })} MB · ${fmtNum(c.arquivos)} arquivos</p></div></div>`;
  const tempo = d.baixadoEm ? haQuantoTempo(d.baixadoEm) : 'Nenhum backup foi baixado ainda.';
  if (!d.ephemeral) return `<p class="muted small">${tempo}</p>`;
  const atrasado = !d.baixadoEm || Date.now() - d.baixadoEm > 86400000;
  return `<div class="note backup-aviso ${atrasado ? 'atrasado' : ''}">${icon('triangle-alert', 16)}<div>
    <b>Este servidor não guarda nada para sempre</b>
    <p>O plano grátis da hospedagem apaga o disco toda vez que o servidor reinicia ou é atualizado. Contas, mensagens e fotos somem. O que salva você é o backup baixado.</p>
    <p>${tempo}</p></div></div>`;
}

// faixa discreta no topo, só para o dono; fechar deixa quieto por 24 horas
function lembrarBackup(info) {
  $('#lembrete-backup')?.remove();
  if (!info || Date.now() - Number(safeGet('dgr_lembrete_backup') || 0) < 86400000) return;
  const el = document.createElement('div');
  el.id = 'lembrete-backup';
  el.className = 'announce-bar';
  el.innerHTML = `${icon('hard-drive', 16)}<span>${info.baixadoEm ? haQuantoTempo(info.baixadoEm) : 'Nenhum backup foi baixado ainda.'}</span><button class="btn sm primary" data-baixar>Baixar agora</button><button class="ghost-icon xs" data-fechar title="Fechar" aria-label="Fechar">${icon('x', 14)}</button>`;
  $('.main').prepend(el);
  el.querySelector('[data-baixar]').onclick = (e) => baixarBackup(e.currentTarget, true);
  el.querySelector('[data-fechar]').onclick = () => { safeSet('dgr_lembrete_backup', String(Date.now())); el.remove(); };
}

// ---------- restaurar ----------
// tela de entrada: só aparece enquanto o servidor não tem nenhuma conta
async function oferecerRestauracao() {
  let vazio = false, chave = false;
  try { ({ vazio, chave } = await (await fetch(`${S.serverUrl}/api/restaurar`, { cache: 'no-store' })).json()); } catch { /* servidor antigo ou fora do ar */ }
  $('#restaurar-entrada')?.remove();
  if (!vazio || S.ready) return;
  const el = document.createElement('div');
  el.id = 'restaurar-entrada';
  el.className = 'note';
  el.innerHTML = `${icon('hard-drive', 16)}<div><b>Este servidor está vazio</b><p>Se você é o dono e tem um backup, restaure antes de criar uma conta.</p><button type="button" class="btn sm">${icon('undo-2', 15)} Restaurar backup</button></div>`;
  $('#form-login').before(el);
  el.querySelector('button').onclick = () => abrirRestauracao({ vazio: true, chave });
}

function enviarBackup(file, aoAndar) {
  return new Promise((resolve) => {
    // fetch não informa o andamento do envio
    const x = new XMLHttpRequest();
    x.open('POST', `${S.serverUrl}/api/restaurar/enviar`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    if (S.token) x.setRequestHeader('Authorization', `Bearer ${S.token}`);
    x.upload.onprogress = (e) => { if (e.lengthComputable) aoAndar(Math.round(e.loaded / e.total * 100)); };
    x.onload = () => { try { resolve(JSON.parse(x.responseText)); } catch { resolve({ error: 'O servidor não aceitou o arquivo. Ele pode ser grande demais.' }); } };
    x.onerror = x.ontimeout = () => resolve({ error: 'O envio parou no meio. Tente de novo.' });
    x.send(file);
  });
}

function abrirRestauracao({ vazio = false, chave = false } = {}) {
  let ticket = '', ciente = false, ocupado = false, feito = false;
  const m = openModal({ title: 'Restaurar backup', size: 'sm', dismissable: false, body: '<div class="restaurar"></div>' });
  const caixa = m.el.querySelector('.restaurar');
  const fechar = () => { if (!ocupado) m.close(); };
  const erro = (texto) => `<p class="err-text small" role="alert">${esc(texto)}</p>`;

  function escolher(aviso = '') {
    caixa.innerHTML = `<p class="muted">Escolha o arquivo que você baixou no painel ADM. Ele termina em .db ou .tar.</p>
      ${aviso ? erro(aviso) : ''}
      <div class="row end gap"><button class="btn" data-nao>Cancelar</button><button class="btn primary" data-arquivo>${icon('file', 16)} Escolher arquivo</button></div>`;
    caixa.querySelector('[data-nao]').onclick = fechar;
    caixa.querySelector('[data-arquivo]').onclick = async () => { const f = await pickFile(''); if (f) enviar(f); };
  }

  async function enviar(file) {
    ocupado = true;
    caixa.innerHTML = `<p class="muted" data-fase>Enviando o arquivo…</p><progress max="100" value="0"></progress>`;
    const res = await enviarBackup(file, (p) => {
      caixa.querySelector('progress').value = p;
      if (p === 100) caixa.querySelector('[data-fase]').textContent = 'Conferindo o arquivo…';
    });
    ocupado = false;
    if (!res.ticket) return escolher(res.error || 'O servidor não aceitou o arquivo.');
    ticket = res.ticket;
    conferir(res.resumo);
  }

  const quadro = (r) => `<div class="kv compact">
      <span>Contas</span><b>${fmtNum(r.contas)}</b>
      <span>Servidores</span><b>${fmtNum(r.servidores)}</b>
      <span>Mensagens</span><b>${fmtNum(r.mensagens)}</b>`;

  function conferir(r) {
    caixa.innerHTML = `<p class="muted">O arquivo está inteiro. Isto é o que vai voltar:</p>
      ${quadro(r)}
        <span>Fotos e anexos</span><b>${fmtNum(r.anexosNoArquivo)}</b>
        <span>Conta #1</span><b data-nt>${esc(r.dono)}</b>
        ${r.ultimaAtividade ? `<span>Última atividade</span><b>${esc(fmtStamp(r.ultimaAtividade))}</b>` : ''}
      </div>
      ${r.anexosNoBanco > r.anexosNoArquivo ? '<p class="muted small">Este backup não tem todas as fotos e anexos. As que faltam só aparecem se ainda estiverem no servidor.</p>' : ''}
      ${r.ignoradas ? `<p class="muted small">${fmtNum(r.ignoradas)} registros estavam ilegíveis e vão ficar de fora.</p>` : ''}
      ${vazio ? '' : '<p class="note small">O que aconteceu depois deste backup sai do ar. Todo mundo que está online vai ser reconectado.</p>'}
      <form><label class="field"><span>${vazio ? 'Senha da conta #1' : 'Sua senha atual'}</span><input type="password" autocomplete="current-password" name="senha" required /></label>
      ${chave ? '<label class="field"><span>Chave do dono</span><input type="password" autocomplete="off" name="chave" required /></label>' : ''}
      <div data-erro></div>
      <div class="row end gap"><button type="button" class="btn" data-nao>Cancelar</button><button class="btn primary" type="submit">Restaurar</button></div></form>`;
    caixa.querySelector('[data-nao]').onclick = fechar;
    const form = caixa.querySelector('form');
    setTimeout(() => form.querySelector('input').focus(), 30);
    form.onsubmit = (e) => { e.preventDefault(); aplicar(form); };
  }

  async function aplicar(form) {
    const senha = form.elements.senha.value, botao = form.querySelector('[type=submit]');
    ocupado = botao.disabled = true;
    botao.classList.add('loading');
    S.pendingRpc++; // segura o recarregamento automático até o resultado aparecer na tela
    let res;
    try {
      const r = await fetch(`${S.serverUrl}/api/restaurar/aplicar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
        body: JSON.stringify({ ticket, senha, ciente, chave: form.elements.chave?.value })
      });
      res = await r.json();
    } catch { res = { error: 'A conexão caiu durante a restauração. Recarregue a página para ver como ficou.' }; }
    ocupado = botao.disabled = false;
    botao.classList.remove('loading');
    if (res.ok) return pronto(res, senha);
    S.pendingRpc = Math.max(0, S.pendingRpc - 1);
    if (/expirou/.test(res.error || '')) return escolher(res.error);
    if (res.outraSenha) { ciente = true; botao.textContent = 'Restaurar mesmo assim'; }
    caixa.querySelector('[data-erro]').innerHTML = erro(res.error || 'Não deu para restaurar.');
  }

  function pronto(res, senha) {
    if (feito) return;
    feito = true;
    safeSet('dgr_last_id', '1');
    caixa.innerHTML = `<p>Tudo de volta.</p>
      ${quadro(res)}<span>Fotos e anexos</span><b>${fmtNum(res.anexos)}</b></div>
      ${res.mesmaSenha ? '' : '<p class="note small">Entre com a senha que a conta #1 tinha no dia do backup.</p>'}
      <div class="row end"><button class="btn primary" data-entrar>Continuar</button></div>`;
    caixa.querySelector('[data-entrar]').onclick = async (e) => {
      e.currentTarget.disabled = true;
      // com a senha certa em mãos dá para entrar direto; com duas etapas, a tela de entrada pede o código
      if (res.mesmaSenha && await ensureConnected()) {
        const r = await rpc('auth:login', { id: '1', password: senha }, { silent: true });
        if (r.ok && r.token) saveToken(r.token, true);
      }
      location.reload();
    };
  }
  escolher();
}
