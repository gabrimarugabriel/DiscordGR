// Configurações do usuário: perfil, segurança, voz, aparência e notificações.
let settingsModal = null;
// O que foi mudado no perfil e ainda não foi salvo. Fica guardado ao trocar de aba e ao fechar a janela.
const settingsDraft = { avatar: undefined, banner: undefined, texto: null };

const SETTINGS_TABS = [
  ['profile', 'Perfil', 'user'],
  ['security', 'Conta e segurança', 'shield-check'],
  ['privacy', 'Privacidade', 'lock'],
  ['voice', 'Voz e vídeo', 'headphones'],
  ['appearance', 'Aparência', 'palette'],
  ['notifications', 'Notificações', 'bell'],
  ['keys', 'Atalhos', 'keyboard'],
  ['about', 'Sobre', 'info']
];

// O que cada aba tem dentro, para a busca. O texto é o mesmo que aparece na tela.
const AJUSTES = [
  ['profile', 'Trocar avatar', 'foto imagem'], ['profile', 'Trocar banner', 'capa'], ['profile', 'Nome de exibição', 'apelido'], ['profile', 'Sobre mim', 'bio'], ['profile', 'Status personalizado', ''], ['profile', 'Cores do cartão', ''], ['profile', 'Jogando', 'jogo'],
  ['security', 'Senha', 'trocar mudar alterar password'], ['security', 'Códigos de recuperação', 'esqueci'], ['security', 'Verificação em duas etapas', '2fa totp'], ['security', 'Aparelhos conectados', 'sessões sair'], ['security', 'Levar meus dados', 'baixar exportar cópia lgpd'], ['security', 'Apagar minha conta', 'excluir deletar encerrar lgpd'],
  ['privacy', 'Quem pode te mandar mensagem', 'estranho conversa particular dm'], ['privacy', 'Quem pode te mandar pedido de amizade', ''], ['privacy', 'Imagens de outros sites', 'carregar link ip vídeo'], ['privacy', 'Bloqueados', ''],
  ['voice', 'Microfone', 'mic'], ['voice', 'Saída de áudio', 'fone caixa som'], ['voice', 'Teste do microfone', ''], ['voice', 'Supressão de ruído', 'barulho'], ['voice', 'Apertar para falar', 'ptt'], ['voice', 'Volume geral', ''], ['voice', 'Equalizador', ''], ['voice', 'Radar de áudio 3D', ''], ['voice', 'Nivelar as vozes', 'volume igual'],
  ['appearance', 'Idioma', 'language lingua inglês espanhol'], ['appearance', 'Estilos prontos', 'tema visual design layout mudar trocar'], ['appearance', 'Lugar dos botões', 'layout posição doca lateral'], ['appearance', 'Vidro das barras', 'transparente'], ['appearance', 'Cores', 'tema claro escuro cor modo mudar trocar'], ['voice', 'Qualidade do som', 'estúdio estéreo áudio microfone'], ['appearance', 'Cor de destaque', ''], ['appearance', 'Fonte', 'letra'], ['appearance', 'Tamanho do texto', 'letra grande zoom'], ['appearance', 'Fundo do chat', 'papel de parede'], ['appearance', 'Densidade das mensagens', 'compacto'], ['appearance', 'Estilo das mensagens', 'balões lista'], ['appearance', 'Cantos', ''], ['appearance', 'Efeitos', 'animação movimento'], ['appearance', 'Modo leve', 'lento travando pc fraco'],
  ['notifications', 'Avisos na área de trabalho', ''], ['notifications', 'Som de menção e mensagem direta', 'barulho'], ['notifications', 'Sons da chamada', 'call'], ['notifications', 'Volume dos avisos', ''],
  ['keys', 'Atalhos', 'teclado tecla'], ['about', 'Sobre', 'versão baixar aplicativo windows celular'], ['about', 'Atualizações', 'atualizar versão nova']
];
const LIGACOES = 'de do da dos das o a os as meu minha'.split(' ');
function buscarAjustes(texto) {
  const q = semAcento(texto.trim());
  if (!q) return [];
  const todas = q.split(/\s+/), uteis = todas.filter(p => !LIGACOES.includes(p)), palavras = uteis.length ? uteis : todas;
  const comeca = ([, nome]) => semAcento(nome).startsWith(q) || semAcento(traduzir(nome)).startsWith(q);
  const nomes = Object.fromEntries(SETTINGS_TABS.map(([k, l]) => [k, l]));
  return AJUSTES.filter(([aba, nome, extra]) => {
    const tudo = semAcento(`${nome} ${extra} ${traduzir(nome)} ${nomes[aba]} ${traduzir(nomes[aba])}`);
    return palavras.every(p => tudo.includes(p));
  }).sort((x, y) => comeca(y) - comeca(x)).slice(0, 16);
}
// abre a aba e leva até o ajuste, com um destaque rápido para achar com os olhos
function irParaAjuste(aba, nome) {
  showSettingsTab(aba);
  const box = settingsModal.el.querySelector('#settings-content');
  const igual = (el) => Array.from(el.childNodes).some(n => n.nodeType === 3 && [nome, traduzir(nome)].includes(n.data.trim()));
  const alvo = Array.from(box.querySelectorAll('h3, .field > span, .switch-row b, .btn')).find(igual);
  if (!alvo) return;
  const bloco = alvo.closest('.field, .switch-row, .set-sec, .btn') || alvo;
  bloco.scrollIntoView({ block: 'center' });
  bloco.classList.add('achado');
  setTimeout(() => bloco.classList.remove('achado'), 1800);
  (bloco.matches('button') ? bloco : bloco.querySelector('input, select, textarea, button'))?.focus({ preventScroll: true });
}

const quemSouEu = () => `${avatarHtml(S.me.id, 36)}<div><b>${esc(S.me.displayName)}</b><small>#${esc(S.me.id)}</small></div>`;
// nome ou foto mudou com a janela aberta
function topoAjustes() {
  const topo = settingsModal?.el.querySelector('.settings-user');
  if (topo) topo.innerHTML = quemSouEu();
}
function openSettings(tab = 'profile') {
  settingsModal?.close();
  settingsModal = openModal({
    size: 'full', cls: 'settings', label: 'Configurações',
    body: `<div class="settings-layout">
      <nav class="settings-nav">
        <div class="settings-user">${quemSouEu()}</div>
        <label class="set-busca">${icon('search', 15)}<input id="st-busca" type="search" placeholder="Buscar ajuste" aria-label="Buscar ajuste" autocomplete="off" /></label>
        <div id="st-achados" class="set-achados hidden" aria-live="polite"></div>
        ${SETTINGS_TABS.map(([k, l, ic]) => `<button class="settings-tab" data-stab="${k}">${icon(ic, 17)}<span>${l}</span></button>`).join('')}
        <div class="menu-sep"></div>
        <button class="settings-tab danger" id="st-logout">${icon('log-out', 17)}<span>Sair da conta</span></button>
        <p class="muted small settings-ver">NiteGR ${esc(S.release)}</p>
      </nav>
      <section class="settings-content" id="settings-content"></section>
      <button class="ghost-icon settings-close" data-close title="Fechar (Esc)">${icon('x', 22)}</button>
    </div>`,
    onClose: () => { settingsModal = null; stopMicTest(); stopKeyCapture(); }
  });
  settingsModal.el.querySelectorAll('[data-stab]').forEach(b => b.onclick = () => showSettingsTab(b.dataset.stab));
  settingsModal.el.querySelector('#st-logout').onclick = logout;
  const busca = settingsModal.el.querySelector('#st-busca'), achados = settingsModal.el.querySelector('#st-achados');
  busca.oninput = () => {
    const lista = buscarAjustes(busca.value), ligada = !!busca.value.trim();
    settingsModal.el.querySelector('.settings-nav').classList.toggle('buscando', ligada);
    achados.classList.toggle('hidden', !ligada);
    achados.innerHTML = lista.map(([aba, nome]) => `<button class="settings-tab" data-ajuste="${esc(nome)}" data-aba="${aba}"><span>${nome}<small>${SETTINGS_TABS.find(t => t[0] === aba)[1]}</small></span></button>`).join('') || '<p class="muted small pad">Nada com esse nome.</p>';
    achados.querySelectorAll('[data-ajuste]').forEach(b => b.onclick = () => irParaAjuste(b.dataset.aba, b.dataset.ajuste));
  };
  busca.onkeydown = (e) => {
    if (e.key === 'Enter') achados.querySelector('button')?.click();
    if (e.key === 'ArrowDown') { e.preventDefault(); achados.querySelector('button')?.focus(); }
    if (e.key === 'Escape' && busca.value) { e.stopPropagation(); e.preventDefault(); busca.value = ''; busca.oninput(); }
  };
  showSettingsTab(tab);
}

