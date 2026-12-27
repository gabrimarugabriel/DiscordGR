// Tela de entrada: login por ID, criação de conta, recuperação e troca de senha vencida.
const authState = { regMode: 'fixed', recMode: 'fixed', expMode: 'temp', ticket: null, remember: true, guardando: false }; // guardando: número e códigos na tela, ainda não salvos

function showAuthForm(name) {
  ['login', 'register', 'recover', 'expired'].forEach(n => $(`#form-${n}`).classList.toggle('hidden', n !== name));
  if (name !== 'login') $('#login-totp-field')?.classList.add('hidden');
  $('#auth-credentials').classList.add('hidden');
  $$('.auth-erro').forEach(e => { e.textContent = ''; });
  const f = $(`#form-${name} input`);
  if (f) setTimeout(() => f.focus(), 20);
  if (name !== 'recover' || f.value) return;
  f.value = $('#login-id').value.trim().match(/^#?(\d+)$/)?.[1] || lastUsedId();
  if (f.value) setTimeout(() => $('#rec-code').focus(), 30);
}

// O erro aparece junto do botão que a pessoa acabou de apertar, não no canto da tela.
function erroNoForm(form, texto) { $('.auth-erro', form).textContent = texto || 'Não foi possível entrar.'; }

function showAuth() {
  document.documentElement.classList.remove('abrindo');
  $('#auth').classList.remove('hidden');
  $('#app').classList.add('hidden');
  showAuthForm('login');
  oferecerRestauracao();
  mostrarAjudaNaEntrada();
  const idInput = $('#login-id');
  if (idInput && !idInput.value) idInput.value = lastUsedId();
  if (idInput?.value) setTimeout(() => $('#login-password')?.focus(), 30);
  mostrarLinkNaEntrada();
}

// Quem chega por um convite vê de onde ele veio; sem conta neste aparelho, já cai em Criar conta.
// trocar: false só atualiza o convite, sem mexer no formulário que está aberto
async function mostrarLinkNaEntrada({ trocar = true } = {}) {
  const link = linkRecebido(), box = $('#auth-link');
  if (!link || !box) return;
  if (trocar && !lastUsedId()) showAuthForm('register');
  const r = link.convite ? await rpc('invite:info', { code: link.convite }, { silent: true }) : null;
  box.innerHTML = r?.ok ? `<p class="small">Convite</p>${conviteHtml(r)}` : link.amigo ? `<p>A conta <b data-nt>#${esc(link.amigo)}</b> quer conversar com você. Entre ou crie sua conta para adicionar.</p>` : `<p>${esc(['timeout', 'Sem conexão.'].includes(r?.error) ? 'Você tem um convite. Entre ou crie sua conta para usar.' : r?.error)}</p>`;
  box.classList.remove('hidden');
}

function saveToken(token, remember = true) {
  S.token = token;
  safeRemove('dgr_token');
  sessionStorage.removeItem('dgr_token');
  (remember ? localStorage : sessionStorage).setItem('dgr_token', token);
  appShell?.saveSession?.({ token: remember ? token : '' });
}

// lembra o último ID usado para já vir preenchido na tela de entrada
function rememberLastId(id) {
  if (!id) return;
  try { safeSet('dgr_last_id', String(id)); } catch {}
  appShell?.saveSession?.({ lastId: String(id) });
}
function lastUsedId() {
  try { return safeGet('dgr_last_id') || appShell?.savedSession?.lastId || ''; } catch { return ''; }
}

function clearToken() {
  S.token = '';
  safeRemove('dgr_token');
  sessionStorage.removeItem('dgr_token');
  appShell?.saveSession?.({ token: '' });
}

// garante conexão com o endereço digitado antes de mandar o formulário
function ensureConnected() {
  const url = SERVED_BY_SERVER ? location.origin : ($('#server-url').value.trim() || DEFAULT_URL).replace(/\/+$/, '');
  const mesmo = S.socket && S.serverUrl === url && !S.authTerminated;
  if (mesmo && S.socket.connected) return Promise.resolve(true);
  if (!mesmo) connect(url);
  else if (S.socket.io._readyState !== 'opening') religarAgora(); // uma tentativa em andamento continua
  const sock = S.socket;
  return new Promise((resolve) => {
    const fim = (ligou) => { clearTimeout(t); sock.off('connect', pronto); resolve(ligou); };
    const pronto = () => fim(true);
    // o servidor parado pode levar quase um minuto para acordar
    const t = setTimeout(() => { toast('O servidor não respondeu. Tente de novo em um minuto.', 'error'); fim(false); }, 30000);
    sock.once('connect', pronto);
  });
}

function bindSegmented(id, key, onChange) {
  $$(`#${id} .seg`).forEach(b => b.onclick = () => {
    $$(`#${id} .seg`).forEach(x => x.classList.toggle('active', x === b));
    authState[key] = b.dataset.mode;
    onChange?.(b.dataset.mode);
  });
}

function passwordScore(pw) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/[0-9]/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}

