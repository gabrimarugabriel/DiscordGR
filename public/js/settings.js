// Configurações do usuário: perfil, segurança, voz, aparência e notificações.
let settingsModal = null;
const settingsDraft = { avatar: undefined, banner: undefined };

const SETTINGS_TABS = [
  ['profile', 'Perfil', 'user'],
  ['security', 'Conta e segurança', 'shield-check'],
  ['privacy', 'Privacidade', 'lock'],
  ['voice', 'Voz e vídeo', 'headphones'],
  ['appearance', 'Aparência', 'palette'],
  ['notifications', 'Notificações', 'bell'],
  ['keys', 'Atalhos', 'keyboard']
];

function openSettings(tab = 'profile') {
  settingsDraft.avatar = undefined;
  settingsDraft.banner = undefined;
  settingsModal?.close();
  settingsModal = openModal({
    size: 'full', cls: 'settings',
    body: `<div class="settings-layout">
      <nav class="settings-nav">
        <div class="settings-user">${avatarHtml(S.me.id, 36)}<div><b>${esc(S.me.displayName)}</b><small>#${esc(S.me.id)}</small></div></div>
        ${SETTINGS_TABS.map(([k, l, ic]) => `<button class="settings-tab" data-stab="${k}">${icon(ic, 17)}<span>${l}</span></button>`).join('')}
        <div class="menu-sep"></div>
        <button class="settings-tab danger" id="st-logout">${icon('log-out', 17)}<span>Sair da conta</span></button>
        <p class="muted small settings-ver">Zênite GR 1.0.0 — Beta release</p>
      </nav>
      <section class="settings-content" id="settings-content"></section>
      <button class="ghost-icon settings-close" data-close title="Fechar (Esc)">${icon('x', 22)}</button>
    </div>`,
    onClose: () => { settingsModal = null; stopMicTest(); }
  });
  settingsModal.el.querySelectorAll('[data-stab]').forEach(b => b.onclick = () => showSettingsTab(b.dataset.stab));
  settingsModal.el.querySelector('#st-logout').onclick = logout;
  showSettingsTab(tab);
}

async function logout() {
  if (!(await confirmDialog('Sair da conta', 'Você vai precisar do seu ID e da senha para entrar de novo.', { ok: 'Sair', danger: true }))) return;
  leaveVoice({ silent: true });
  await rpc('auth:logout', {}, { silent: true, timeout: 2000 });
  clearToken();
  location.reload();
}

function showSettingsTab(tab) {
  if (!settingsModal) return;
  stopMicTest();
  settingsModal.el.querySelectorAll('[data-stab]').forEach(b => b.classList.toggle('active', b.dataset.stab === tab));
  const box = settingsModal.el.querySelector('#settings-content');
  const renderers = { profile: settingsProfile, security: settingsSecurity, privacy: settingsPrivacy, voice: settingsVoice, appearance: settingsAppearance, notifications: settingsNotifications, keys: settingsKeys };
  box.innerHTML = '';
  renderers[tab](box);
  hydrateIcons(box);
}

