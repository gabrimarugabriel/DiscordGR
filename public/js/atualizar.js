// Atualizações: a versão do aplicativo instalado, o botão que atualiza e o quadro "O que mudou".
// A interface vem do servidor e se atualiza sozinha (main.js). Aqui fica o programa em volta dela:
// NiteGR.exe, app do Android e app do iPhone.
const appInstalado = (() => {
  if (appShell?.shellVersion) return { tipo: 'pc', versao: appShell.shellVersion };
  const tipo = window.Capacitor?.getPlatform?.();
  if (tipo !== 'android' && tipo !== 'ios') return null;
  // os apps de celular até o 4.0.0 não diziam a versão
  return { tipo: tipo === 'ios' ? 'iphone' : 'android', versao: navigator.userAgent.match(/NiteGRApp\/([\d.]+)/)?.[1] || '4.0.0' };
})();
function appNovo(apps = S.apps) {
  const novo = appInstalado && apps?.[appInstalado.tipo];
  return novo && compareVersions(appInstalado.versao, novo.versao) < 0 ? novo : null;
}
const abrirDownload = (url) => window.open(S.serverUrl + url, '_blank', 'noopener');

const atualizacao = { feito: null };
function atualizarApp() {
  const novo = appNovo();
  if (!novo) return;
  if (appInstalado.tipo === 'pc') {
    if (!appShell.update) return abrirDownload(novo.url); // programa antigo: baixa e abre o novo
    if (voice.channelId || chamada.atual) return toast('Saia da call antes de atualizar.', 'error');
    atualizacao.feito = 0;
    appShell.update();
    return desenharAtualizacao();
  }
  if (appInstalado.tipo === 'android') {
    abrirDownload(novo.url);
    return toast('Quando o download terminar, toque no arquivo para instalar por cima. Sua conta continua no app.');
  }
  openModal({
    title: 'Atualizar no iPhone', size: 'sm',
    body: '<p>A Apple não deixa este tipo de app se instalar sozinho. Baixe o arquivo novo em um computador e instale pelo Sideloadly por cima do atual, com o mesmo Apple ID. Sua conta continua no app.</p>',
    actions: [{ label: 'Agora não' }, { label: 'Baixar o arquivo', kind: 'primary', fn: () => abrirDownload(novo.url) }]
  });
}
// o NiteGR.exe conta como está indo
window.niteAtualizando = ({ feito, pronto, erro }) => {
  if (erro) {
    atualizacao.feito = null;
    toast('Não deu para atualizar sozinho. Vou abrir o download do programa novo.', 'error');
    const novo = appNovo();
    if (novo) abrirDownload(novo.url);
  } else atualizacao.feito = pronto ? 100 : feito;
  desenharAtualizacao();
};
function desenharAtualizacao() {
  const novo = appNovo(), quieto = Number(safeGet('dgr_app_depois') || 0) > Date.now();
  let bar = $('#shell-bar');
  if (!novo || (quieto && atualizacao.feito === null)) bar?.remove();
  else {
    if (!bar) { bar = document.createElement('div'); bar.id = 'shell-bar'; bar.className = 'update-bar shell'; document.body.appendChild(bar); }
    const indo = atualizacao.feito !== null;
    bar.innerHTML = `${icon('download', 16)}<span>${indo ? (atualizacao.feito >= 100 ? 'Pronto. O NiteGR vai abrir de novo.' : `Baixando a atualização: ${atualizacao.feito}%`) : 'Saiu uma versão nova do aplicativo.'}</span>
      ${indo ? `<i class="barra-atualizacao" style="--p:${atualizacao.feito}%"></i>` : '<button class="btn sm primary" data-app-atualizar>Atualizar aplicativo</button><button class="btn sm" data-app-depois>Depois</button>'}`;
  }
  const lugar = $('#ab-atualizacao');
  if (lugar) lugar.innerHTML = situacaoDaVersao();
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-app-atualizar]')) atualizarApp();
  if (e.target.closest('[data-app-depois]')) { safeSet('dgr_app_depois', String(Date.now() + 86400000)); desenharAtualizacao(); }
  if (e.target.closest('[data-recarregar]')) doReload();
  if (e.target.closest('[data-novidades]')) mostrarNovidades();
});

// ---------- Configurações › Sobre ----------
function situacaoDaVersao() {
  if (S.updatePending) return `<p>Tem uma versão nova do NiteGR esperando.</p><button class="btn primary" data-recarregar>${icon('refresh-cw', 16)} Atualizar agora</button>`;
  if (atualizacao.feito !== null) return `<p>Baixando a atualização: ${atualizacao.feito}%</p>`;
  if (appNovo()) return `<p>Saiu uma versão nova do aplicativo.</p><button class="btn primary" data-app-atualizar>${icon('download', 16)} Atualizar aplicativo</button>`;
  return `<p class="muted">${icon('check', 16)} Você está com a versão mais nova.</p>`;
}
async function procurarAtualizacao(botao) {
  botao.disabled = true;
  try {
    const v = await (await fetch(S.serverUrl + '/api/version', { cache: 'no-store', signal: AbortSignal.timeout(15000) })).json();
    S.apps = v.apps;
    safeSet('dgr_app_depois', '0');
    if (v.version !== S.loadedVersion) updateAvailable();
    desenharAtualizacao();
    if (!S.updatePending && !appNovo()) toast('Nenhuma atualização por enquanto.');
  } catch { toast('Não deu para falar com o servidor. Tente de novo.', 'error'); }
  botao.disabled = false;
}

// ---------- O que mudou ----------
let oQueMudou = null;
async function lerNovidades() {
  if (!oQueMudou) oQueMudou = await (await fetch(`${S.serverUrl}/novidades.json?v=${S.loadedVersion || ''}`)).json();
  return oQueMudou;
}
async function mostrarNovidades() {
  let n;
  try { n = await lerNovidades(); } catch { return toast('Não deu para abrir as novidades agora.', 'error'); }
  safeSet('dgr_novidades', n.id);
  openModal({
    title: 'O que mudou', cls: 'novidades',
    body: `<p class="nov-versao">NiteGR ${esc(n.versao)}</p><ul>${n.itens.map(i => `<li><span class="nov-ic">${icon(i.icone, 20)}</span><div><b>${esc(i.titulo)}</b><p>${esc(i.texto)}</p></div></li>`).join('')}</ul>`,
    actions: [{ label: 'Entendi', kind: 'primary' }]
  });
}
// Uma vez por versão, para quem já usava. Conta recém-criada não precisa saber o que mudou.
async function avisarNovidades() {
  if (safeGet('dgr_primeira_vez') === '1' || modalStack.length) return;
  const visto = safeGet('dgr_novidades');
  let n;
  try { n = await lerNovidades(); } catch { return; }
  if (visto === n.id) return;
  if (Date.now() - (S.me?.createdAt || Date.now()) < 86400000) return safeSet('dgr_novidades', n.id);
  if (!voice.channelId && !chamada.atual && !modalStack.length) mostrarNovidades();
}