function setBusy(form, busy) {
  const b = form.querySelector('button[type=submit]');
  if (b) { b.disabled = busy; b.classList.toggle('loading', busy); }
}

// Exibe ID, senha temporária e códigos de recuperação (uma única vez)
function showCredentials({ id, tempPassword, passwordExpiresAt, recoveryCodes, title, intro, onContinue }) {
  // a partir daqui nada recarrega nem troca esta tela: ela aparece uma vez só
  authState.guardando = true;
  rememberLastId(id);
  $('#auth-idioma').classList.add('hidden');
  ['login', 'register', 'recover', 'expired'].forEach(n => $(`#form-${n}`).classList.add('hidden'));
  const box = $('#auth-credentials');
  box.classList.remove('hidden');
  const fileText = [
    'NiteGR — guarde este arquivo em um lugar seguro',
    `Servidor: ${S.serverUrl}`,
    `Número da conta: #${id}`,
    tempPassword ? `Senha temporária: ${tempPassword} (vence em ${new Date(passwordExpiresAt).toLocaleDateString(LOCAL)})` : '',
    recoveryCodes?.length ? '\nCódigos de recuperação (cada um funciona uma vez):\n' + recoveryCodes.join('\n') : ''
  ].filter(Boolean).join('\n');
  box.innerHTML = `
    <h1>${esc(title || 'Sua conta está pronta')}</h1>
    <p class="muted">${esc(intro || 'Guarde estas informações. Elas não serão mostradas de novo.')}</p>
    <div class="id-card">
      <span class="id-label">Seu número</span>
      <span class="id-number">#${esc(id)}</span>
      <button class="btn sm" type="button" id="cred-copy-id">${icon('copy', 15)} Copiar</button>
    </div>
    ${tempPassword ? `<div class="secret-row"><div><span class="muted small">Senha temporária · vence ${esc(fmtRelative(passwordExpiresAt))}</span><code class="secret">${esc(tempPassword)}</code></div><button class="btn sm" type="button" id="cred-copy-pw">${icon('copy', 15)}</button></div>` : ''}
    ${recoveryCodes?.length ? `<div class="codes"><span class="muted small">Códigos de recuperação — usados no "Esqueci a senha"</span><div class="code-grid">${recoveryCodes.map(c => `<code>${esc(c)}</code>`).join('')}</div></div>` : ''}
    <div class="row gap wrap">
      <button class="btn" type="button" id="cred-copy-all">${icon('copy', 16)} Copiar tudo</button>
      <button class="btn" type="button" id="cred-download">${icon('download', 16)} Baixar .txt</button>
    </div>
    <label class="check"><input type="checkbox" id="cred-ok" /> Já guardei tudo em um lugar seguro</label>
    <button class="btn primary wide" type="button" id="cred-continue" disabled>Continuar</button>`;
  $('#cred-copy-id').onclick = () => copyText(`#${id}`, 'Número copiado.');
  if (tempPassword) $('#cred-copy-pw').onclick = () => copyText(tempPassword, 'Senha copiada.');
  $('#cred-copy-all').onclick = () => copyText(fileText, 'Tudo copiado. Cole nas suas notas e guarde.');
  $('#cred-download').onclick = () => baixarTexto(`nitegr-conta-${id}.txt`, fileText, 'Sua conta está pronta');
  $('#cred-ok').onchange = (e) => { $('#cred-continue').disabled = !e.target.checked; };
  $('#cred-continue').onclick = () => {
    authState.guardando = false;
    $('#auth-idioma').classList.remove('hidden');
    onContinue();
  };
}
window.addEventListener('beforeunload', (e) => { if (authState.guardando) e.preventDefault(); });

// tela de banimento (o servidor recusa o login enquanto o ban durar)
function showBanScreen(ban) {
  $('#ban-screen')?.remove();
  const el = document.createElement('div');
  el.id = 'ban-screen';
  el.className = 'ban-screen';
  el.innerHTML = `<div class="ban-card">${icon('gavel', 34)}<h1>Acesso bloqueado</h1><p>${esc(ban.message || 'Você foi banido do NiteGR.')}</p>
    <p class="muted small">${ban.auto ? 'Este banimento foi aplicado pela moderação automática. Se foi um engano, peça uma revisão.' : 'Se acha que foi um engano, peça uma revisão.'}</p>
    <button class="btn primary" id="ban-revisao">Pedir revisão</button>
    ${codigosDeAjuda().length ? '<button class="btn" id="ban-resposta">Ver resposta da equipe</button>' : ''}
    <button class="btn" id="ban-leave">Voltar para a tela de entrada</button></div>`;
  document.body.appendChild(el);
  $('#ban-revisao').onclick = () => pedirAjuda({ kind: 'banimento' });
  if ($('#ban-resposta')) $('#ban-resposta').onclick = () => verAjuda();
  $('#ban-leave').onclick = () => { clearToken(); location.reload(); };
}