// ---------------- perfil ----------------
function settingsProfile(box) {
  const me = S.me;
  const isPlus = !!(S.shop?.grTiers?.[me.grInfo.tier]?.customTheme ?? (me.limits?.customTheme || me.grInfo.tier === 'plus'));
  const colors = me.profileColors || ['#8b7cf6', '#ff9f7a'];
  box.innerHTML = `<h2>Perfil</h2>
    <div class="profile-editor">
      <div class="pe-form">
        <div class="row gap">
          <button class="btn" id="pe-avatar">${icon('image', 16)} Trocar avatar</button>
          <button class="btn" id="pe-banner">${icon('image', 16)} Trocar banner</button>
          <button class="link small" id="pe-clear">Remover imagens</button>
        </div>
        <p class="muted small">${me.limits.animatedAvatar ? 'Com GR você pode usar GIF animado (até 2,5 MB).' : 'GIF animado é um benefício do GR.'}</p>
        <label class="field"><span>Nome de exibição</span><input id="pe-name" maxlength="32" value="${esc(me.displayName)}" /></label>
        <label class="field"><span>Sobre mim</span><textarea id="pe-about" rows="3" maxlength="190">${esc(me.about || '')}</textarea><small class="muted" id="pe-about-count">${(me.about || '').length}/190</small></label>
        <div class="row gap wrap">
          <label class="field grow"><span>Status</span><select id="pe-status">${['online', 'idle', 'dnd', 'invisible'].map(s => `<option value="${s}" ${me.status === s ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}</select></label>
          <label class="field grow"><span>Jogando</span><input id="pe-game" list="pe-games" maxlength="40" value="${esc(me.richPresence?.game || '')}" placeholder="Nenhum" /><datalist id="pe-games">${S.games.map(g => `<option value="${esc(g)}">`).join('')}</datalist></label>
        </div>
        <label class="field"><span>Status personalizado</span><input id="pe-custom" maxlength="60" value="${esc(me.customStatus || '')}" placeholder="O que você está fazendo?" /></label>
        <div class="field ${isPlus ? '' : 'locked'}"><span>Cores do cartão ${isPlus ? '' : '<em class="gr-chip">GR</em>'}</span>
          <div class="row gap"><input type="color" id="pe-c1" value="${esc(colors[0])}" ${isPlus ? '' : 'disabled'} /><input type="color" id="pe-c2" value="${esc(colors[1])}" ${isPlus ? '' : 'disabled'} />
          ${isPlus ? `<label class="check"><input type="checkbox" id="pe-colors-on" ${me.profileColors ? 'checked' : ''} /> Usar cores próprias</label>` : '<button class="link small" data-act="gr">Conhecer o GR</button>'}</div></div>
        <div class="row gap end"><button class="btn primary" id="pe-save">Salvar alterações</button></div>
      </div>
      <div class="pe-preview"><span class="muted small">Prévia</span><div id="pe-card"></div>
        <button class="link small" data-act="shop">${icon('shopping-bag', 14)} Molduras, temas e efeitos na Loja</button></div>
    </div>`;
  const draw = () => {
    const p = { ...S.me, displayName: $('#pe-name').value || S.me.displayName, about: $('#pe-about').value, customStatus: $('#pe-custom').value, richPresence: $('#pe-game').value ? { game: $('#pe-game').value } : null };
    if (settingsDraft.avatar !== undefined) p.avatar = settingsDraft.avatar;
    if (settingsDraft.banner !== undefined) p.banner = settingsDraft.banner;
    if (isPlus) p.profileColors = $('#pe-colors-on')?.checked ? [$('#pe-c1').value, $('#pe-c2').value] : null;
    $('#pe-card').innerHTML = profileCardHtml(p, { preview: true });
  };
  ['pe-name', 'pe-about', 'pe-custom', 'pe-game', 'pe-c1', 'pe-c2', 'pe-colors-on'].forEach(id => { const el = $('#' + id); if (el) el.oninput = el.onchange = () => { draw(); if (id === 'pe-about') $('#pe-about-count').textContent = `${el.value.length}/190`; }; });
  $('#pe-avatar').onclick = async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    try { settingsDraft.avatar = await readImage(f, { maxW: 256, maxH: 256, keepGif: me.limits.animatedAvatar }); draw(); } catch (e) { toast(e.message, 'error'); }
  };
  $('#pe-banner').onclick = async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    try { settingsDraft.banner = await readImage(f, { maxW: 680, maxH: 240, keepGif: me.limits.animatedAvatar }); draw(); } catch (e) { toast(e.message, 'error'); }
  };
  $('#pe-clear').onclick = () => { settingsDraft.avatar = ''; settingsDraft.banner = ''; draw(); };
  $('#pe-save').onclick = async () => {
    const payload = {
      displayName: $('#pe-name').value, about: $('#pe-about').value, status: $('#pe-status').value,
      customStatus: $('#pe-custom').value, richPresence: { game: $('#pe-game').value }
    };
    if (settingsDraft.avatar !== undefined) payload.avatar = settingsDraft.avatar;
    if (settingsDraft.banner !== undefined) payload.banner = settingsDraft.banner;
    if (isPlus) payload.profileColors = $('#pe-colors-on').checked ? [$('#pe-c1').value, $('#pe-c2').value] : null;
    const res = await rpc('profile:update', payload);
    if (res.ok) { toast('Perfil salvo.'); settingsDraft.avatar = undefined; settingsDraft.banner = undefined; }
  };
  draw();
}

// ---------------- segurança ----------------
function settingsSecurity(box) {
  const me = S.me;
  const pw = me.password;
  box.innerHTML = `<h2>Conta e segurança</h2>
    <div class="card-row">
      <div class="id-card compact"><span class="id-label">Seu ID</span><span class="id-number">#${esc(me.id)}</span><button class="btn sm" id="sec-copy">${icon('copy', 15)} Copiar</button></div>
      ${me.legacyUsername ? `<p class="muted small">Conta migrada do antigo @${esc(me.legacyUsername)}. Você ainda pode entrar com esse nome, mas use o ID daqui pra frente.</p>` : ''}
    </div>
    <section class="set-sec">
      <h3>Senha</h3>
      <p class="muted">${pw.mode === 'temp' ? `Você usa uma <b>senha temporária</b>, que vence ${esc(fmtRelative(pw.expiresAt))} (${new Date(pw.expiresAt).toLocaleDateString('pt-BR')}). Quando vencer, você escolhe outra ao entrar.` : 'Você usa uma <b>senha fixa</b>, que não expira.'}</p>
      <div class="pw-change">
        <label class="field"><span>Senha atual</span><input type="password" id="sec-current" autocomplete="current-password" /></label>
        <div class="segmented" id="sec-mode">
          <button type="button" class="seg active" data-mode="fixed"><strong>Fixa</strong><small>Eu escolho, não expira</small></button>
          <button type="button" class="seg" data-mode="temp"><strong>Temporária</strong><small>Gerada, troca a cada 7 dias</small></button>
        </div>
        <label class="field" id="sec-new-field"><span>Senha nova</span><input type="password" id="sec-new" autocomplete="new-password" /><small class="muted">Mínimo de 8 caracteres com letras e números. Não pode repetir senhas antigas.</small></label>
        <label class="check"><input type="checkbox" id="sec-logout-others" checked /> Desconectar os outros aparelhos</label>
        <div class="row end"><button class="btn primary" id="sec-change">Trocar senha</button></div>
      </div>
    </section>
    <section class="set-sec">
      <h3>Códigos de recuperação</h3>
      <p class="muted">Servem para entrar se você esquecer a senha. Restam <b>${me.recoveryCodesLeft}</b> de 8. Gerar novos invalida os antigos.</p>
      <div class="row gap"><input type="password" id="sec-codes-pw" placeholder="Senha atual" autocomplete="current-password" /><button class="btn" id="sec-codes">${icon('lock', 16)} Gerar novos códigos</button></div>
      <div id="sec-codes-out"></div>
    </section>
    <section class="set-sec">
      <div class="row between"><h3>Verificação em duas etapas</h3><span class="muted small">${me.totpEnabled ? 'Ativada' : 'Desativada'}</span></div>
      <p class="muted">${me.totpEnabled ? `Restam <b>${me.totpCodesLeft}</b> códigos de recuperação 2FA. Eles entram no lugar do código do app se você perder o celular.` : 'Exige um código do seu celular além da senha. Funciona com Google Authenticator, Aegis, Authy ou 1Password.'}</p>
      <div class="row gap">
        ${me.totpEnabled
          ? `<input type="password" id="totp-pw" placeholder="Senha atual" autocomplete="current-password" /><input id="totp-code" inputmode="text" maxlength="20" placeholder="Código 2FA" /><button class="btn" id="totp-newcodes">Novos códigos</button><button class="btn danger" id="totp-off">Desativar</button>`
          : `<button class="btn primary" id="totp-start">${icon('lock', 16)} Ativar 2FA</button>`}
      </div>
    </section>
    <section class="set-sec">
      <div class="row between"><h3>Aparelhos conectados</h3><button class="btn sm danger" id="sec-revoke-all">Desconectar todos os outros</button></div>
      <div id="sec-sessions" class="sessions"><p class="muted small">Carregando…</p></div>
    </section>`;
  let mode = 'fixed';
  $('#sec-copy').onclick = () => copyText(`#${me.id}`, 'ID copiado.');
  $$('#sec-mode .seg').forEach(b => b.onclick = () => { mode = b.dataset.mode; $$('#sec-mode .seg').forEach(x => x.classList.toggle('active', x === b)); $('#sec-new-field').classList.toggle('hidden', mode === 'temp'); });
  $('#sec-change').onclick = async () => {
    const res = await rpc('security:change-password', { current: $('#sec-current').value, mode, newPassword: $('#sec-new').value, logoutOthers: $('#sec-logout-others').checked });
    if (!res.ok) return;
    $('#sec-current').value = ''; $('#sec-new').value = '';
    if (res.tempPassword) {
      openModal({ title: 'Nova senha temporária', size: 'sm', body: `<p class="muted">Guarde agora. Ela vale até ${new Date(res.passwordExpiresAt).toLocaleDateString('pt-BR')}.</p><div class="secret-row"><code class="secret">${esc(res.tempPassword)}</code><button class="btn sm" id="tp-copy">${icon('copy', 15)}</button></div>`, onMount: (m) => m.el.querySelector('#tp-copy').onclick = () => copyText(res.tempPassword, 'Senha copiada.'), actions: [{ label: 'Guardei', kind: 'primary' }] });
    } else toast('Senha trocada.');
    showSettingsTab('security');
  };
  $('#sec-codes').onclick = async () => {
    const res = await rpc('security:recovery-codes', { current: $('#sec-codes-pw').value });
    if (!res.ok) return;
    $('#sec-codes-pw').value = '';
    $('#sec-codes-out').innerHTML = `<div class="codes"><div class="code-grid">${res.codes.map(c => `<code>${esc(c)}</code>`).join('')}</div><button class="btn sm" id="sec-codes-dl">${icon('download', 15)} Baixar .txt</button></div>`;
    $('#sec-codes-dl').onclick = () => download(`zenite-codigos-${me.id}.txt`, `Zênite GR — códigos de recuperação da conta #${me.id}\n\n${res.codes.join('\n')}`);
  };
  if (me.totpEnabled) {
    $('#totp-newcodes').onclick = async () => {
      const res = await rpc('security:totp-codes', { password: $('#totp-pw').value, code: $('#totp-code').value });
      if (!res.ok) return;
      $('#totp-pw').value = ''; $('#totp-code').value = '';
      showTotpCodes(res.codes);
    };
    $('#totp-off').onclick = async () => {
      if (!await confirmDialog('Desativar 2FA', 'Sua conta ficará protegida somente pela senha.', { ok: 'Desativar', danger: true })) return;
      const res = await rpc('security:totp-disable', { password: $('#totp-pw').value, code: $('#totp-code').value });
      if (!res.ok) return;
      toast(res.text); showSettingsTab('security');
    };
  } else $('#totp-start').onclick = async () => {
    const res = await rpc('security:totp-start');
    if (!res.ok) return;
    openModal({
      title: 'Ativar verificação em duas etapas', size: 'sm', dismissable: false,
      body: `<p class="muted">Escaneie o código com o app de autenticação, ou digite a chave manualmente.</p>
        <div class="secret-row"><code class="secret">${esc(res.secret)}</code><button class="btn sm" id="totp-copy">${icon('copy', 15)}</button></div>
        <p class="muted small">Link para apps que importam: <code>${esc(res.uri)}</code></p>
        <label class="field"><span>Código de 6 dígitos do app</span><input id="totp-verify" inputmode="numeric" maxlength="6" placeholder="000000" /></label>`,
      onMount: (m) => { m.el.querySelector('#totp-copy').onclick = () => copyText(res.secret, 'Chave copiada.'); },
      actions: [
        { label: 'Cancelar' },
        { label: 'Ativar', kind: 'primary', fn: async (m) => {
          const r = await rpc('security:totp-enable', { code: m.el.querySelector('#totp-verify').value.trim() });
          if (!r.ok) return false;
          showTotpCodes(r.codes);
          showSettingsTab('security');
        } }
      ]
    });
  };
  $('#sec-revoke-all').onclick = async () => {
    if (await confirmDialog('Desconectar aparelhos', 'Todos os outros aparelhos vão precisar entrar de novo.', { ok: 'Desconectar', danger: true })) { await rpc('security:revoke', { id: 'all' }); loadSessions(); }
  };
  loadSessions();
}

