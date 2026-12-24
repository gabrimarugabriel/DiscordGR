// Pedir ajuda sem conseguir entrar: quem perdeu a senha, esqueceu o número ou foi banido.
// Não há conta aberta, então a conversa com a equipe é encontrada por um código guardado pela pessoa.
const VISITA_TIPOS = {
  acesso: ['Não consigo entrar', 'key-round'],
  banimento: ['Fui banido e quero uma revisão', 'gavel']
};
const codigosDeAjuda = () => { const l = safeJson('dgr_ajuda', []); return Array.isArray(l) ? l.filter(x => x && typeof x.codigo === 'string') : []; };
const guardarCodigo = (codigo, kind) => safeJsonSet('dgr_ajuda', [{ codigo, kind, em: Date.now() }, ...codigosDeAjuda().filter(x => x.codigo !== codigo)].slice(0, 5));

function mostrarAjudaNaEntrada() { $('#ver-ajuda')?.classList.toggle('hidden', !codigosDeAjuda().length); }

// O banimento derruba a conexão. Volta sem a sessão, senão o servidor responderia com o banimento de novo.
async function conectarParaAjuda() {
  if (S.socket?.connected) return true;
  if (!S.socket) return ensureConnected();
  const sock = S.socket, token = S.token;
  S.token = '';
  const ligou = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 8000);
    sock.once('connect', () => { clearTimeout(t); resolve(true); });
    sock.connect();
  });
  S.token = token;
  return ligou;
}

