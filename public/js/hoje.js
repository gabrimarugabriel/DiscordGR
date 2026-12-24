// Primeira aba do painel: o que está esperando a equipe hoje, em palavras simples.
// Aprovar Pix e responder pedidos continuam nas abas deles; aqui só se resolve denúncia.
const numeroAdm = () => (S.me?.isPlatformAdmin && S.pendencias ? S.pendencias.pix + S.pendencias.denuncias + S.pendencias.pedidos : 0);
const seloAdm = () => { const n = numeroAdm(); return n ? `<span class="pill-badge">${n > 99 ? '99+' : n}</span>` : ''; };
function irParaAdm(aba) { A.tab = aba; openAdmin(); }

function aoMudarPendencias(p) {
  S.pendencias = p;
  queueRender(renderRail);
  if (S.view === 'admin' && A.tab === 'hoje' && $('#adm-body')) admHoje($('#adm-body'));
}
function aoChegarNovidade({ texto }) {
  if (!S.me?.isPlatformAdmin) return;
  toast(texto);
  desktopNotify('Novidade para a equipe', texto, () => irParaAdm('hoje'));
}

const HOJE_VEREDITO = { sexual: 'Conteúdo sexual', gore: 'Violência' };
let hojeVez = 0;
async function admHoje(body) {
  const vez = ++hojeVez;
  if (!body.childElementCount) body.innerHTML = `<div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`;
  const r = await rpc('admin:hoje', {}, { silent: true });
  if (vez !== hojeVez || A.tab !== 'hoje' || !body.isConnected) return;
  if (!r.ok) { body.innerHTML = `<p class="muted pad">${esc(r.error === 'timeout' ? 'O servidor não respondeu. Tente de novo em alguns segundos.' : r.error)}</p>`; return; }
  await Promise.all([...r.pix, ...r.denuncias.map(d => ({ uid: d.targetId })), ...r.pedidos, ...r.bloqueios].filter(x => x.uid).map(x => comPerfil(x.uid))); // as fotos, antes de desenhar
  if (vez !== hojeVez || A.tab !== 'hoje' || !body.isConnected) return;
  S.pendencias = r.pendencias;
  renderRail();
  const n = r.pendencias, total = numeroAdm();
  body.innerHTML = `<div class="adm-page hoje">
    ${total ? `<h2 class="hoje-titulo">${total === 1 ? 'Uma coisa espera por você' : `${total} coisas esperam por você`}</h2>` : emptyState('clock', 'Tudo em dia. Pode descansar.', 'Pagamentos, denúncias e pedidos de ajuda aparecem aqui quando chegarem.')}
    ${r.saude.semChave ? hojeChaveHtml() : ''}
    ${n.pix ? hojeCartao(n.pix, n.pix === 1 ? 'pagamento para conferir' : 'pagamentos para conferir', 'pix', 'Conferir', `<p class="muted small">Abra o extrato do seu banco e procure o valor. Só aprove depois de ver o dinheiro na conta.</p>
      ${r.pix.map(o => hojeLinha(o.uid, o.name, `${Number(o.amount).toLocaleString(LOCAL, { style: 'currency', currency: 'BRL' })} · ${o.plano} · ${o.txid || ''}`, o.paidAt, '', 'pix')).join('')}`) : ''}
    ${n.denuncias ? hojeCartao(n.denuncias, n.denuncias === 1 ? 'denúncia' : 'denúncias', '', '', r.denuncias.map(hojeDenunciaHtml).join('') + (n.denuncias > r.denuncias.length ? '<p class="muted small">Estas são as mais antigas. As outras aparecem quando você resolver estas.</p>' : '')) : ''}
    ${n.pedidos ? hojeCartao(n.pedidos, n.pedidos === 1 ? 'pedido de ajuda' : 'pedidos de ajuda', 'support', 'Responder', r.pedidos.map(t => hojeLinha(t.uid, t.name, t.title, t.createdAt, t.id)).join('')) : ''}
    ${n.bloqueios ? `<article class="adm-card"><header>${icon('shield-alert', 17)}<h3>Imagens bloqueadas nas últimas 24 horas</h3></header>
      <p class="muted small">O app já cuidou disso sozinho. Só olhe se achar que foi engano.</p>
      ${r.bloqueios.map(f => hojeLinha(f.uid, f.name, `${HOJE_VEREDITO[f.verdict] || f.verdict} · ${f.banido ? 'conta banida' : 'imagem recusada'}`, f.createdAt)).join('')}
      <div class="row end"><button class="btn sm" data-aba-adm="${r.bloqueios.some(f => f.banido) ? 'bans' : 'platform'}">Ver as imagens</button></div></article>` : ''}
    ${r.ideias.abertas ? `<article class="adm-card hoje-espera"><header>${icon('sparkles', 17)}<h3>Mural de ideias</h3><button class="btn sm" data-act="mural">Abrir o mural</button></header>
      <p><span>${r.ideias.abertas === 1 ? 'Uma ideia sem resposta.' : `${r.ideias.abertas} ideias sem resposta.`}</span> <span>A mais pedida:</span> <b data-nt>${esc(r.ideias.topo)}</b></p></article>` : ''}
    <article class="adm-card"><header>${icon('activity', 17)}<h3>Saúde</h3></header>${hojeSaudeHtml(r.saude)}</article>
    <article class="adm-card"><header>${icon('chart-column', 17)}<h3>Últimos 14 dias</h3></header>
      ${hojeBarras('Contas novas', 'Quantas pessoas criaram conta em cada dia.', r.dias, 'contas')}
      ${hojeBarras('Última visita', 'Em que dia cada pessoa apareceu pela última vez.', r.dias, 'visitas')}
    </article>
  </div>`;
  body.onclick = (e) => hojeClique(e, body, r);
}