function showTotpCodes(codes) {
  openModal({
    title: 'Códigos de recuperação 2FA', size: 'sm', dismissable: false,
    body: `<p class="muted">Guarde estes códigos em lugar seguro. Cada um funciona uma vez, no lugar do código do app.</p>
      <div class="codes"><div class="code-grid">${codes.map(c => `<code>${esc(c)}</code>`).join('')}</div>
      <button class="btn sm" id="totp-dl">${icon('download', 15)} Baixar .txt</button></div>`,
    onMount: (m) => m.el.querySelector('#totp-dl').onclick = () => download(`zenite-2fa-${S.me.id}.txt`, `Zênite GR — códigos 2FA da conta #${S.me.id}\n\n${codes.join('\n')}`),
    actions: [{ label: 'Guardei', kind: 'primary' }]
  });
}

async function loadSessions() {
  const res = await rpc('security:sessions', {}, { silent: true });
  const box = $('#sec-sessions');
  if (!box || !res.ok) return;
  box.innerHTML = res.sessions.map(s => {
    const desktop = /Electron/i.test(s.device);
    const mobile = /Mobile|Android|iPhone/i.test(s.device);
    const name = desktop ? 'App Zênite GR' : /Edg\//.test(s.device) ? 'Edge' : /Chrome/.test(s.device) ? 'Chrome' : /Firefox/.test(s.device) ? 'Firefox' : 'Navegador';
    return `<div class="session">${icon(mobile ? 'smartphone' : 'laptop', 22)}<div><b>${esc(name)}${s.current ? ' <span class="gr-chip">este aparelho</span>' : ''}</b><small class="muted">Último acesso ${esc(fmtStamp(s.lastSeen))} · ${esc(String(s.ip || '').replace('::ffff:', ''))}</small></div>${s.current ? '' : `<button class="ghost-icon" data-revoke="${esc(s.id)}" title="Desconectar">${icon('x', 18)}</button>`}</div>`;
  }).join('');
  box.querySelectorAll('[data-revoke]').forEach(b => b.onclick = async () => { await rpc('security:revoke', { id: b.dataset.revoke }); loadSessions(); });
}