async function pedirAjuda({ kind = 'acesso' } = {}) {
  const banido = kind === 'banimento';
  const m = openModal({
    title: banido ? 'Pedir revisão' : 'Não consigo entrar', size: 'sm', cls: 'visita',
    body: `<form>
      <p class="muted">${banido ? 'Conte por que acha que foi um engano. Uma pessoa da equipe vai ler.' : 'Conte o que aconteceu. Uma pessoa da equipe vai ler e tentar ajudar.'}</p>
      ${banido ? '' : `<div class="sup-tipos" role="radiogroup" aria-label="O que aconteceu">${Object.entries(VISITA_TIPOS).map(([k, [nome, ic]]) => `<button type="button" role="radio" aria-checked="${k === kind}" class="sup-tipo ${k === kind ? 'on' : ''}" data-tipo="${k}">${icon(ic, 18)}<span>${nome}</span></button>`).join('')}</div>`}
      <label class="field"><span>Número da sua conta</span><div class="id-input"><span>#</span><input name="conta" inputmode="numeric" maxlength="10" autocomplete="off" placeholder="12" value="${esc(S.me?.id || $('#login-id')?.value.replace(/\D/g, '') || lastUsedId())}" /></div><small class="muted">Não lembra? Deixe em branco e escreva seu nome no app logo abaixo.</small></label>
      <label class="field"><span>O que aconteceu?</span><textarea name="texto" rows="5" maxlength="1000" required></textarea></label>
      <p class="note">${icon('lock', 16)}<span>Nunca escreva sua senha aqui. A equipe não precisa dela.</span></p>
      <p class="auth-erro" role="alert"></p>
      <button class="btn primary wide" type="submit">Enviar para a equipe</button>
      <button type="button" class="link visita-ver">Já tenho um código de resposta</button>
    </form>`
  });
  const form = m.el.querySelector('form');
  m.el.querySelectorAll('[data-tipo]').forEach(b => b.onclick = () => {
    kind = b.dataset.tipo;
    m.el.querySelectorAll('[data-tipo]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
  });
  form.querySelector('.visita-ver').onclick = () => { m.close(); verAjuda(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    erroNoForm(form, ' ');
    setBusy(form, true);
    const r = await conectarParaAjuda()
      ? await rpc('support:guest', { kind, idConta: form.elements.conta.value, text: form.elements.texto.value, device: aparelhoAtual() }, { silent: true })
      : { error: 'timeout' };
    setBusy(form, false);
    if (!r.ok) return erroNoForm(form, r.error === 'timeout' ? 'O servidor não respondeu. Tente de novo em alguns segundos.' : r.error);
    guardarCodigo(r.protocolo, kind);
    mostrarAjudaNaEntrada();
    m.el.querySelector('.modal-body').innerHTML = `<p>Seu pedido chegou na equipe.</p>
      <div class="secret-row"><code class="secret big" data-nt>${esc(r.protocolo)}</code><button class="btn sm" data-copiar>${icon('copy', 15)} Copiar</button></div>
      <p><b>Guarde este código. É com ele que você vê a resposta.</b></p>
      <p class="muted">Ele também fica salvo neste aparelho. Volte à tela de entrada mais tarde e toque em Ver resposta da equipe.</p>
      <button class="btn primary wide" data-fechar>Entendi</button>`;
    m.el.querySelector('[data-copiar]').onclick = () => copyText(r.protocolo, 'Código copiado.');
    m.el.querySelector('[data-fechar]').onclick = m.close;
  };
}

function verAjuda() {
  const m = openModal({ title: 'Resposta da equipe', size: 'sm', cls: 'visita', body: '<div></div>' });
  const caixa = m.el.querySelector('.modal-body');

  function escolher(aviso = '', digitado = '') {
    const salvos = codigosDeAjuda();
    caixa.innerHTML = `${salvos.length ? `<div class="visita-salvos">${salvos.map(x => `<button class="hoje-linha" data-codigo="${esc(x.codigo)}"><span class="hoje-texto"><b>${VISITA_TIPOS[x.kind]?.[0] || 'Pedido de ajuda'}</b><span data-nt>${esc(x.codigo)}</span></span><small class="muted">${esc(fmtStamp(x.em))}</small></button>`).join('')}</div>` : ''}
      <form><label class="field"><span>${salvos.length ? 'Ou digite outro código' : 'Digite o código que você guardou'}</span><input name="codigo" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKMN" value="${esc(digitado)}" required /></label>
      <p class="auth-erro" role="alert">${esc(aviso)}</p><button class="btn primary wide" type="submit">Ver resposta</button></form>`;
    caixa.querySelectorAll('[data-codigo]').forEach(b => b.onclick = () => { b.disabled = true; abrir(b.dataset.codigo); });
    caixa.querySelector('form').onsubmit = (e) => { e.preventDefault(); setBusy(e.target, true); abrir(e.target.elements.codigo.value); };
  }

  async function abrir(codigo) {
    const r = await conectarParaAjuda() ? await rpc('support:guest-read', { protocolo: codigo }, { silent: true }) : { error: 'timeout' };
    if (!m.el.isConnected) return;
    if (!r.ok) return escolher(r.error === 'timeout' ? 'O servidor não respondeu. Tente de novo em alguns segundos.' : r.error, codigo);
    mostrar(codigo, r.pedido);
  }

  function mostrar(codigo, t) {
    const respondeu = t.replies.some(x => x.by === 'equipe');
    caixa.innerHTML = `<div class="row between"><b>${VISITA_TIPOS[t.kind]?.[0] || 'Pedido de ajuda'}</b>${situacaoHtml(t.status)}</div>
      ${respondeu ? '' : '<p class="muted">A equipe ainda não respondeu. Volte mais tarde com o mesmo código.</p>'}
      <div class="ped-corpo">${conversaHtml(t, false)}
        <div class="ped-resposta"><textarea rows="2" maxlength="1000" aria-label="Escreva para a equipe" placeholder="Escreva para a equipe"></textarea><button class="btn sm primary" data-enviar>Enviar</button></div></div>
      <div class="row between"><button class="btn sm" data-outro>Ver outro código</button><button class="btn sm" data-atualizar>${icon('refresh-cw', 15)} Atualizar</button></div>`;
    const campo = caixa.querySelector('textarea');
    caixa.querySelector('[data-outro]').onclick = () => escolher();
    caixa.querySelector('[data-atualizar]').onclick = (e) => { e.currentTarget.disabled = true; abrir(codigo); };
    caixa.querySelector('[data-enviar]').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      const r = await conectarParaAjuda() ? await rpc('support:guest-reply', { protocolo: codigo, text: campo.value }, { silent: true }) : { error: 'Sem conexão.' };
      b.disabled = false;
      if (r.ok) return mostrar(codigo, r.pedido);
      toast(r.error === 'timeout' ? 'O servidor não respondeu. Tente de novo em alguns segundos.' : r.error, 'error');
    };
  }
  escolher();
}

// ---------- o que a equipe vê no painel ----------
// Os sinais ajudam a decidir, mas nenhum prova quem está pedindo.
function sinaisDaVisita(v) {
  const sinal = (bom, texto) => `<p class="hoje-saude ${bom ? 'bom' : ''}">${icon(bom ? 'check' : 'triangle-alert', 17)}<span>${texto}</span></p>`;
  if (!v.idConta) return `<div class="visita-sinais">${sinal(false, 'A pessoa não lembra o número da conta. Pergunte o nome dela no app e quem são os amigos.')}</div>`;
  if (!v.contaExiste) return `<div class="visita-sinais">${sinal(false, `Não existe conta com o número #${esc(v.idConta)}.`)}</div>`;
  return `<div class="visita-sinais">
    ${v.daEquipe ? sinal(false, 'Esta conta é da equipe. Nunca passe uma senha nova por aqui.') : ''}
    ${sinal(v.aparelhoConhecido, v.aparelhoConhecido ? 'Pediu de um aparelho que já usou esta conta.' : 'Aparelho nunca visto nesta conta. Desconfie.')}
    ${sinal(v.ipConhecido, v.ipConhecido ? 'Pediu de uma internet que já usou esta conta.' : 'Internet nunca vista nesta conta.')}
    <p class="muted small">Esses sinais ajudam, mas não provam quem é. Na dúvida, pergunte algo que só o dono da conta saberia.</p>
    <div class="row"><button class="btn sm" data-ver-conta="${esc(v.idConta)}">Ver conta #${esc(v.idConta)}</button></div></div>`;
}