const hojeCartao = (n, nome, aba, acao, dentro) => `<article class="adm-card hoje-espera">
  <header><b class="hoje-numero">${n}</b><h3>${nome}</h3>${aba ? `<button class="btn sm primary" data-aba-adm="${aba}">${acao}</button>` : ''}</header>${dentro}</article>`;
const hojeLinha = (uid, nome, texto, quando, pedido = '', aba = '') => `<button class="hoje-linha" ${aba ? `data-aba-adm="${aba}"` : pedido ? `data-pedido="${esc(pedido)}"` : `data-conta="${esc(uid)}"`}>
  ${uid ? avatarHtml(uid, 32) : `<span class="hoje-sem-login">${icon('key-round', 17)}</span>`}
  <span class="hoje-texto"><span>${nome ? `<b data-nt>${esc(nome)}</b> <small data-nt>#${esc(uid)}</small>` : '<b>Sem login</b>'}</span><span>${esc(texto)}</span></span><small class="muted">${esc(fmtStamp(quando))}</small></button>`;

function hojeDenunciaHtml(d) {
  const antes = d.antes.vezes === 0 ? 'É a primeira denúncia contra esta pessoa.'
    : d.antes.vezes === 1 ? 'Já teve 1 denúncia antes desta.' : `Já teve ${d.antes.vezes} denúncias antes desta.`;
  const agiu = d.antes.vezes ? (d.antes.agiu === 0 ? 'A equipe não precisou fazer nada.' : d.antes.agiu === 1 ? 'A equipe agiu em 1.' : `A equipe agiu em ${d.antes.agiu}.`) : '';
  const abertas = d.abertas === 1 ? 'Tem mais 1 esperando.' : d.abertas ? `Tem mais ${d.abertas} esperando.` : '';
  return `<section class="hoje-denuncia" data-denuncia="${esc(d.id)}">
    <header>${avatarHtml(d.targetId, 36)}<div><b data-nt>${esc(d.targetName)}</b> <small class="muted" data-nt>#${esc(d.targetId)}</small><small class="muted">${esc(fmtStamp(d.createdAt))}</small></div>${d.category ? `<span class="tag">${esc(d.category)}</span>` : ''}</header>
    ${d.messageContent ? `<blockquote class="quote-box" data-nt>${esc(semMarca(d.messageContent) || 'anexo')}</blockquote>` : '<p class="muted small">Quem denunciou não apontou uma mensagem.</p>'}
    ${d.reason ? `<p><small class="muted">O que contaram:</small><br><span data-nt>${esc(d.reason)}</span></p>` : ''}
    <p class="muted small"><span>Quem denunciou:</span> <span data-nt>${esc(d.reporterName)} #${esc(d.reporterId)}</span></p>
    <p class="small"><span>${antes}</span> <span>${agiu}</span> <span>${abertas}</span></p>
    <div class="row gap wrap"><button class="btn sm" data-faz="silenciar">Silenciar 1 dia</button><button class="btn sm danger" data-faz="banir">Banir 7 dias</button><button class="btn sm" data-conta="${esc(d.targetId)}">Ver conta</button><button class="btn sm" data-faz="nada">Não precisa de nada</button></div>
  </section>`;
}