// ---------------- privacidade ----------------
function settingsPrivacy(box) {
  const fr = S.me.settings?.friendRequests || 'everyone';
  box.innerHTML = `<h2>Privacidade</h2>
    <section class="set-sec"><h3>Quem pode te mandar pedido de amizade</h3>
      <div class="radio-list">
        ${[['everyone', 'Qualquer pessoa com seu ID'], ['mutual', 'Só quem está em um servidor em comum'], ['none', 'Ninguém']].map(([v, l]) => `<label class="radio"><input type="radio" name="pv-fr" value="${v}" ${fr === v ? 'checked' : ''} /> ${l}</label>`).join('')}
      </div></section>
    <section class="set-sec"><h3>Bloqueados</h3><p class="muted">Você bloqueou ${S.me.blocked.length} pessoa(s). <button class="link" id="pv-blocked">Ver lista</button></p></section>`;
  $$('input[name=pv-fr]').forEach(r => r.onchange = () => rpc('profile:update', { friendRequests: r.value }).then(x => x.ok && toast('Preferência salva.')));
  $('#pv-blocked').onclick = () => { settingsModal?.close(); goHome('blocked'); };
}

// ---------------- voz ----------------
let micTest = null;
function stopMicTest() {
  if (!micTest) return;
  cancelAnimationFrame(micTest.raf);
  if (micTest.an) { try { micTest.source?.disconnect(); micTest.an.disconnect(); micTest.silent.disconnect(); } catch {} }
  micTest.stream.getTracks().forEach(t => t.stop());
  micTest = null;
}