async function logout() {
  if (!(await confirmDialog('Sair da conta', 'Você vai precisar do seu número e da senha para entrar de novo.', { ok: 'Sair', danger: true }))) return;
  leaveVoice({ silent: true });
  await rpc('auth:logout', {}, { silent: true, timeout: 2000 });
  clearToken();
  // o que foi digitado por esta conta não aparece para a próxima que entrar aqui
  chat.drafts = {}; saveDrafts();
  location.reload();
}

function showSettingsTab(tab) {
  if (!settingsModal) return;
  stopMicTest();
  stopKeyCapture();
  settingsModal.el.querySelectorAll('[data-stab]').forEach(b => {
    const ativa = b.dataset.stab === tab;
    b.classList.toggle('active', ativa);
    if (ativa) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  settingsModal.el.querySelector('[data-stab].active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); // em tela estreita as abas rolam de lado
  const box = settingsModal.el.querySelector('#settings-content');
  box.scrollTop = 0;
  const renderers = { profile: settingsProfile, security: settingsSecurity, privacy: settingsPrivacy, voice: settingsVoice, appearance: settingsAppearance, notifications: settingsNotifications, keys: settingsKeys, about: settingsAbout };
  box.innerHTML = '';
  renderers[tab](box);
  hydrateIcons(box);
}

// ---------------- perfil ----------------
function settingsProfile(box) {
  const me = S.me;
  const isPlus = !!(S.shop?.grTiers?.[me.grInfo.tier]?.customTheme ?? (me.limits?.customTheme || me.grInfo.tier === 'plus'));
  // os campos como estão salvos; settingsDraft.texto guarda só os que a pessoa mudou
  const salvo = () => ({
    nome: S.me.displayName, sobre: (S.me.about || '').replace(/\r\n?/g, '\n'), status: S.me.status, jogando: S.me.richPresence?.game || '',
    personalizado: S.me.customStatus || '', cores: isPlus && S.me.profileColors ? S.me.profileColors.map(c => c.toLowerCase()) : null
  });
  const v = { ...salvo(), ...settingsDraft.texto };
  const colors = v.cores || me.profileColors || ['#8b7cf6', '#ff9f7a'];
  box.innerHTML = `<h2>Perfil</h2>
    <div class="profile-editor">
      <div class="pe-form">
        <div class="row gap">
          <button class="btn" id="pe-avatar">${icon('image', 16)} Trocar avatar</button>
          <button class="btn" id="pe-banner">${icon('image', 16)} Trocar banner</button>
          <button class="link small" id="pe-clear">Remover imagens</button>
        </div>
        <p class="muted small">${me.limits.animatedAvatar ? 'Com GR você pode usar GIF animado (até 2,5 MB).' : 'GIF animado é um benefício do GR.'}</p>
        <label class="field"><span>Nome de exibição</span><input id="pe-name" maxlength="32" value="${esc(v.nome)}" /></label>
        <label class="field"><span>Sobre mim</span><textarea id="pe-about" rows="3" maxlength="190">${esc(v.sobre)}</textarea><small class="muted" id="pe-about-count">${v.sobre.length}/190</small></label>
        <div class="row gap wrap">
          <label class="field grow"><span>Status</span><select id="pe-status">${['online', 'idle', 'dnd', 'invisible'].map(s => `<option value="${s}" ${v.status === s ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}</select></label>
          <label class="field grow"><span>Jogando</span><input id="pe-game" list="pe-games" maxlength="40" value="${esc(v.jogando)}" placeholder="Nenhum" /><datalist id="pe-games">${S.games.map(g => `<option value="${esc(g)}">`).join('')}</datalist></label>
        </div>
        <label class="field"><span>Status personalizado</span><input id="pe-custom" maxlength="60" value="${esc(v.personalizado)}" placeholder="O que você está fazendo?" /></label>
        <div class="field ${isPlus ? '' : 'locked'}"><span>Cores do cartão ${isPlus ? '' : '<em class="gr-chip">GR</em>'}</span>
          <div class="row gap"><input type="color" id="pe-c1" value="${esc(colors[0])}" ${isPlus ? '' : 'disabled'} /><input type="color" id="pe-c2" value="${esc(colors[1])}" ${isPlus ? '' : 'disabled'} />
          ${isPlus ? `<label class="check"><input type="checkbox" id="pe-colors-on" ${v.cores ? 'checked' : ''} /> Usar cores próprias</label>` : '<button class="link small" data-act="gr">Conhecer o GR</button>'}</div></div>
        <div class="row gap end wrap"><span class="row gap hidden" id="pe-aviso"><span class="muted small">Você tem alterações não salvas</span><button class="link small" id="pe-descartar">Descartar</button></span><button class="btn primary" id="pe-save">Salvar alterações</button></div>
      </div>
      <div class="pe-preview"><span class="muted small">Prévia</span><div id="pe-card"></div>
        <button class="link small" data-act="shop">${icon('shopping-bag', 14)} Molduras, temas e efeitos na Loja</button></div>
    </div>`;
  const campos = () => ({
    nome: $('#pe-name').value, sobre: $('#pe-about').value, status: $('#pe-status').value, jogando: $('#pe-game').value,
    personalizado: $('#pe-custom').value, cores: $('#pe-colors-on')?.checked ? [$('#pe-c1').value, $('#pe-c2').value] : null
  });
  const marcar = () => {
    const antes = salvo(), novos = Object.entries(campos()).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(antes[k]));
    settingsDraft.texto = novos.length ? Object.fromEntries(novos) : null;
    for (const k of ['avatar', 'banner']) if (settingsDraft[k] === '' && !S.me[k]) settingsDraft[k] = undefined; // já estava sem imagem
    const mudou = novos.length > 0 || settingsDraft.avatar !== undefined || settingsDraft.banner !== undefined;
    $('#pe-save').disabled = !mudou;
    $('#pe-aviso').classList.toggle('hidden', !mudou);
  };
  const draw = () => {
    if (!$('#pe-card')) return; // a imagem ficou pronta depois de trocar de aba: ela continua guardada
    const c = campos();
    const p = { ...S.me, displayName: c.nome || S.me.displayName, about: c.sobre, customStatus: c.personalizado, richPresence: c.jogando ? { game: c.jogando } : null };
    if (settingsDraft.avatar !== undefined) p.avatar = settingsDraft.avatar;
    if (settingsDraft.banner !== undefined) p.banner = settingsDraft.banner;
    if (isPlus) p.profileColors = c.cores;
    $('#pe-card').innerHTML = profileCardHtml(p, { preview: true });
    marcar();
  };
  const recomecar = () => {
    settingsDraft.avatar = settingsDraft.banner = undefined;
    settingsDraft.texto = null;
    if ($('#pe-card')) settingsProfile(box);
  };
  ['pe-name', 'pe-about', 'pe-status', 'pe-custom', 'pe-game', 'pe-c1', 'pe-c2', 'pe-colors-on'].forEach(id => { const el = $('#' + id); if (el) el.oninput = el.onchange = () => { draw(); if (id === 'pe-about') $('#pe-about-count').textContent = `${el.value.length}/190`; }; });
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
  $('#pe-descartar').onclick = recomecar;
  $('#pe-save').onclick = async () => {
    const c = campos(), botao = $('#pe-save');
    const payload = { displayName: c.nome, about: c.sobre, status: c.status, customStatus: c.personalizado, richPresence: { game: c.jogando } };
    if (settingsDraft.avatar !== undefined) payload.avatar = settingsDraft.avatar;
    if (settingsDraft.banner !== undefined) payload.banner = settingsDraft.banner;
    if (isPlus) payload.profileColors = c.cores;
    botao.disabled = true;
    const res = await rpc('profile:update', payload);
    botao.disabled = false;
    if (res.ok) { toast('Perfil salvo.'); recomecar(); }
  };
  draw();
}

// ---------------- segurança ----------------
function settingsSecurity(box) {
  const me = S.me;
  const pw = me.password;
  box.innerHTML = `<h2>Conta e segurança</h2>
    <div class="card-row">
      <div class="id-card compact"><span class="id-label">Seu número</span><span class="id-number">#${esc(me.id)}</span><button class="btn sm" id="sec-copy">${icon('copy', 15)} Copiar</button></div>
      ${me.legacyUsername ? `<p class="muted small">Conta migrada do antigo @${esc(me.legacyUsername)}. Você ainda pode entrar com esse nome, mas use o número daqui pra frente.</p>` : ''}
    </div>
    <section class="set-sec">
      <h3>Senha</h3>
      <p class="muted">${pw.mode === 'temp' ? `Você usa uma <b>senha temporária</b>, que vence ${esc(fmtRelative(pw.expiresAt))} (${new Date(pw.expiresAt).toLocaleDateString(LOCAL)}). Quando vencer, você escolhe outra ao entrar.` : 'Você usa uma <b>senha fixa</b>, que não expira.'}</p>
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
    </section>
    <section class="set-sec">
      <h3>Levar meus dados</h3>
      <p class="muted">Baixa um arquivo com seu perfil, seus ajustes, sua lista de amigos, as mensagens que você escreveu e seus pedidos de ajuda. O que as outras pessoas escreveram não vai junto. Dá para baixar uma vez por hora.</p>
      <button class="btn" id="sec-dados">${icon('download', 16)} Baixar meus dados</button>
    </section>
    <section class="set-sec">
      <h3>Apagar minha conta</h3>
      ${me.isPlatformAdmin ? '<p class="muted">Contas da equipe do NiteGR não podem ser apagadas.</p>' : `<p class="muted">Você tem 7 dias para mudar de ideia. Depois disso não dá para recuperar a conta.</p>
      <button class="btn danger" id="sec-apagar">${icon('trash-2', 16)} Apagar minha conta</button>`}
    </section>`;
  $('#sec-dados').onclick = (e) => baixarMeusDados(e.currentTarget);
  if ($('#sec-apagar')) $('#sec-apagar').onclick = apagarContaDialogo;
  let mode = 'fixed';
  $('#sec-copy').onclick = () => copyText(`#${me.id}`, 'Número copiado.');
  $$('#sec-mode .seg').forEach(b => b.onclick = () => { mode = b.dataset.mode; $$('#sec-mode .seg').forEach(x => x.classList.toggle('active', x === b)); $('#sec-new-field').classList.toggle('hidden', mode === 'temp'); });
  $('#sec-change').onclick = async () => {
    const res = await rpc('security:change-password', { current: $('#sec-current').value, mode, newPassword: $('#sec-new').value, logoutOthers: $('#sec-logout-others').checked });
    if (!res.ok) return;
    $('#sec-current').value = ''; $('#sec-new').value = '';
    if (res.tempPassword) {
      openModal({ title: 'Nova senha temporária', size: 'sm', body: `<p class="muted">Guarde agora. Ela vale até ${new Date(res.passwordExpiresAt).toLocaleDateString(LOCAL)}.</p><div class="secret-row"><code class="secret">${esc(res.tempPassword)}</code><button class="btn sm" id="tp-copy">${icon('copy', 15)}</button></div>`, onMount: (m) => m.el.querySelector('#tp-copy').onclick = () => copyText(res.tempPassword, 'Senha copiada.'), actions: [{ label: 'Guardei', kind: 'primary' }] });
    } else toast('Senha trocada.');
    showSettingsTab('security');
  };
  $('#sec-codes').onclick = async () => {
    const res = await rpc('security:recovery-codes', { current: $('#sec-codes-pw').value });
    if (!res.ok) return;
    $('#sec-codes-pw').value = '';
    $('#sec-codes-out').innerHTML = `<div class="codes"><div class="code-grid">${res.codes.map(c => `<code>${esc(c)}</code>`).join('')}</div>${guardarCodigosHtml()}</div>`;
    ligarGuardarCodigos($('#sec-codes-out'), `nitegr-codigos-${me.id}.txt`, `NiteGR — códigos de recuperação da conta #${me.id}\n\n${res.codes.join('\n')}`);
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
      body: `<p class="muted">${res.svg ? 'Escaneie o código com o app de autenticação, ou digite a chave manualmente.' : 'Abra o app de autenticação, escolha digitar a chave e copie a chave abaixo.'}</p>
        ${res.svg ? `<div class="pix-qr">${res.svg}</div>` : ''}
        <div class="secret-row"><code class="secret">${esc(res.secret.match(/.{1,4}/g).join(' '))}</code><button class="btn sm" id="totp-copy" title="Copiar" aria-label="Copiar">${icon('copy', 15)}</button></div>
        <p class="small"><a href="${esc(res.uri)}">Abrir no app de códigos</a></p>
        <label class="field"><span>Código de 6 dígitos do app</span><input id="totp-verify" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" /></label>`,
      onMount: (m) => {
        m.el.querySelector('#totp-copy').onclick = () => copyText(res.secret, 'Chave copiada.');
        m.el.querySelector('#totp-verify').onkeydown = (e) => { if (e.key === 'Enter') m.el.querySelector('[data-modal-action="1"]').click(); };
      },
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

// Copiar vem primeiro: no aplicativo do iPhone o arquivo baixado pode não aparecer em lugar nenhum.
const guardarCodigosHtml = () => `<div class="row gap wrap"><button class="btn sm" data-codigos="copiar">${icon('copy', 15)} Copiar tudo</button><button class="btn sm" data-codigos="baixar">${icon('download', 15)} Baixar .txt</button></div>`;
function ligarGuardarCodigos(raiz, arquivo, texto) {
  $('[data-codigos="copiar"]', raiz).onclick = () => copyText(texto, 'Tudo copiado. Cole nas suas notas e guarde.');
  $('[data-codigos="baixar"]', raiz).onclick = () => baixarTexto(arquivo, texto, 'Códigos de recuperação');
}

function showTotpCodes(codes) {
  openModal({
    title: 'Códigos de recuperação 2FA', size: 'sm', dismissable: false,
    body: `<p class="muted">Guarde estes códigos em lugar seguro. Cada um funciona uma vez, no lugar do código do app.</p>
      <div class="codes"><div class="code-grid">${codes.map(c => `<code>${esc(c)}</code>`).join('')}</div>
      ${guardarCodigosHtml()}</div>`,
    onMount: (m) => ligarGuardarCodigos(m.el, `nitegr-2fa-${S.me.id}.txt`, `NiteGR — códigos 2FA da conta #${S.me.id}\n\n${codes.join('\n')}`),
    actions: [{ label: 'Guardei', kind: 'primary' }]
  });
}

// "Safari no iPhone", "App NiteGR no Windows"
function nomeDoAparelho(s) {
  const d = String(s.device || ''), achar = (lista) => lista.find(([re]) => re.test(d))?.[1] || '';
  // a janela nova se identifica como Edge; o app antigo, como Electron
  const app = !!s.app || /Electron|NiteGR/i.test(d) || (s.current && !!appShell);
  const nome = app ? 'App NiteGR' : achar([[/Edg(A|iOS)?\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) || traduzir('Navegador');
  const sistema = achar([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux']]);
  return !sistema ? nome : IDIOMA === 'pt' ? `${nome} no ${sistema}` : `${nome} · ${sistema}`;
}
async function loadSessions() {
  const res = await rpc('security:sessions', {}, { silent: true });
  const box = $('#sec-sessions');
  if (!box || !res.ok) return;
  box.innerHTML = res.sessions.map(s => {
    const mobile = /Mobile|Android|iPhone/i.test(s.device);
    const name = nomeDoAparelho(s), ip = String(s.ip || '').replace('::ffff:', '');
    return `<div class="session">${icon(mobile ? 'smartphone' : 'laptop', 22)}<div><b>${esc(name)}${s.current ? ' <span class="gr-chip">este aparelho</span>' : ''}</b><small class="muted">Último acesso ${esc(fmtStamp(s.lastSeen))} · entrou em ${esc(fmtStamp(s.createdAt))} · ${esc(ip)}</small></div>${s.current ? '' : `<button class="ghost-icon" data-revoke="${esc(s.id)}" data-nome="${esc(name)}" title="Desconectar" aria-label="${esc(`${traduzir('Desconectar')}: ${name}`)}">${icon('x', 18)}</button>`}</div>`;
  }).join('');
  box.querySelectorAll('[data-revoke]').forEach(b => b.onclick = async () => {
    if (!await confirmDialog('Desconectar aparelho', `${b.dataset.nome} vai precisar entrar de novo.`, { ok: 'Desconectar', danger: true })) return;
    await rpc('security:revoke', { id: b.dataset.revoke });
    loadSessions();
  });
}

async function baixarMeusDados(botao) {
  if (semDownload()) return avisoSemDownload(S.serverUrl);
  botao.disabled = true;
  try {
    const r = await fetch(`${S.serverUrl}/api/minha-conta`, { headers: { Authorization: `Bearer ${S.token}` }, cache: 'no-store' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não foi possível baixar seus dados.');
    if (await entregarArquivo(await r.blob(), `nitegr-meus-dados-${S.me.id}.json`, 'Seus dados estão prontos')) toast('Seus dados foram baixados.');
  } catch (e) {
    toast(e.name === 'TypeError' ? 'O download parou no meio. Tente de novo.' : e.message, 'error');
  } finally { botao.disabled = false; }
}

function apagarContaDialogo() {
  const me = S.me;
  const meus = S.servers.filter(s => s.ownerId === me.id);
  if (meus.length) return openModal({ title: 'Apagar minha conta', size: 'sm', body: `<p>Você é dono de servidores. Passe cada um para outra pessoa ou apague antes de continuar.</p><ul class="apagar-lista" data-nt>${meus.map(s => `<li>${esc(s.name)}</li>`).join('')}</ul>`, actions: [{ label: 'Entendi', kind: 'primary' }] });
  openModal({
    title: 'Apagar minha conta', cls: 'apagar-conta',
    body: `<h3>O que é apagado</h3>
      <ul class="apagar-lista"><li>Seu perfil, avatar, banner, ajustes e a sua entrada na conta</li><li>Amizades, pedidos, bloqueios e anotações</li><li>Sua participação em servidores e grupos, suas reações e seus votos</li><li>Cristais, itens e o plano GR, sem devolução</li><li>Seus pedidos de ajuda</li></ul>
      <h3>O que fica</h3>
      <ul class="apagar-lista"><li>Suas mensagens, com o nome Conta apagada, a não ser que você marque a opção abaixo</li><li>O que as outras pessoas escreveram ou repassaram, inclusive avisos antigos que citam seu nome</li><li>Pagamentos Pix, denúncias, registros da equipe e banimentos que ainda valem</li><li>Cópias de segurança antigas, até serem trocadas</li></ul>
      <label class="check"><input type="checkbox" id="ap-msgs" /> Apagar também todas as mensagens e fotos que eu enviei</label>
      <label class="field"><span>Senha</span><input type="password" id="ap-senha" autocomplete="current-password" maxlength="200" /></label>
      ${me.totpEnabled ? '<label class="field"><span>Código 2FA</span><input id="ap-totp" autocomplete="one-time-code" maxlength="20" /></label>' : ''}
      <label class="field"><span>Digite o número da sua conta (${esc(me.id)}) para confirmar</span><input id="ap-numero" inputmode="numeric" autocomplete="off" maxlength="12" /></label>
      <p class="muted small">A conta é apagada daqui a 7 dias. Se você entrar de novo antes disso, o pedido é cancelado.</p>`,
    actions: [{ label: 'Voltar' }, {
      label: 'Apagar minha conta', kind: 'danger',
      fn: async (m) => {
        const v = (id) => m.el.querySelector(id)?.value.trim() || '';
        if (v('#ap-numero').replace(/^#/, '') !== me.id) { toast('O número não é o da sua conta.', 'error'); return false; }
        const res = await rpc('account:delete', { password: m.el.querySelector('#ap-senha').value, totp: v('#ap-totp'), apagarMensagens: m.el.querySelector('#ap-msgs').checked });
        if (!res.ok) return false;
        S.authTerminated = true;
        leaveVoice({ silent: true });
        clearToken();
        chat.drafts = {}; saveDrafts();
        openModal({ title: 'Pedido recebido', size: 'sm', dismissable: false, body: `<p>Sua conta será apagada em ${esc(new Date(res.apagarEm).toLocaleDateString(LOCAL))}. Se mudar de ideia, é só entrar de novo antes disso.</p>`, actions: [{ label: 'Entendi', kind: 'primary', fn: () => location.reload() }] });
      }
    }]
  });
}

// ---------------- privacidade ----------------
function settingsPrivacy(box) {
  const fr = S.me.settings?.friendRequests || 'everyone';
  const fala = S.me.settings?.quemFala || 'servidores';
  box.innerHTML = `<h2>Privacidade</h2>
    <section class="set-sec"><h3>Quem pode te mandar mensagem</h3>
      <div class="radio-list">
        ${[['amigos', 'Só amigos'], ['servidores', 'Amigos e quem está em um servidor comigo']].map(([v, l]) => `<label class="radio"><input type="radio" name="pv-fala" value="${v}" ${fala === v ? 'checked' : ''} /> ${l}</label>`).join('')}
      </div>
      <p class="muted small">O servidor de suporte não conta, porque todo mundo está nele. Quem você já respondeu continua podendo falar com você.</p></section>
    <section class="set-sec"><h3>Quem pode te mandar pedido de amizade</h3>
      <div class="radio-list">
        ${[['everyone', 'Qualquer pessoa com seu número'], ['mutual', 'Só quem está em um servidor em comum'], ['none', 'Ninguém']].map(([v, l]) => `<label class="radio"><input type="radio" name="pv-fr" value="${v}" ${fr === v ? 'checked' : ''} /> ${l}</label>`).join('')}
      </div></section>
    <section class="set-sec"><h3>Imagens de outros sites</h3>
      <label class="switch-row"><span><b>Carregar imagens de outros sites</b><small class="muted">Quando alguém manda o link de uma imagem ou de um vídeo, o site de onde ela vem pode ver o endereço IP do seu aparelho. Desligado, só carrega quando você tocar.</small></span><input type="checkbox" class="switch" id="pv-fora" ${S.me.settings?.imagensDeFora !== false ? 'checked' : ''} /></label></section>
    <section class="set-sec"><h3>Bloqueados</h3><p class="muted">${S.me.blocked.length ? `Pessoas bloqueadas: ${S.me.blocked.length}.` : 'Você não bloqueou ninguém.'} <button class="link" id="pv-blocked">Ver lista</button></p></section>`;
  $$('input[name=pv-fr]').forEach(r => r.onchange = () => rpc('profile:update', { friendRequests: r.value }).then(x => x.ok && toast('Preferência salva.')));
  $$('input[name=pv-fala]').forEach(r => r.onchange = () => rpc('profile:update', { quemFala: r.value }).then(x => x.ok && toast('Preferência salva.')));
  $('#pv-fora').onchange = async (e) => {
    const quer = e.target.checked, res = await rpc('profile:update', { imagensDeFora: quer });
    if (!res.ok) { e.target.checked = !quer; return; }
    S.me.settings = { ...S.me.settings, imagensDeFora: quer };
    deForaLiberados.clear();
    if (S.activeChannelId) renderMessages();
    toast('Preferência salva.');
  };
  $('#pv-blocked').onclick = () => { settingsModal?.close(); goHome('blocked'); };
}

// ---------------- voz ----------------
let micTest = null, micTestRun = 0;
function stopMicTest() {
  micTestRun++; // um pedido de microfone ainda aberto é descartado ao chegar
  if (!micTest) return;
  micTest.parar?.();
  cancelAnimationFrame(micTest.raf);
  if (micTest.an) { try { micTest.source?.disconnect(); micTest.an.disconnect(); micTest.silent.disconnect(); } catch {} }
  micTest.stream.getTracks().forEach(t => t.stop());
  micTest = null;
  audioEngine.release();
}

const DICA_DO_RUIDO = 'Reduz teclado, ventilador e barulho de fundo.';
function settingsVoice(box) {
  const eqOn = safeGet('dgr_eq_on') === '1';
  const bands = safeArray('dgr_eq', [0, 0, 0, 0, 0]);
  box.innerHTML = `<h2>Voz e vídeo</h2>
    <div class="grid-2">
      <label class="field"><span>Microfone</span><select id="v-mic"><option>Carregando…</option></select></label>
      <label class="field"><span>Saída de áudio</span><select id="v-spk"><option>Carregando…</option></select></label>
    </div>
    <div class="row end" style="margin-bottom:12px"><button class="btn sm" id="v-som">${icon('volume-2', 15)} Ouvir um som</button></div>
    <section class="set-sec"><h3>Teste do microfone</h3>
      <div class="row gap wrap"><button class="btn" id="v-test">${icon('mic', 16)} Testar</button>${window.MediaRecorder ? `<button class="btn" id="v-ouvir" ${voice.channelId ? 'disabled title="Saia da chamada para usar"' : ''}>Gravar e ouvir</button>` : ''}<div class="meter big"><i id="v-level"></i></div></div>
      <p class="muted small">${window.MediaRecorder ? 'Fale normalmente e veja a barra se mexer, ou grave 5 segundos e ouça como os outros ouvem você. A gravação fica só neste aparelho e some depois.' : 'Fale normalmente. A barra deve se mexer; o som não volta para você.'}</p>
      <div id="v-mic-diag" class="muted small">Clique em Testar para ver o diagnóstico do microfone.</div></section>
    <section class="set-sec"><h3>Qualidade do som</h3>
      <div class="segmented">${[['voz', 'Voz limpa', 'Tira eco e barulho. Melhor para conversar'], ['estudio', 'Estúdio', 'Som puro em estéreo, para música. Use fones']].map(([k, l, d]) => `<button class="seg ${(somDeEstudio() ? 'estudio' : 'voz') === k ? 'active' : ''}" data-mic-modo="${k}" aria-pressed="${(somDeEstudio() ? 'estudio' : 'voz') === k}"><strong>${l}</strong><small>${d}</small></button>`).join('')}</div>
      <label class="switch-row"><span><b>Nivelar as vozes</b><small class="muted">Quem fala baixo fica mais alto e quem grita fica mais baixo.</small></span><input type="checkbox" class="switch" id="v-nivelar" ${safeGet('dgr_nivelar') !== '0' ? 'checked' : ''} /></label></section>
    <section class="set-sec">
      <label class="switch-row"><span><b>Supressão de ruído</b><small class="muted" id="v-ns-dica">${DICA_DO_RUIDO}</small></span><input type="checkbox" class="switch" id="v-ns" ${voice.noiseSuppression ? 'checked' : ''} /></label>
      <label class="switch-row"><span><b>Apertar para falar</b><small class="muted">Seu microfone só abre enquanto você segura a tecla (${esc(keyLabel(voice.keys.ptt))}).</small></span><input type="checkbox" class="switch" id="v-ptt" ${voice.ptt ? 'checked' : ''} /></label>
    </section>
    <section class="set-sec"><h3>Volume geral <b id="v-master-lbl">${Math.round(audioEngine.masterVolume * 100)}%</b></h3><input type="range" id="v-master" aria-label="Volume geral" min="0" max="200" value="${Math.round(audioEngine.masterVolume * 100)}" /></section>
    <section class="set-sec"><div class="row between"><h3>Equalizador</h3><label class="switch-row inline"><input type="checkbox" class="switch" id="v-eq" aria-label="Equalizador" ${eqOn ? 'checked' : ''} /></label></div>
      <div class="chips">${[['flat', 'Padrão'], ['bass', 'Graves'], ['voice', 'Voz clara'], ['fps', 'Passos (FPS)']].map(([k, l]) => `<button class="chip" data-eq="${k}">${l}</button>`).join('')}</div>
      <div class="eq">${['60 Hz', '230 Hz', '910 Hz', '3,6 kHz', '14 kHz'].map((l, i) => `<label><input type="range" class="eq-band" min="-12" max="12" value="${bands[i]}" orient="vertical" /><span>${l}</span></label>`).join('')}</div></section>
    <section class="set-sec"><h3>Radar de áudio 3D</h3><p class="muted small">No modo 3D, arraste as pessoas para escolher de onde a voz delas vem.</p><canvas id="v-radar" width="260" height="260" class="radar"></canvas></section>`;
  const mic = $('#v-mic', box), spk = $('#v-spk', box), ns = $('#v-ns', box), btnTeste = $('#v-test', box), btnOuvir = $('#v-ouvir', box), nivel = $('#v-level', box);
  let devs = [];
  const micDiag = (text) => { const d = $('#v-mic-diag', box); if (d && d._texto !== text) { d._texto = text; d.textContent = text; } };

  // Estúdio desliga o filtro de ruído sem apagar a escolha da pessoa: a chave mostra o que vale agora
  const mostrarModo = () => {
    if (!box.contains(ns)) return;
    const estudio = somDeEstudio();
    box.querySelectorAll('[data-mic-modo]').forEach(x => { const ativo = (x.dataset.micModo === 'estudio') === estudio; x.classList.toggle('active', ativo); x.setAttribute('aria-pressed', ativo); });
    ns.checked = voice.noiseSuppression && !estudio;
    $('#v-ns-dica', box).textContent = estudio ? 'Desligada no modo Estúdio. Ligar volta para Voz limpa.' : DICA_DO_RUIDO;
  };
  box.querySelectorAll('[data-mic-modo]').forEach(b => b.onclick = async () => {
    const mudando = mudarModoDoMicrofone(b.dataset.micModo);
    mostrarModo();
    await mudando;
    mostrarModo();
    refazerTeste();
  });
  ns.onchange = async () => {
    const mudando = setNoiseSuppression(ns.checked);
    mostrarModo();
    await mudando;
    mostrarModo();
    renderVoicePanel();
    refazerTeste();
  };
  $('#v-nivelar').onchange = (e) => audioEngine.setNivelar(e.target.checked);

  // ---------- aparelhos ----------
  const encher = (sel, kind, salvo, reserva) => {
    const list = devs.filter(d => d.kind === kind);
    sel.innerHTML = list.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === salvo ? 'selected' : ''}>${esc(d.label || `${reserva} ${i + 1}`)}</option>`).join('') || `<option value="">Padrão do sistema</option>`;
  };
  // no iPhone quem escolhe a saída é o sistema
  const escolheSaida = 'setSinkId' in (window.AudioContext || window.webkitAudioContext || {}).prototype;
  const listarAparelhos = async () => {
    devs = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) || [];
    if (!mic.isConnected) return;
    encher(mic, 'audioinput', safeGet('dgr_mic'), 'Microfone');
    encher(spk, 'audiooutput', safeGet('dgr_speaker'), 'Saída');
    if (!escolheSaida) { spk.innerHTML = '<option>Escolhida pelo sistema</option>'; spk.disabled = true; }
    // o navegador só conta os nomes depois da permissão, e ela só é pedida quando a pessoa testa
    if (!micTest && devs.length && !devs.some(d => d.label)) micDiag('Toque em Testar e permita o microfone para ver o nome dos aparelhos.');
  };
  const mudouAparelho = () => { if (mic.isConnected) listarAparelhos(); else navigator.mediaDevices.removeEventListener('devicechange', mudouAparelho); };
  navigator.mediaDevices?.addEventListener?.('devicechange', mudouAparelho);
  mic.onchange = async () => {
    const antes = voice.localStream;
    await switchMic(mic.value);
    if (!antes || voice.localStream !== antes) toast('Microfone trocado.');
    refazerTeste();
  };
  spk.onchange = async () => {
    const v = spk.value;
    audioEngine.ensureContext();
    try { await audioEngine.ctx.setSinkId(v === 'default' ? '' : v); }
    catch {
      spk.value = safeGet('dgr_speaker');
      if (spk.selectedIndex < 0) spk.selectedIndex = 0;
      return toast('Não foi possível usar esta saída.', 'error');
    }
    safeSet('dgr_speaker', v);
    audioEngine.setOutputDevice(v === 'default' ? '' : v);
    toast('Saída de áudio trocada.');
  };
  // duas notas curtas no volume e na saída escolhidos; não depende de os sons do app estarem ligados
  $('#v-som').onclick = () => {
    if (audioEngine.deafened || !audioEngine.masterVolume) return toast('O som está desligado.', 'error');
    audioEngine.hold();
    const c = audioEngine.ctx;
    [523, 784].forEach((f, i) => {
      const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + 0.06 + i * 0.22;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g).connect(audioEngine.masterGain);
      o.start(t);
      o.stop(t + 0.42);
    });
    setTimeout(() => audioEngine.release(), 1200);
  };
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

  // ---------- teste do microfone: a barra ----------
  const comecarTeste = async () => {
    micDiag('Pedindo acesso ao microfone…');
    const run = ++micTestRun;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia(micConstraints());
      if (run !== micTestRun) return stream.getTracks().forEach(t => t.stop());
      audioEngine.hold();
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
      const parar = () => { btnTeste.innerHTML = `${icon('mic', 16)} Testar`; nivel.style.width = '0'; };
      micTest = { barra: true, stream, an, silent, source, raf: 0, parar };
      btnTeste.innerHTML = `${icon('square', 16)} Parar`;
      if (!devs.some(d => d.label)) await listarAparelhos(); // com a permissão dada, os nomes aparecem
      if (run !== micTestRun) return;
      const wanted = micConstraints().audio.deviceId?.ideal;
      const dev = devs.find(d => d.kind === 'audioinput' && d.deviceId === (track.getSettings().deviceId || wanted));
      const label = dev?.label || track.label || traduzir('microfone padrão');
      const inicio = Date.now();
      let pico = 0;
      const loop = () => {
        if (run !== micTestRun) return;
        const lv = audioEngine.level(an, buf);
        pico = Math.max(pico, lv);
        nivel.style.width = Math.min(100, Math.sqrt(lv) * 180) + '%';
        const mudo = pico < 0.005 && Date.now() - inicio >= 3000;
        micDiag(mudo ? `${label} sem captura: veja se ele está mudo, se o volume está baixo ou se outro app está usando.`
          : pico >= 0.02 ? `Está funcionando: ${label}.` : `Ouvindo ${label}. Fale alguma coisa.`);
        micTest.raf = requestAnimationFrame(loop);
      };
      loop();
    } catch (e) {
      falhouMicrofone(e, stream, run);
    }
  };
  function falhouMicrofone(e, stream, run) {
    if (run === micTestRun) stopMicTest();
    stream?.getTracks().forEach(t => t.stop());
    micDiag(micErrorText(e));
    toast(micErrorText(e), 'error');
  }
  const refazerTeste = () => { if (micTest?.barra) { stopMicTest(); comecarTeste(); } };
  btnTeste.onclick = () => {
    const testando = micTest?.barra;
    stopMicTest();
    if (testando) micDiag('Teste encerrado.'); else comecarTeste();
  };

  // ---------- gravar 5 segundos e ouvir como os outros ouvem ----------
  const gravarEOuvir = async () => {
    const run = ++micTestRun;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia(micConstraints());
      if (run !== micTestRun) return stream.getTracks().forEach(t => t.stop());
      audioEngine.hold();
      const rec = new MediaRecorder(stream), partes = [];
      let falta = 5, som = null;
      const conta = setInterval(() => {
        if (--falta) btnOuvir.textContent = `Fale… ${falta}`;
        else { clearInterval(conta); rec.stop(); }
      }, 1000);
      micTest = { stream, parar: () => {
        clearInterval(conta);
        if (rec.state !== 'inactive') rec.stop();
        try { som?.stop(); } catch {}
        btnOuvir.textContent = 'Gravar e ouvir';
      } };
      btnOuvir.textContent = `Fale… ${falta}`;
      const gravou = new Promise(ok => { rec.onstop = ok; });
      rec.ondataavailable = (e) => partes.push(e.data);
      rec.start();
      if (!devs.some(d => d.label)) listarAparelhos();
      await gravou;
      clearInterval(conta); // o microfone pode ter sido desligado antes da hora
      if (run !== micTestRun) return;
      stream.getTracks().forEach(t => t.stop());
      const dados = await audioEngine.ctx.decodeAudioData(await new Blob(partes, { type: rec.mimeType }).arrayBuffer());
      if (run !== micTestRun) return;
      som = audioEngine.ctx.createBufferSource();
      som.buffer = dados;
      som.connect(audioEngine.masterGain);
      som.onended = () => { if (run === micTestRun) stopMicTest(); };
      btnOuvir.textContent = 'Tocando…';
      som.start();
    } catch (e) {
      falhouMicrofone(e, stream, run);
    }
  };
  if (btnOuvir) btnOuvir.onclick = () => {
    if (voice.channelId) return toast('Saia da chamada para usar', 'error');
    const gravando = micTest && !micTest.barra;
    stopMicTest();
    if (!gravando) gravarEOuvir();
  };
  mostrarModo();
  drawRadar();
  listarAparelhos();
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
  const quemEsta = (e, raio) => {
    const m = pos(e);
    return peers.findLast(n => { const p = audioEngine.radarPositions.get(n.uid) || { x: 0, y: -0.5 }; return Math.hypot(m.x - (mid + p.x * R), m.y - (mid + p.y * R)) < raio; })?.uid || null;
  };
  // no celular a página só deixa de rolar quando o dedo pousa numa pessoa
  c.addEventListener('touchstart', (e) => { if (quemEsta(e.touches[0], 26)) e.preventDefault(); }, { passive: false });
  c.onpointerdown = (e) => {
    dragging = quemEsta(e, e.pointerType === 'touch' ? 26 : 16);
    if (dragging) c.setPointerCapture(e.pointerId);
  };
  c.onpointermove = (e) => {
    if (!dragging) return;
    const m = pos(e);
    audioEngine.setRadarPosition(dragging, Math.max(-1, Math.min(1, (m.x - mid) / R)), Math.max(-1, Math.min(1, (m.y - mid) / R)));
    draw();
  };
  c.onpointerup = c.onpointercancel = () => { dragging = null; };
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

const THEMES = [['nite', 'Noite'], ['cristal', 'Cristal'], ['galaxia', 'Galáxia'], ['neon', 'Neon'], ['grafite', 'Grafite'], ['midnight', 'Breu'], ['cafe', 'Café'], ['cereja', 'Cereja'], ['ocean', 'Litoral'], ['sunset', 'Goiaba'], ['forest', 'Abacate'], ['rose', 'Açaí'], ['aurora', 'Piscina'], ['light', 'Azulejo'], ['gelo', 'Gelo'], ['papel', 'Papel'], ['lavanda', 'Lavanda'], ['menta', 'Menta']];
const ACCENTS = ['#ffb52e', '#f0704a', '#f7b9b0', '#ee4f7b', '#c3da62', '#6cc4b4', '#7db5e3', '#cfaede'];
const FONTS = [['inter', 'Hanken', 'Padrão'], ['grotesk', 'Gabarito', 'Redondinha e forte'], ['system', 'Do sistema', 'A do seu aparelho'], ['rounded', 'Arredondada', 'Mais suave'], ['mono', 'Monoespaçada', 'Letras de mesma largura'], ['readable', 'Leitura fácil', 'Letras bem distintas']];
const WALLPAPERS = [['none', 'Nenhum'], ['stars', 'Azulejo'], ['aurora', 'Calçadão'], ['grid', 'Caderno'], ['dots', 'Bolinhas']];
const APPEARANCE_SEGS = {
  density: ['Densidade das mensagens', [['cozy', 'Confortável', 'Avatares e espaço'], ['compact', 'Compacta', 'Mais mensagens na tela']]],
  bubbles: ['Estilo das mensagens', [['bubble', 'Balões', 'As suas ficam à direita'], ['flat', 'Lista', 'Tudo alinhado à esquerda']]],
  corners: ['Cantos', [['soft', 'Suaves', 'Padrão'], ['round', 'Redondos', 'Mais curvos'], ['square', 'Retos', 'Sem curva']]],
  effects: ['Efeitos', [['full', 'Completos', 'Tudo se mexe'], ['lite', 'Leves', 'Sem animação contínua'], ['off', 'Desligados', 'Nada se move']]]
};

function settingsAppearance(box) {
  const a = niteAparencia.atual();
  const light = a.effects === 'off' && a.wallpaper === 'none';
  box.innerHTML = `<h2>Aparência</h2>
    <section class="set-sec"><h3>Idioma</h3>
      <select id="ap-idioma" data-nt aria-label="Idioma"><option value="">${esc(traduzir('Automático (idioma do aparelho)'))}</option>${opcoesDeIdioma(idiomaEscolhido)}</select>
      <p class="muted small">O app abre de novo no idioma escolhido. Mensagens das pessoas não são traduzidas.</p>
      <p class="muted small">Traduções feitas por computador. Achou algo estranho? Avise em Ajuda.</p></section>
    ${temasHtml(a)}
    <section class="set-sec"><h3>Cores</h3>
      <div class="theme-pick">${THEMES.map(([k, l]) => `<button class="theme-opt ${a.theme === k ? 'active' : ''}" data-theme-opt="${k}" aria-pressed="${a.theme === k}"><span class="tp tp-${k}"><i></i><i></i><i></i></span>${l}</button>`).join('')}</div>
      ${meuTemaHtml(a)}</section>
    <section class="set-sec"><h3>Cor de destaque</h3>
      <div class="accent-pick">${ACCENTS.map(c => `<button class="accent-dot ${a.accent === c ? 'active' : ''}" style="--c:${c}" data-accent="${c}" title="${c}" aria-label="Cor ${c}" aria-pressed="${a.accent === c}"></button>`).join('')}
        <input type="color" class="accent-custom" id="ap-accent" value="${esc(a.accent || getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || ACCENTS[0])}" title="Escolher outra cor" aria-label="Escolher outra cor" />
        <button class="link small ${a.accent ? '' : 'hidden'}" id="ap-accent-reset">Usar a cor do tema</button></div></section>
    <section class="set-sec"><h3>Fonte</h3>
      <div class="font-pick">${FONTS.map(([k, l, d]) => `<button class="font-opt ${a.font === k ? 'active' : ''}" data-font-opt="${k}" aria-pressed="${a.font === k}">${l}<small>${d}</small></button>`).join('')}</div></section>
    <section class="set-sec"><h3>Tamanho do texto <b id="ap-scale-lbl">${Math.round(a.fontScale * 100)}%</b></h3><input type="range" id="ap-scale" min="0.85" max="1.25" step="0.05" value="${a.fontScale}" aria-label="Tamanho do texto" /></section>
    <section class="set-sec"><h3>Fundo do chat</h3>
      <div class="wall-pick">${WALLPAPERS.map(([k, l]) => `<button class="wall-opt ${a.wallpaper === k ? 'active' : ''}" data-wall-opt="${k}" aria-pressed="${a.wallpaper === k}"><span class="wp wp-${k}"></span>${l}</button>`).join('')}</div></section>
    ${Object.entries(APPEARANCE_SEGS).map(([name, [title, opts]]) => `<section class="set-sec"><h3>${title}</h3>
      <div class="segmented">${opts.map(([k, l, d]) => `<button class="seg ${a[name] === k ? 'active' : ''}" data-ap="${name}" data-v="${k}" aria-pressed="${a[name] === k}"><strong>${l}</strong><small>${d}</small></button>`).join('')}</div></section>`).join('')}
    <section class="set-sec">
      <label class="switch-row"><span><b>Modo leve</b><small class="muted">Para aparelho mais lento: desliga efeitos e fundo do chat de uma vez.</small></span><input type="checkbox" class="switch" id="ap-light" ${light ? 'checked' : ''} /></label>${opcaoDeEconomia()}
      <div class="row end"><button class="btn" id="ap-reset">${icon('undo-2', 15)} Restaurar padrão</button></div>
    </section>`;
  const change = (name, value) => {
    niteAparencia.mudar(name, value);
    applyAppearance();
    const top = box.scrollTop, focus = document.activeElement;
    const key = focus?.dataset && ['estilo', 'layoutOpt', 'themeOpt', 'accent', 'fontOpt', 'wallOpt', 'v'].find(k => focus.dataset[k]);
    const attr = key && `[data-${key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}="${focus.dataset[key]}"]${focus.dataset.ap ? `[data-ap="${focus.dataset.ap}"]` : ''}`;
    settingsAppearance(box);
    box.scrollTop = top; // a prévia é a própria tela: a lista não pode pular para o começo
    if (attr) box.querySelector(attr)?.focus({ preventScroll: true });
  };
  ligarTemas(box, change);
  ligarOpcaoDeEconomia(box);
  box.querySelectorAll('[data-theme-opt]').forEach(b => b.onclick = () => change('theme', b.dataset.themeOpt));
  box.querySelectorAll('[data-font-opt]').forEach(b => b.onclick = () => change('font', b.dataset.fontOpt));
  box.querySelectorAll('[data-wall-opt]').forEach(b => b.onclick = () => change('wallpaper', b.dataset.wallOpt));
  box.querySelectorAll('[data-accent]').forEach(b => b.onclick = () => change('accent', b.dataset.accent));
  box.querySelectorAll('[data-ap]').forEach(b => b.onclick = () => change(b.dataset.ap, b.dataset.v));
  $('#ap-accent').oninput = (e) => { niteAparencia.mudar('accent', e.target.value); };
  $('#ap-accent').onchange = (e) => change('accent', e.target.value);
  $('#ap-accent-reset').onclick = () => change('accent', null);
  $('#ap-idioma').onchange = (e) => mudarIdioma(e.target.value);
  $('#ap-scale').oninput = (e) => { niteAparencia.mudar('fontScale', e.target.value); $('#ap-scale-lbl').textContent = Math.round(e.target.value * 100) + '%'; };
  $('#ap-light').onchange = (e) => {
    if (e.target.checked) { safeJsonSet('dgr_antes_leve', { effects: a.effects, wallpaper: a.wallpaper }); niteAparencia.mudar('effects', 'off'); return change('wallpaper', 'none'); }
    const before = safeJson('dgr_antes_leve', {});
    niteAparencia.mudar('effects', before.effects === 'off' ? null : before.effects);
    change('wallpaper', before.wallpaper);
  };
  $('#ap-reset').onclick = async () => {
    if (!(await confirmDialog('Restaurar padrão', 'Tema, cor, fonte, tamanho, fundo e efeitos voltam ao original.', { ok: 'Restaurar' }))) return;
    niteAparencia.restaurar();
    change('theme', null);
  };
}

// ---------------- sobre ----------------
function settingsAbout(box) {
  const apps = S.apps || {}, celular = document.documentElement.classList.contains('iphone');
  const baixar = [
    ['pc', 'monitor', 'Windows', 'Um arquivo só, não precisa instalar.'],
    ['android', 'smartphone', 'Android', 'Baixe no celular e toque no arquivo para instalar.'],
    ['iphone', 'smartphone', 'iPhone', 'Baixe no computador e instale com o Sideloadly, usando o seu Apple ID.']
  ].filter(([t]) => apps[t] && t !== appInstalado?.tipo);
  box.innerHTML = `<h2>Sobre</h2>
    <section class="set-sec"><h3>NiteGR ${esc(S.release)}</h3>
      <p class="muted">${appInstalado ? `${esc(appInstalado.versao)} · ` : ''}conectado em ${esc(S.serverUrl)}</p>
      ${appShell?.setServerUrl ? `<div class="row gap wrap"><button class="btn sm" id="ab-server">${icon('server', 15)} Trocar de servidor</button>${appShell.platform === 'webview2' ? '<button class="btn sm" id="ab-server-default">Voltar ao servidor padrão</button>' : ''}</div>` : ''}
    </section>
    <section class="set-sec"><h3>Atualizações</h3>
      <div id="ab-atualizacao">${situacaoDaVersao()}</div>
      <div class="row gap wrap"><button class="btn sm" id="ab-procurar">${icon('refresh-cw', 15)} Procurar atualização</button><button class="btn sm" data-novidades>${icon('sparkles', 15)} O que mudou</button></div>
    </section>
    ${baixar.length ? `<section class="set-sec"><h3>Baixar o aplicativo</h3><div class="baixar-apps">${baixar.map(([t, ic, nome, como]) => `<a class="baixar-app" href="${esc(S.serverUrl + apps[t].url)}" target="_blank" rel="noopener">${icon(ic, 24)}<span><b>${nome}</b><small class="muted">${como}</small></span>${icon('download', 18)}</a>`).join('')}</div>
      ${apps.pc && !appInstalado && !celular ? `<p class="muted small">SHA-256 <code>${esc(apps.pc.hash.slice(0, 16))}…</code> <button class="link small" id="ab-hash">Copiar</button></p>` : ''}</section>` : ''}
    ${appInstalado ? '' : `<section class="set-sec"><h3>No celular</h3>
      <p class="muted">Use o menu do navegador e escolha “Adicionar à tela inicial” ou “Instalar aplicativo”. Ele abre em tela cheia, com ícone próprio.</p>
      <button class="btn sm ${installPrompt ? '' : 'hidden'}" id="ap-install">${icon('download', 15)} Instalar agora</button></section>`}`;
  $('#ab-procurar').onclick = (e) => procurarAtualizacao(e.currentTarget);
  if ($('#ab-hash')) $('#ab-hash').onclick = () => copyText(S.apps.pc.hash, 'SHA-256 copiado.');
  if ($('#ab-server')) $('#ab-server').onclick = async () => { const v = await promptDialog('Trocar de servidor', { label: 'Endereço', value: S.serverUrl, placeholder: 'https://…', ok: 'Continuar', maxlength: 200 }); if (v) changeServer(v); };
  if ($('#ab-server-default')) $('#ab-server-default').onclick = () => changeServer('');
  const ib = $('#ap-install');
  if (ib) ib.onclick = async () => {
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
  const vol = Math.round(audioEngine.alertVolume * 100);
  box.innerHTML = `<h2>Notificações</h2>
    <section class="set-sec">
      <label class="switch-row"><span><b>Avisos na área de trabalho</b><small class="muted">Quando alguém te menciona ou manda mensagem direta com o app em segundo plano.${perm === 'denied' ? ' Estão bloqueados nas permissões do site ou do sistema.' : ''}</small></span>
        ${perm === 'granted' ? `<input type="checkbox" class="switch" id="nt-on" ${notifyOn() ? 'checked' : ''} />` : perm === 'default' ? '<button class="btn sm" id="nt-ask">Permitir</button>' : `<span class="muted small">${perm === 'denied' ? 'bloqueado' : 'indisponível'}</span>`}</label>
      <label class="switch-row"><span><b>Som de menção e mensagem direta</b><small class="muted">Toca quando você não está vendo a conversa.</small></span><input type="checkbox" class="switch" id="nt-ring" ${audioEngine.ringOn ? 'checked' : ''} /></label>
      <label class="switch-row"><span><b>Sons da chamada</b><small class="muted">Entrada, saída e microfone mutado.</small></span><input type="checkbox" class="switch" id="nt-call" ${audioEngine.callOn ? 'checked' : ''} /></label>
    </section>
    <section class="set-sec"><h3>Volume dos avisos <b id="nt-vol-lbl">${vol}%</b></h3>
      <input type="range" id="nt-vol" min="0" max="100" step="5" value="${vol}" aria-label="Volume dos avisos" />
      <button class="btn sm" id="nt-try">${icon('volume-2', 15)} Ouvir</button>
      <p class="muted small">No modo "Não perturbe" nenhum som ou aviso de mensagem é exibido.</p></section>`;
  if ($('#nt-ask')) $('#nt-ask').onclick = () => Notification.requestPermission().then(() => showSettingsTab('notifications'));
  if ($('#nt-on')) $('#nt-on').onchange = (e) => safeSet('dgr_notify', e.target.checked ? '1' : '0');
  $('#nt-ring').onchange = (e) => audioEngine.setAlerts({ ring: e.target.checked });
  $('#nt-call').onchange = (e) => audioEngine.setAlerts({ call: e.target.checked });
  $('#nt-vol').oninput = (e) => { audioEngine.setAlerts({ volume: e.target.value / 100 }); $('#nt-vol-lbl').textContent = e.target.value + '%'; };
  $('#nt-try').onclick = () => { if (!audioEngine.ringOn) return toast('O som está desligado.', 'error'); audioEngine.playTone('mention'); };
}

// ---------------- atalhos ----------------
function keyLabel(code) { return String(code || '').replace(/^Key/, '').replace(/^Digit/, ''); }
let keyCapture = null;
function stopKeyCapture() {
  if (keyCapture) window.removeEventListener('keydown', keyCapture, true);
  keyCapture = null;
}
function settingsKeys(box) {
  const fixos = [
    ['Buscar conversa, servidor ou ação', 'Ctrl + K'], ['Buscar nesta conversa', 'Ctrl + F'], ['Conversa anterior ou próxima', 'Alt + ↑ ↓'],
    ['Conversa com mensagem nova', 'Alt + Shift + ↑ ↓'], ['Ver os atalhos', 'Ctrl + /'], ['Editar sua última mensagem', '↑'], ['Nova linha na mensagem', 'Shift + Enter'], ['Apagar sem confirmar', 'Shift + clique em Apagar'], ['Fechar o que está aberto', 'Esc']
  ];
  box.innerHTML = `<h2>Atalhos</h2>
    <section class="set-sec"><h3>Você pode mudar</h3><p class="muted small">Clique em um atalho e aperte a nova tecla.</p><div class="keys">
      ${[['ptt', 'Apertar para falar', ''], ['mute', 'Silenciar microfone', 'Ctrl + '], ['deafen', 'Desativar áudio', 'Ctrl + ']].map(([k, l, pre]) => `<div class="key-row"><span>${l}</span><button class="kbd-btn" data-key="${k}">${pre}${esc(keyLabel(voice.keys[k]))}</button></div>`).join('')}
    </div></section>
    <section class="set-sec"><h3>Sempre iguais</h3><div class="keys">${fixos.map(([l, k]) => `<div class="key-row"><span>${l}</span><kbd>${k}</kbd></div>`).join('')}</div></section>`;
  $$('[data-key]').forEach(b => b.onclick = () => {
    stopKeyCapture();
    $$('[data-key]').forEach(x => { x.textContent = `${x.dataset.key === 'ptt' ? '' : 'Ctrl + '}${keyLabel(voice.keys[x.dataset.key])}`; });
    b.textContent = 'Aperte uma tecla…';
    keyCapture = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (['ControlLeft', 'ControlRight'].includes(e.code)) return; // o Ctrl já faz parte do atalho
      stopKeyCapture();
      if (e.key === 'Escape') return showSettingsTab('keys');
      voice.keys[b.dataset.key] = e.code;
      safeJsonSet('dgr_keys', voice.keys);
      showSettingsTab('keys');
    };
    window.addEventListener('keydown', keyCapture, true);
  });
}