let resumeInFlight = false, resumeRetry = null, resumeBackoff = 1000;

// Só erros que claramente matam a sessão devem deslogar. Rate limit, timeout e erro
// interno são transitórios: deslogar por causa deles era o pior bug de reconexão.
function isSessionError(msg) {
  return /sessão|sessao|expirou|encerrad|revogad|conta|banid|token|conexão já está|conexao ja esta/i.test(String(msg || ''));
}

async function resumeSession() {
  if (!S.token) return showAuth();
  if (resumeInFlight) return;
  resumeInFlight = true;
  let res;
  try {
    res = await rpc('auth:resume', { token: S.token, perfis: 'aos-poucos' }, { silent: true });
  } catch (e) {
    res = { ok: false, error: String(e && e.message || e) };
  } finally {
    resumeInFlight = false;
  }
  if (res.banned) return showBanScreen(res.banned);
  if (!res.ok) {
    const msg = String(res.error || 'sem resposta');
    if (isSessionError(msg)) {
      clearTimeout(resumeRetry);
      clearToken();
      if (S.ready) {
        // os dados da conta que saiu não podem continuar atrás da tela de entrada
        S.authTerminated = true;
        chat.drafts = {}; saveDrafts();
        try { sessionStorage.setItem('dgr_saida', msg); } catch {}
        return location.reload();
      }
      showAuth(); toast(msg, 'error');
      return;
    }
    showConnBanner('O servidor está demorando para responder. Tentando de novo…');
    clearTimeout(resumeRetry);
    resumeRetry = setTimeout(() => {
      if (S.token && !S.authTerminated && S.socket?.connected) resumeSession();
    }, resumeBackoff);
    resumeBackoff = Math.min(5000, Math.round(resumeBackoff * 1.7));
    return;
  }
  clearTimeout(resumeRetry);
  resumeBackoff = 1000;
  bootApp(res);
  flushOutbox();
}

// Só no aplicativo: guarda outro endereço e reabre nele. Vazio volta para o servidor padrão.
async function changeServer(address) {
  let url = String(address || '').trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = (/^(localhost|127\.|10\.|192\.168\.)/.test(url) ? 'http://' : 'https://') + url;
  if (url) { try { url = new URL(url).origin; } catch { return toast('Esse endereço não é válido.', 'error'); } }
  if (url && url === String(appShell.serverUrl || '').replace(/\/+$/, '')) return;
  if (await confirmDialog('Trocar de servidor', url ? `O app vai abrir conectado em ${url}.` : 'O app vai voltar para o servidor padrão.', { ok: 'Trocar' })) appShell.setServerUrl(url);
  else if ($('#server-url')) $('#server-url').value = S.serverUrl;
}