async function settingsVoice(box) {
  const eqOn = safeGet('dgr_eq_on') === '1';
  const bands = safeArray('dgr_eq', [0, 0, 0, 0, 0]);
  box.innerHTML = `<h2>Voz e vídeo</h2>
    <div class="grid-2">
      <label class="field"><span>Microfone</span><select id="v-mic"><option>Carregando…</option></select></label>
      <label class="field"><span>Saída de áudio</span><select id="v-spk"><option>Carregando…</option></select></label>
    </div>
    <section class="set-sec"><h3>Teste do microfone</h3>
      <div class="row gap"><button class="btn" id="v-test">${icon('mic', 16)} Testar</button><div class="meter big"><i id="v-level"></i></div></div>
      <p class="muted small">Fale normalmente. A barra deve se mexer; o som não volta para você.</p>
      <div id="v-mic-diag" class="muted small">Clique em Testar para ver o diagnóstico do microfone.</div></section>
    <section class="set-sec">
      <label class="switch-row"><span><b>Supressão de ruído</b><small class="muted">Reduz teclado, ventilador e barulho de fundo.</small></span><input type="checkbox" class="switch" id="v-ns" ${voice.noiseSuppression ? 'checked' : ''} /></label>
      <label class="switch-row"><span><b>Apertar para falar</b><small class="muted">Seu microfone só abre enquanto você segura a tecla (${esc(keyLabel(voice.keys.ptt))}).</small></span><input type="checkbox" class="switch" id="v-ptt" ${voice.ptt ? 'checked' : ''} /></label>
    </section>
    <section class="set-sec"><h3>Volume geral <b id="v-master-lbl">${Math.round(audioEngine.masterVolume * 100)}%</b></h3><input type="range" id="v-master" min="0" max="200" value="${Math.round(audioEngine.masterVolume * 100)}" /></section>
    <section class="set-sec"><div class="row between"><h3>Equalizador</h3><label class="switch-row inline"><input type="checkbox" class="switch" id="v-eq" ${eqOn ? 'checked' : ''} /></label></div>
      <div class="chips">${[['flat', 'Padrão'], ['bass', 'Graves'], ['voice', 'Voz clara'], ['fps', 'Passos (FPS)']].map(([k, l]) => `<button class="chip" data-eq="${k}">${l}</button>`).join('')}</div>
      <div class="eq">${['60 Hz', '230 Hz', '910 Hz', '3,6 kHz', '14 kHz'].map((l, i) => `<label><input type="range" class="eq-band" min="-12" max="12" value="${bands[i]}" orient="vertical" /><span>${l}</span></label>`).join('')}</div></section>
    <section class="set-sec"><h3>Radar de áudio 3D</h3><p class="muted small">No modo 3D, arraste as pessoas para escolher de onde a voz delas vem.</p><canvas id="v-radar" width="260" height="260" class="radar"></canvas></section>`;
  // dispositivos
  try {
    if (!voice.localStream) { const tmp = await navigator.mediaDevices.getUserMedia({ audio: true }); tmp.getTracks().forEach(t => t.stop()); }
  } catch {}
  const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const fill = (sel, kind, saved, fallback) => {
    const list = devs.filter(d => d.kind === kind);
    sel.innerHTML = list.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === saved ? 'selected' : ''}>${esc(d.label || `${fallback} ${i + 1}`)}</option>`).join('') || `<option value="">Padrão do sistema</option>`;
  };
  if (!$('#v-mic')) return;
  fill($('#v-mic'), 'audioinput', safeGet('dgr_mic'), 'Microfone');
  fill($('#v-spk'), 'audiooutput', safeGet('dgr_speaker'), 'Saída');
  $('#v-mic').onchange = (e) => { switchMic(e.target.value); toast('Microfone trocado.'); };
  $('#v-spk').onchange = (e) => { safeSet('dgr_speaker', e.target.value); audioEngine.setOutputDevice(e.target.value); toast('Saída de áudio trocada.'); };
  $('#v-ns').onchange = (e) => { setNoiseSuppression(e.target.checked); renderVoicePanel(); };
  $('#v-ptt').onchange = (e) => { voice.ptt = e.target.checked; safeSet('dgr_ptt', voice.ptt ? '1' : '0'); applyMicEnabled(); };
  $('#v-master').oninput = (e) => { $('#v-master-lbl').textContent = e.target.value + '%'; audioEngine.setMasterVolume(e.target.value / 100); };
  const syncEq = () => {
    const vals = $$('.eq-band').map(i => Number(i.value));
    const on = $('#v-eq').checked;
    safeJsonSet('dgr_eq', vals);
    safeSet('dgr_eq_on', on ? '1' : '0');
    audioEngine.setEqualizer(on, vals);
  };
  $('#v-eq').onchange = syncEq;
  $$('.eq-band').forEach(i => i.oninput = syncEq);
  const presets = { flat: [0, 0, 0, 0, 0], bass: [9, 6, 0, -2, 1], voice: [-4, 2, 7, 5, 2], fps: [-3, 1, 4, 8, 6] };
  $$('[data-eq]').forEach(b => b.onclick = () => { $$('.eq-band').forEach((inp, i) => { inp.value = presets[b.dataset.eq][i]; }); $('#v-eq').checked = true; syncEq(); });
  const micDiag = (text) => { const d = $('#v-mic-diag'); if (d) d.textContent = text; };
  $('#v-test').onclick = async () => {
    if (micTest) {
      stopMicTest();
      $('#v-test').innerHTML = `${icon('mic', 16)} Testar`;
      $('#v-level').style.width = '0';
      micDiag('Teste encerrado.');
      return;
    }
    micDiag('Pedindo acesso ao microfone…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia(micConstraints());
      audioEngine.ensureContext();
      const an = audioEngine.ctx.createAnalyser();
      an.fftSize = 512;
      // Mantém o analisador no grafo até o destino, mas com ganho zero: mede sem devolver som.
      const silent = audioEngine.ctx.createGain();
      silent.gain.value = 0;
      const source = audioEngine.ctx.createMediaStreamSource(stream);
      source.connect(an);
      an.connect(silent);
      silent.connect(audioEngine.ctx.destination);
      const buf = new Float32Array(512);
      const track = stream.getAudioTracks()[0];
      const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const wanted = micConstraints().audio.deviceId?.ideal;
      const dev = devs.find(d => d.kind === 'audioinput' && d.deviceId === (track.getSettings().deviceId || wanted));
      const label = dev?.label || track.label || 'microfone padrão';
      micTest = { stream, an, silent, source, raf: 0, label, track, start: Date.now(), peak: 0, warned: false };
      const loop = () => {
        if (!micTest) return;
        const lv = audioEngine.level(an, buf);
        micTest.peak = Math.max(micTest.peak, lv);
        const el = $('#v-level');
        if (el) el.style.width = Math.min(100, Math.sqrt(lv) * 180) + '%';
        const secs = Math.floor((Date.now() - micTest.start) / 1000);
        const flags = [];
        if (!track.enabled) flags.push('FAIXA DESATIVADA');
        if (track.muted) flags.push('FAIXA SILENCIADA');
        if (audioEngine.ctx.state !== 'running') flags.push('ÁUDIO ' + audioEngine.ctx.state.toUpperCase());
        let text = `${label} · ${track.enabled ? 'ativo' : 'desativado'} · nível ${(lv * 100).toFixed(1)}% · pico ${(micTest.peak * 100).toFixed(1)}% · ${secs}s`;
        if (flags.length) text += ' · ' + flags.join(' · ');
        if (micTest.peak < 0.005 && secs >= 3 && !micTest.warned) {
          micTest.warned = true;
          text += ' — sem captura: confira o volume do microfone no Windows e se outro app está usando-o.';
        }
        micDiag(text);
        micTest.raf = requestAnimationFrame(loop);
      };
      loop();
      $('#v-test').innerHTML = `${icon('square', 16)} Parar`;
    } catch (e) {
      micDiag('Falha ao abrir: ' + (e?.name || 'erro') + (e?.message ? ' — ' + e.message : '') + '. Verifique a permissão de microfone do app no Windows.');
      toast('Não foi possível acessar o microfone.', 'error');
    }
  };
  drawRadar();
}

function drawRadar() {
  const c = $('#v-radar');
  if (!c) return;
  const g = c.getContext('2d');
  const W = c.width, mid = W / 2, R = W / 2 - 14;
  const css = getComputedStyle(document.documentElement);
  const line = css.getPropertyValue('--line').trim() || '#333', accent = css.getPropertyValue('--accent').trim() || '#8b7cf6', text = css.getPropertyValue('--text').trim() || '#fff';
  const peers = Array.from(audioEngine.peerNodes.values());
  const draw = () => {
    g.clearRect(0, 0, W, W);
    g.strokeStyle = line;
    [0.33, 0.66, 1].forEach(f => { g.beginPath(); g.arc(mid, mid, R * f, 0, Math.PI * 2); g.stroke(); });
    g.fillStyle = accent; g.beginPath(); g.arc(mid, mid, 7, 0, Math.PI * 2); g.fill();
    g.fillStyle = text; g.font = '11px Inter, sans-serif'; g.textAlign = 'center'; g.fillText('Você', mid, mid + 22);
    if (!peers.length) { g.fillStyle = text; g.globalAlpha = 0.6; g.fillText('Entre em uma call para posicionar as vozes', mid, 20); g.globalAlpha = 1; }
    for (const n of peers) {
      const p = audioEngine.radarPositions.get(n.uid) || { x: 0, y: -0.5 };
      const x = mid + p.x * R, y = mid + p.y * R;
      g.fillStyle = tintFor(n.uid); g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill();
      g.fillStyle = text; g.fillText(prof(n.uid).displayName.slice(0, 12), x, y - 14);
    }
  };
  let dragging = null;
  const pos = (e) => { const r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (W / r.height) }; };
  c.onmousedown = (e) => {
    const m = pos(e);
    for (const n of peers) { const p = audioEngine.radarPositions.get(n.uid) || { x: 0, y: -0.5 }; if (Math.hypot(m.x - (mid + p.x * R), m.y - (mid + p.y * R)) < 16) dragging = n.uid; }
  };
  c.onmousemove = (e) => {
    if (!dragging) return;
    const m = pos(e);
    audioEngine.setRadarPosition(dragging, Math.max(-1, Math.min(1, (m.x - mid) / R)), Math.max(-1, Math.min(1, (m.y - mid) / R)));
    draw();
  };
  window.addEventListener('mouseup', () => { dragging = null; }, { once: false });
  draw();
}

// ---------------- aparência ----------------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  const b = $('#ap-install');
  if (b) b.classList.remove('hidden');
});

function settingsAppearance(box) {
  const theme = safeGet('dgr_theme') || 'dark';
  const density = safeGet('dgr_density') || 'cozy';
  const scale = safeGet('dgr_font_scale') || '1';
  box.innerHTML = `<h2>Aparência</h2>
    <section class="set-sec"><h3>Tema</h3>
      <div class="theme-pick">${[['dark', 'Grafite'], ['midnight', 'Meia-noite'], ['light', 'Claro']].map(([k, l]) => `<button class="theme-opt ${theme === k ? 'active' : ''}" data-theme-opt="${k}"><span class="tp tp-${k}"><i></i><i></i><i></i></span>${l}</button>`).join('')}</div></section>
    <section class="set-sec"><h3>Densidade das mensagens</h3>
      <div class="segmented" id="ap-density">${[['cozy', 'Confortável', 'Avatares e espaço'], ['compact', 'Compacta', 'Mais mensagens na tela']].map(([k, l, d]) => `<button class="seg ${density === k ? 'active' : ''}" data-v="${k}"><strong>${l}</strong><small>${d}</small></button>`).join('')}</div></section>
    <section class="set-sec"><h3>Tamanho do texto <b id="ap-scale-lbl">${Math.round(scale * 100)}%</b></h3><input type="range" id="ap-scale" min="0.85" max="1.25" step="0.05" value="${scale}" /></section>
    <section class="set-sec"><h3>Instalar o Zênite GR</h3>
      <p class="muted small">No celular, use o menu do navegador → “Adicionar à tela inicial” ou “Instalar aplicativo”. Assim ele abre em tela cheia, com ícone próprio.</p>
      <button class="btn sm hidden" id="ap-install">${icon('download', 15)} Instalar agora</button>
    </section>`;
  $$('[data-theme-opt]').forEach(b => b.onclick = () => { safeSet('dgr_theme', b.dataset.themeOpt); applyAppearance(); showSettingsTab('appearance'); });
  $$('#ap-density .seg').forEach(b => b.onclick = () => { safeSet('dgr_density', b.dataset.v); applyAppearance(); showSettingsTab('appearance'); });
  $('#ap-scale').oninput = (e) => { safeSet('dgr_font_scale', e.target.value); $('#ap-scale-lbl').textContent = Math.round(e.target.value * 100) + '%'; applyAppearance(); };
  const ib = $('#ap-install');
  if (installPrompt) ib.classList.remove('hidden');
  ib.onclick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    ib.classList.add('hidden');
  };
}

// ---------------- notificações ----------------
function settingsNotifications(box) {
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  box.innerHTML = `<h2>Notificações</h2>
    <section class="set-sec">
      <label class="switch-row"><span><b>Avisos na área de trabalho</b><small class="muted">Quando alguém te menciona ou manda DM com o app em segundo plano.</small></span>
        ${perm === 'granted' ? '<span class="gr-chip">ativado</span>' : perm === 'unsupported' ? '<span class="muted small">indisponível</span>' : '<button class="btn sm" id="nt-ask">Permitir</button>'}</label>
      <p class="muted small">No modo "Não perturbe" nenhum som ou aviso é exibido.</p>
    </section>`;
  const ask = $('#nt-ask');
  if (ask) ask.onclick = () => Notification.requestPermission().then(() => showSettingsTab('notifications'));
}

// ---------------- atalhos ----------------
function keyLabel(code) { return String(code || '').replace(/^Key/, '').replace(/^Digit/, ''); }
function settingsKeys(box) {
  box.innerHTML = `<h2>Atalhos</h2>
    <div class="keys">
      ${[['ptt', 'Apertar para falar', ''], ['mute', 'Silenciar microfone', 'Ctrl + '], ['deafen', 'Desativar áudio', 'Ctrl + ']].map(([k, l, pre]) => `<div class="key-row"><span>${l}</span><button class="kbd-btn" data-key="${k}">${pre}${esc(keyLabel(voice.keys[k]))}</button></div>`).join('')}
      <div class="key-row"><span>Trocar de conversa rápido</span><kbd>Ctrl + K</kbd></div>
      <div class="key-row"><span>Editar sua última mensagem</span><kbd>↑</kbd></div>
      <div class="key-row"><span>Nova linha na mensagem</span><kbd>Shift + Enter</kbd></div>
      <div class="key-row"><span>Apagar sem confirmar</span><kbd>Shift + clique em Apagar</kbd></div>
    </div>
    <p class="muted small">Clique em um atalho e aperte a nova tecla.</p>`;
  $$('[data-key]').forEach(b => b.onclick = () => {
    b.textContent = 'Aperte uma tecla…';
    const handler = (e) => {
      e.preventDefault();
      voice.keys[b.dataset.key] = e.code;
      safeJsonSet('dgr_keys', voice.keys);
      window.removeEventListener('keydown', handler, true);
      showSettingsTab('keys');
    };
    window.addEventListener('keydown', handler, true);
  });
}