// O plano grátis reinicia (e apaga tudo) quando se salva uma variável: por isso o backup vem primeiro.
function hojeChaveHtml() {
  return `<article class="adm-card danger hoje-chave"><header>${icon('triangle-alert', 17)}<h3>Proteja a sua conta de dono</h3></header>
    <p>Este servidor apaga tudo quando reinicia. Sem uma chave do dono, a primeira pessoa que criar uma conta depois disso vira dona do NiteGR no seu lugar.</p>
    <p><b>Como resolver, uma vez só:</b></p>
    <ol>
      <li>Baixe um backup agora. O último passo reinicia o servidor e apaga tudo.</li>
      <li>Entre no site da hospedagem (o Render), abra o serviço do NiteGR e toque em Environment.</li>
      <li>Crie uma variável com o nome abaixo. No valor, invente uma senha só sua, com 8 letras e números ou mais. Anote essa senha.</li>
      <li>Salve e espere o servidor voltar. Na tela de entrada, toque em Restaurar backup e use o arquivo que você baixou. Ele vai pedir essa senha nova.</li>
    </ol>
    <div class="secret-row"><code class="secret" data-nt>NITEGR_CHAVE_DONO</code><button class="btn sm" data-copiar-chave>${icon('copy', 15)} Copiar nome</button></div>
    <div class="row end"><button class="btn primary" data-backup>${icon('download', 15)} Baixar backup</button></div></article>`;
}

function hojeSaudeHtml(s) {
  const linha = (bom, texto) => `<p class="hoje-saude ${bom ? 'bom' : ''}">${icon(bom ? 'check' : 'triangle-alert', 17)}<span>${texto}</span></p>`;
  return `${linha(s.gravando, s.gravando ? 'As mensagens estão sendo guardadas normalmente.' : 'O servidor não está conseguindo guardar as mensagens novas. O disco pode estar cheio.')}
    ${linha(s.turn, s.turn ? 'As ligações funcionam entre redes diferentes.' : 'Ligações entre redes diferentes podem falhar. Na mesma casa ou no mesmo Wi-Fi elas funcionam.')}
    ${avisoDeBackup(s)}
    ${S.me.isFixedAdmin ? `<div class="row end"><button class="btn sm" data-backup>${icon('download', 15)} Baixar backup</button></div>` : ''}`;
}

function hojeBarras(nome, explica, dias, campo) {
  const maior = Math.max(1, ...dias.map(d => d[campo])), total = dias.reduce((a, d) => a + d[campo], 0);
  return `<section class="hoje-grafico"><h4>${nome} <b>${fmtNum(total)}</b></h4><p class="muted small">${explica}</p>
    <ol class="hoje-barras">${dias.map(d => { const dia = new Date(d.em); return `<li title="${esc(FMT.dia.format(dia))}"><b>${fmtNum(d[campo])}</b><i style="height:${d[campo] ? Math.max(6, Math.round(d[campo] / maior * 72)) : 2}px"></i><small>${dia.getDate()}</small></li>`; }).join('')}</ol></section>`;
}

async function hojeClique(e, body, r) {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.abaAdm) { if (b.dataset.abaAdm === 'pix') A.pixFilter = 'pending'; return irParaAdm(b.dataset.abaAdm); }
  if (b.dataset.pedido) { Object.assign(pedAdm, { situacao: 'abertos', tipo: '', aberto: b.dataset.pedido }); return irParaAdm('support'); }
  if (b.dataset.conta) return admInspect(b.dataset.conta);
  if (b.dataset.copiarChave !== undefined) return copyText('NITEGR_CHAVE_DONO', 'Nome copiado.');
  if (b.dataset.backup !== undefined) { if (await baixarBackup(b, true) && A.tab === 'hoje' && body.isConnected) admHoje(body); return; }
  const faz = b.dataset.faz, d = r.denuncias.find(x => x.id === b.closest('[data-denuncia]')?.dataset.denuncia);
  if (!faz || !d) return;
  if (faz === 'banir' && !(await confirmDialog('Banir por 7 dias', `${d.targetName} #${d.targetId} sai do app agora e só volta a entrar daqui a 7 dias.`, { ok: 'Banir 7 dias', danger: true }))) return;
  const botoes = [...b.parentElement.querySelectorAll('button')];
  botoes.forEach(x => { x.disabled = true; });
  // o motivo aparece para a pessoa banida: nada do que o denunciante escreveu vai junto
  const punido = faz === 'silenciar' ? await rpc('admin:mute', { id: d.targetId, minutes: 1440 })
    : faz === 'banir' ? await rpc('admin:ban', { id: d.targetId, scope: { account: true }, minutes: 10080, reason: 'Denúncia analisada pela equipe' }) : { ok: true };
  const fim = punido.ok && await rpc('report:resolve', { reportId: d.id, resultado: faz === 'nada' ? 'nada' : 'agiu' });
  if (fim?.ok) return admHoje(body);
  botoes.forEach(x => { x.disabled = false; });
}