function initAuth() {
  $('#server-url').value = S.serverUrl;
  // No navegador o endereço é o da própria página. No app dá para trocar de servidor.
  if (SERVED_BY_SERVER && !appShell?.setServerUrl) $('.server-url').classList.add('hidden');
  if (appShell?.setServerUrl) $('#server-url').addEventListener('change', (e) => changeServer(e.target.value));
  $$('[data-auth-go]').forEach(b => b.onclick = () => showAuthForm(b.dataset.authGo));
  $$('[data-ajuda]').forEach(b => b.onclick = () => pedirAjuda());
  $('#ver-ajuda').onclick = () => verAjuda();
  $$('[data-toggle-pw]').forEach(b => b.onclick = () => {
    const inp = $('#' + b.dataset.togglePw);
    inp.type = inp.type === 'password' ? 'text' : 'password';
    b.innerHTML = icon(inp.type === 'password' ? 'eye' : 'eye-off', 18);
  });

  // quase todo mundo escolhe a própria senha; a gerada pelo app fica a um clique
  $('#reg-troca').onclick = () => {
    const temp = authState.regMode !== 'temp';
    authState.regMode = temp ? 'temp' : 'fixed';
    $('#reg-pw-field').classList.toggle('hidden', temp);
    $('#reg-temp-note').classList.toggle('hidden', !temp);
    $('#reg-troca').textContent = temp ? 'Quero escolher a minha senha' : 'Prefiro uma senha criada pelo app';
  };
  bindSegmented('rec-mode', 'recMode', (m) => $('#rec-pw-field').classList.toggle('hidden', m === 'temp'));
  bindSegmented('exp-mode', 'expMode', (m) => $('#exp-pw-field').classList.toggle('hidden', m === 'temp'));

  $('#reg-password').oninput = (e) => {
    const sc = passwordScore(e.target.value);
    const m = $('#reg-meter');
    m.style.width = `${(sc / 4) * 100}%`;
    m.dataset.score = sc;
    $('#reg-hint').textContent = ['Mínimo de 8 caracteres, com letras e números.', 'Fraca', 'Razoável', 'Boa', 'Forte'][sc];
  };

  // estes dois formulários também mostram o erro junto do botão
  for (const f of [$('#form-recover'), $('#form-expired')]) if (!$('.auth-erro', f)) $('button[type=submit]', f).insertAdjacentHTML('beforebegin', '<p class="auth-erro" role="alert"></p>');
  $('#rec-id').autocomplete = 'username';

  // Entrar
  $('#form-login').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    $('.auth-erro', form).textContent = '';
    setBusy(form, true);
    if (!(await ensureConnected())) return setBusy(form, false);
    authState.remember = $('#login-remember').checked;
    const field2fa = $('#login-totp-field');
    const code2fa = field2fa.classList.contains('hidden') ? '' : $('#login-totp').value.trim();
    const res = await rpc('auth:login', { id: $('#login-id').value, password: $('#login-password').value, totp: code2fa }, { silent: true });
    setBusy(form, false);
    if (res.banned) return showBanScreen(res.banned);
    if (res.needsTotp) {
      field2fa.classList.remove('hidden');
      $('#login-totp').value = '';
      erroNoForm(form, res.error);
      $('#login-totp').focus();
      return;
    }
    if (!res.ok) return erroNoForm(form, textoDoErro(res));
    if (res.passwordExpired) { authState.ticket = res.ticket; return showAuthForm('expired'); }
    saveToken(res.token, authState.remember);
    $('#login-password').value = '';
    resumeSession();
  };

  // Criar conta
  $('#form-register').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    $('.auth-erro', form).textContent = '';
    setBusy(form, true);
    if (!(await ensureConnected())) return setBusy(form, false);
    const res = await rpc('auth:register', { displayName: $('#reg-name').value, passwordMode: authState.regMode, password: $('#reg-password').value }, { silent: true });
    setBusy(form, false);
    if (res.banned) return showBanScreen(res.banned);
    if (!res.ok) return erroNoForm(form, textoDoErro(res));
    $('#reg-password').value = '';
    showCredentials({
      ...res,
      intro: res.isCreator ? 'Você é o #1: o criador do NiteGR, dono do servidor principal e com GR vitalício. Guarde estas informações.' : undefined,
      onContinue: () => { saveToken(res.token, true); resumeSession(); }
    });
  };

  // Recuperar
  $('#form-recover').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    $('.auth-erro', form).textContent = '';
    setBusy(form, true);
    if (!(await ensureConnected())) return setBusy(form, false);
    const res = await rpc('auth:recover', { id: $('#rec-id').value, code: $('#rec-code').value, mode: authState.recMode, newPassword: $('#rec-password').value }, { silent: true });
    setBusy(form, false);
    if (res.banned) return showBanScreen(res.banned);
    if (!res.ok) return erroNoForm(form, textoDoErro(res));
    $('#rec-password').value = '';
    const go = () => { saveToken(res.token, true); resumeSession(); };
    if (res.tempPassword) showCredentials({ ...res, title: 'Senha trocada', intro: `Você ainda tem ${res.codesLeft} código(s) de recuperação. Todas as outras sessões foram desconectadas.`, onContinue: go });
    else { toast(`Senha trocada. Restam ${res.codesLeft} código(s) de recuperação.`); go(); }
  };

  // Senha temporária vencida
  $('#form-expired').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    $('.auth-erro', form).textContent = '';
    setBusy(form, true);
    if (!(await ensureConnected())) return setBusy(form, false);
    const res = await rpc('auth:change-expired', { ticket: authState.ticket, mode: authState.expMode, newPassword: $('#exp-password').value }, { silent: true });
    setBusy(form, false);
    if (res.banned) return showBanScreen(res.banned);
    if (/expirou/.test(res.error || '')) { showAuthForm('login'); return erroNoForm($('#form-login'), res.error); }
    if (!res.ok) return erroNoForm(form, textoDoErro(res));
    const go = () => { saveToken(res.token, authState.remember); resumeSession(); };
    if (res.tempPassword) showCredentials({ ...res, title: 'Nova senha temporária', intro: 'Guarde a nova senha. Ela vale por 7 dias.', onContinue: go });
    else go();
  };

  // a sessão acabou com o app aberto e a página recarregou: diz por quê
  try {
    const saida = sessionStorage.getItem('dgr_saida');
    sessionStorage.removeItem('dgr_saida');
    if (saida) toast(saida, 'error');
  } catch {}
}
