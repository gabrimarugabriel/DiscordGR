// Loja de itens de perfil e página do GR.
const shopState = { cat: 'all', busca: '', ordem: 'padrao', cabe: false, pixOrders: [], pixOrdersKey: '', pixKeyVal: '' };

function myTier() { return S.me.grInfo?.tier || 'none'; }
function tierDiscount() { return S.shop.grTiers[myTier()]?.discount || 0; }

function itemPrice(item) {
  let p = item.price;
  const featured = S.shop.featured.items.includes(item.id);
  if (featured) p = Math.round(p * (1 - S.shop.featured.discount));
  p = Math.round(p * (1 - tierDiscount()));
  return { price: p, original: item.price, discounted: p !== item.price, featured };
}

// quanto falta para comprar, e em quanto tempo online isso entra (20 cristais por minuto, vezes o plano)
const falta = (preco) => Math.max(0, preco - S.me.points);
function tempoAte(n) {
  const min = Math.ceil(n / (20 * (S.shop.grTiers[myTier()]?.multiplier || 1)));
  return min < 60 ? `cerca de ${min} min` : `cerca de ${fmtNum(Math.round(min / 60))} h`;
}
const faltaTexto = (preco) => `Faltam ${fmtNum(falta(preco))} cristais · ${tempoAte(falta(preco))} online`;
const avisarFalta = (preco) => toast(`Faltam ${fmtNum(falta(preco))} cristais.`, 'error');

function bundleInfo(b) {
  const items = b.items.map(shopItem).filter(Boolean);
  const total = items.reduce((a, i) => a + i.price, 0);
  return { items, total, price: Math.round(total * (1 - b.discount) * (1 - tierDiscount())) };
}

function itemPreviewHtml(item) {
  const me = S.me;
  switch (item.category) {
    case 'frame': return `<div class="prev-center">${previewAvatar({ ...me, equipped: { frame: item.id } }, 64)}</div>`;
    case 'theme': return `<div class="prev-theme pcard ${item.id}"><div class="pc-banner"></div><div class="prev-lines"><i></i><i></i></div></div>`;
    case 'effect': return `<div class="prev-theme pcard ${me.equipped?.theme || ''}"><div class="pc-banner"><div class="fx ${item.id}"></div></div><div class="prev-lines"><i></i><i></i></div></div>`;
    case 'nameColor': return `<div class="prev-center"><span class="uname big ${item.id}">${esc(me.displayName)}</span></div>`;
    case 'badge': return `<div class="prev-center"><span class="prev-badge r-${item.rarity}">${item.image ? `<img src="${esc(asset(item.image))}" alt="" loading="lazy" decoding="async" />` : icon(item.icon, 30)}</span></div>`;
    case 'bubble': return `<div class="prev-msg msg ${item.id}"><div class="msg-gutter">${previewAvatar(me, 26)}</div><div class="msg-body"><b>${esc(me.displayName)}</b><div>bora jogar?</div></div></div>`;
    case 'sound': return `<div class="prev-center"><button class="sound-play" data-play="${esc(item.id)}" title="Ouvir">${icon('volume-2', 22)}</button></div>`;
    case 'nameplate': return `<div class="prev-np"><div class="member np ${esc(item.id)}">${previewAvatar(me, 30)}<div class="member-text"><span class="member-name"><span class="uname ${esc(me.equipped?.nameColor || '')}">${esc(me.displayName)}</span></span><small>${esc(me.customStatus || 'online')}</small></div></div></div>`;
    default: return '';
  }
}

function itemCardHtml(item) {
  const owned = S.me.inventory.includes(item.id);
  const equipped = S.me.equipped?.[item.category] === item.id;
  const pr = itemPrice(item);
  const grLocked = item.grOnly && myTier() === 'none';
  const rar = S.shop.rarities[item.rarity];
  let action;
  if (owned && item.category === 'sound') action = `<span class="owned-tag">${icon('check', 14)} Na soundboard</span>`;
  else if (owned) action = `<button class="btn sm ${equipped ? '' : 'primary'}" data-shop="equip" data-id="${esc(item.id)}">${equipped ? 'Remover' : 'Usar'}</button>`;
  else if (grLocked) action = `<button class="btn sm gr-btn" data-act="gr">${icon('gem', 14)} Só com GR</button>`;
  else action = `<button class="btn sm primary" data-shop="buy" data-id="${esc(item.id)}">${icon('gem', 14)} ${fmtNum(pr.price)}</button>`;
  return `<article class="item ${equipped ? 'equipped' : ''}" data-item="${esc(item.id)}" style="--rar:${rar.color}">
    <div class="item-prev">${itemPreviewHtml(item)}${item.grOnly ? `<span class="gr-flag">${icon('gem', 12)} GR</span>` : ''}${pr.featured && !owned ? '<span class="sale-flag">−20%</span>' : ''}</div>
    <div class="item-info">
      <div class="item-name">${esc(item.name)}</div>
      <div class="item-meta"><span class="rarity">${esc(rar.label)}</span>${!owned && pr.discounted ? `<s>${fmtNum(pr.original)}</s>` : ''}</div>
    </div>
    <div class="item-act">${action}</div>
  </article>`;
}

const podeComBolso = (i) => !S.me.inventory.includes(i.id) && !(i.grOnly && myTier() === 'none') && itemPrice(i).price <= S.me.points;
// o miolo da Loja: é só ele que muda enquanto a pessoa busca ou filtra
function gradeDaLoja() {
  const { cat, busca, ordem } = shopState, meus = cat === 'owned', cabe = shopState.cabe && !meus, alvo = semAcento(busca).trim();
  if (cat === 'bundles') return `<div class="bundle-grid">${S.shop.bundles.map(b => { const bi = bundleInfo(b); const ownedAll = bi.items.every(i => S.me.inventory.includes(i.id)); return `<article class="bundle"><div class="bundle-prev">${bi.items.map(i => `<div class="bp">${itemPreviewHtml(i)}</div>`).join('')}</div><div class="bundle-info"><h3>${esc(b.name)}</h3><p class="muted small">${esc(b.desc)}</p><div class="bundle-price"><s>${fmtNum(bi.total)}</s><b>${icon('gem', 14)} ${fmtNum(bi.price)}</b><span class="sale-flag inline">−${Math.round(b.discount * 100)}%</span></div></div><button class="btn ${ownedAll ? '' : 'primary'}" ${ownedAll ? 'disabled' : ''} data-shop="bundle" data-id="${esc(b.id)}">${ownedAll ? 'Já é seu' : 'Comprar pacote'}</button></article>`; }).join('')}</div>`;
  const filtrando = alvo || ordem !== 'padrao' || cabe;
  if (cat === 'all' && !filtrando) return Object.entries(S.shop.categories).map(([k, v]) => `<section class="shop-sec"><header><h2>${esc(v.label)}</h2><p class="muted small">${esc(v.desc)}</p></header><div class="item-grid">${S.shop.items.filter(i => i.category === k && !i.hidden).map(itemCardHtml).join('')}</div></section>`).join('');
  let items = S.shop.items.filter(i => meus ? S.me.inventory.includes(i.id) : (cat === 'all' ? !i.hidden : i.category === cat && (!i.hidden || S.me.inventory.includes(i.id))));
  if (alvo) items = items.filter(i => semAcento(`${i.name} ${i.desc} ${S.shop.categories[i.category]?.label || ''}`).includes(alvo));
  if (cabe) items = items.filter(podeComBolso);
  if (ordem !== 'padrao') items.sort((a, b) => (itemPrice(a).price - itemPrice(b).price) * (ordem === 'menor' ? 1 : -1));
  if (!items.length && (alvo || cabe)) return emptyState('shopping-bag', 'Nada encontrado', 'Tente outra palavra ou tire os filtros.', '<button class="btn" data-limpar-busca>Limpar</button>');
  return `<div class="item-grid">${items.map(itemCardHtml).join('') || emptyState('shopping-bag', 'Nada por aqui ainda', 'Os itens que você comprar aparecem aqui.')}</div>`;
}

function filtrosDaLoja() {
  if (shopState.cat === 'bundles') return '';
  const opcao = (v, nome) => `<option value="${v}" ${shopState.ordem === v ? 'selected' : ''}>${nome}</option>`;
  return `<div class="row gap wrap" id="loja-filtros" style="margin-bottom:16px">
      <input type="search" id="loja-busca" maxlength="40" autocomplete="off" placeholder="Buscar na Loja" aria-label="Buscar na Loja" style="flex:1 1 200px;width:auto" />
      <select id="loja-ordem" aria-label="Ordem dos itens" style="flex:0 1 auto;width:auto">${opcao('padrao', 'Ordem da Loja')}${opcao('menor', 'Menor preço')}${opcao('maior', 'Maior preço')}</select>
      ${shopState.cat === 'owned' ? '' : `<button type="button" class="chip ${shopState.cabe ? 'active' : ''}" id="loja-cabe" aria-pressed="${shopState.cabe}">Cabe no bolso</button>`}
    </div>`;
}
function bindFiltros(view) {
  const busca = view.querySelector('#loja-busca'), ordem = view.querySelector('#loja-ordem'), cabe = view.querySelector('#loja-cabe');
  if (!busca) return;
  busca.value = shopState.busca;
  busca.oninput = () => { shopState.busca = busca.value; trocarGrade(); };
  ordem.onchange = () => { shopState.ordem = ordem.value; trocarGrade(); };
  if (cabe) cabe.onclick = () => {
    shopState.cabe = !shopState.cabe;
    cabe.classList.toggle('active', shopState.cabe);
    cabe.setAttribute('aria-pressed', String(shopState.cabe));
    trocarGrade();
  };
}
function trocarGrade() {
  const grade = $('#shop-grade');
  if (!grade) return;
  grade.innerHTML = gradeDaLoja();
  bindShop(grade);
}

function renderShop() {
  const view = $('#view-shop');
  // a carteira e o catálogo redesenham a página: quem está buscando não perde o campo
  const antes = view.querySelector('#loja-busca'), cursor = antes && antes === document.activeElement ? [antes.selectionStart, antes.selectionEnd] : null;
  const cats = [['all', 'Tudo'], ...Object.entries(S.shop.categories).map(([k, v]) => [k, v.label]), ['bundles', 'Pacotes'], ['owned', 'Meus itens']];
  const featured = S.shop.featured.items.map(shopItem).filter(Boolean);
  const msLeft = (S.shop.featured.day + 1) * 86400000 - Date.now();

  view.innerHTML = `<div class="shop">
    <div class="shop-hero">
      <div class="wallet-big"><span class="muted small">Seus cristais</span><div>${icon('gem', 26)}<b class="wallet-amount">${fmtNum(S.me.points)}</b></div>
        <p class="muted small">+20 por minuto online · +3 por mensagem · recompensa diária${myTier() !== 'none' ? ` · seu GR multiplica por ${S.shop.grTiers[myTier()].multiplier}` : ''}</p></div>
      <div class="featured">
        <div class="featured-head"><h2>Destaques de hoje</h2><span class="muted small">${icon('clock', 13)} troca em ${Math.max(1, Math.round(msLeft / 3600000))} h</span></div>
        <div class="featured-row">${featured.map(itemCardHtml).join('')}</div>
      </div>
    </div>
    <nav class="chips">${cats.map(([k, l]) => `<button class="chip ${shopState.cat === k ? 'active' : ''}" data-cat="${k}">${esc(l)}</button>`).join('')}</nav>
    ${filtrosDaLoja()}
    <div id="shop-grade">${gradeDaLoja()}</div>
  </div>`;
  view.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { shopState.cat = b.dataset.cat; renderShop(); view.scrollTop = 0; });
  bindFiltros(view);
  bindShop(view);
  const busca = cursor && view.querySelector('#loja-busca');
  if (busca) { busca.focus({ preventScroll: true }); busca.setSelectionRange(...cursor); }
}

function bindShop(view) {
  const limpar = view.querySelector('[data-limpar-busca]');
  if (limpar) limpar.onclick = () => { Object.assign(shopState, { busca: '', ordem: 'padrao', cabe: false }); renderShop(); };
  view.querySelectorAll('[data-play]').forEach(b => b.onclick = (e) => { e.stopPropagation(); playItemSound(b.dataset.play); });
  view.querySelectorAll('[data-shop]').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    const id = b.dataset.id;
    if (b.dataset.shop === 'equip') return rpc('shop:equip', { itemId: id });
    if (b.dataset.shop === 'bundle') {
      const bd = S.shop.bundles.find(x => x.id === id);
      if (await confirmDialog('Comprar pacote', `Comprar "${bd.name}" por ${fmtNum(bundleInfo(bd).price)} cristais?`, { ok: 'Comprar' })) rpc('shop:buy', { bundleId: id });
      return;
    }
    itemDetail(id);
  });
  view.querySelectorAll('[data-item]').forEach(card => card.onclick = (e) => { if (!e.target.closest('[data-act],[data-shop],[data-play]')) itemDetail(card.dataset.item); });
}

// detalhe com prévia no seu próprio perfil
function itemDetail(id) {
  const item = shopItem(id);
  if (!item) return;
  const owned = S.me.inventory.includes(id);
  const pr = itemPrice(item);
  const previewProfile = { ...S.me, equipped: { ...S.me.equipped } };
  if (item.category !== 'sound') previewProfile.equipped[item.category] = id;
  const grLocked = item.grOnly && myTier() === 'none';
  const rar = S.shop.rarities[item.rarity];
  const friends = S.me.friends;
  const actions = [];
  if (!owned && !grLocked) actions.push({ label: `Comprar por ${fmtNum(pr.price)}`, kind: 'primary', fn: async () => {
    if (falta(pr.price)) { avisarFalta(pr.price); return false; }
    return (await rpc('shop:buy', { itemId: id })).ok;
  } });
  if (owned && item.category !== 'sound') actions.push({ label: S.me.equipped[item.category] === id ? 'Remover' : 'Usar', kind: 'primary', fn: async () => (await rpc('shop:equip', { itemId: id })).ok });
  if (grLocked) actions.push({ label: 'Conhecer o GR', kind: 'primary', fn: () => openGR() });
  openModal({
    title: item.name, size: 'md', cls: 'item-modal',
    body: `<div class="item-detail">
      <div class="id-preview">${item.category === 'sound' ? `<div class="prev-center tall"><button class="sound-play big" data-play="${esc(id)}">${icon('volume-2', 34)}</button></div>` : item.category === 'bubble' ? itemPreviewHtml(item) : profileCardHtml(previewProfile, { preview: true })}</div>
      <div class="id-info">
        <span class="rarity-pill" style="--rar:${rar.color}">${esc(rar.label)}</span>
        <p>${esc(item.desc)}</p>
        <div class="price-line">${icon('gem', 18)}<b>${fmtNum(pr.price)}</b>${pr.discounted ? `<s>${fmtNum(pr.original)}</s>` : ''}</div>
        ${owned || grLocked ? '' : falta(pr.price)
          ? `<div><progress max="${pr.price}" value="${S.me.points}" aria-label="Cristais para este item" style="width:100%;accent-color:var(--accent)"></progress><p class="muted small">${faltaTexto(pr.price)}</p></div>`
          : `<p class="muted small">Você fica com ${fmtNum(S.me.points - pr.price)} cristais</p>`}
        ${owned ? `<p class="owned-tag">${icon('check', 14)} Você já tem este item</p>` : ''}
        ${friends.length && !item.grOnly ? `<div class="gift-box"><span class="muted small">Dar de presente</span><div class="row gap"><select id="gift-to" aria-label="Dar de presente">${friends.map(f => `<option value="${esc(f)}">${esc(prof(f).displayName)} #${esc(f)}</option>`).join('')}</select><button class="btn sm" id="gift-btn">${icon('gift', 15)} Presentear</button></div></div>` : ''}
      </div></div>`,
    onMount: (m) => {
      m.el.querySelectorAll('[data-play]').forEach(b => b.onclick = () => playItemSound(b.dataset.play));
      const gb = m.el.querySelector('#gift-btn');
      if (gb) gb.onclick = async () => {
        const to = m.el.querySelector('#gift-to').value;
        if (await confirmDialog('Presentear', `Dar "${item.name}" para ${prof(to).displayName} por ${fmtNum(pr.price)} cristais?`, { ok: 'Presentear' })) {
          const r = await rpc('shop:gift', { itemId: id, toId: to });
          if (r.ok) m.close();
        }
      };
    },
    actions: [{ label: 'Fechar' }, ...actions]
  });
}

// ---------------- GR ----------------
const GR_PERKS = [
  ['Cristais ganhos', (t) => t.multiplier === 1 ? 'Normal' : `${t.multiplier}× mais`],
  ['Desconto na Loja', (t) => t.discount ? `${Math.round(t.discount * 100)}%` : '—'],
  ['Recompensa diária', (t) => t.dailyMultiplier === 1 ? 'Normal' : `${t.dailyMultiplier}×`],
  ['Transmissão de tela', (t) => `${t.stream.maxHeight >= 2160 ? '4K' : t.stream.maxHeight + 'p'} · ${t.stream.maxFps} fps`],
  ['Tamanho da mensagem', (t) => `${fmtNum(t.messageLength)} caracteres`],
  ['Anexos', (t) => `${fmtLimit(t.uploadMB || 0)} por arquivo`],
  ['Avatar e banner animados (GIF)', (t) => t.animatedAvatar ? icon('check', 16) : '—'],
  ['Cores do cartão de perfil', (t) => t.customTheme ? icon('check', 16) : '—'],
  ['Itens exclusivos GR', (t) => t.id !== 'none' ? icon('check', 16) : '—'],
  ['Selo GR no perfil', (t) => t.id !== 'none' ? icon('check', 16) : '—']
];

let pixCountdown = null;
const PIX_STATUS = {
  awaiting_payment: 'Aguardando pagamento',
  under_review: 'Aguardando a equipe',
  approved: 'Aprovado',
  rejected: 'Recusado',
  cancelled: 'Cancelado',
  expired: 'Expirado'
};
const pixTime = (left) => {
  const s = Math.max(0, Math.ceil(left / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const brl = (v) => Number(v || 0).toLocaleString(LOCAL, { style: 'currency', currency: 'BRL' });

function openCardNotice(t) {
  openModal({
    title: 'Cartão de crédito/débito', size: 'sm', cls: 'card-notice-modal',
    body: `<div class="card-notice">
      <span class="card-notice-ico">${icon('credit-card', 30)}</span>
      <h3>Pagamento com cartão em manutenção</h3>
      <p class="muted">O cartão do ${esc(t.name)} ainda está sendo configurado. Para pagar com <b>dinheiro real agora</b>, use o <b>Pix</b>: o QR Code (ou o copia e cola) é gerado na hora com a chave da equipe e o plano entra depois que uma pessoa da equipe confere o pagamento.</p>
    </div>`,
    actions: [
      { label: 'Fechar' },
      { label: 'Pagar com Pix agora', kind: 'primary', fn: () => { setTimeout(() => openPixCheckout(t), 120); } }
    ]
  });
}

// Janela do Pix (pedido recém-criado ou reaberto pela lista). A confirmação é sempre feita à mão
// pela equipe: a tela diz isso e nunca finge que o pagamento foi reconhecido.
function pixOrderModal(o) {
  const { orderId, payload, svg, expiresAt, txid = '', key = '', receiver = '', status = 'awaiting_payment', toName = null } = o;
  const review = status === 'under_review', late = !review && expiresAt <= Date.now();
  const steps = ['Escaneie', 'Pague', 'Aguarde a equipe confirmar'];
  openModal({
    title: `Pagar ${o.tierName || 'plano'} com Pix`, size: 'sm', cls: 'pix-checkout-modal',
    body: `<div class="pix-checkout">
      <ol class="pix-steps">${steps.map((t, i) => `<li class="${review || i === 0 || (late && i === 1) ? 'on' : ''}">${t}</li>`).join('')}</ol>
      <div class="pix-head">
        <span class="pix-head-ico">${icon(review ? 'clock' : 'qr-code', 18)}</span>
        <div><b>${brl(o.amount)}</b><small class="muted">${review ? 'Você avisou que pagou' : late ? 'O prazo do código acabou' : 'Escaneie com o app do seu banco'}</small>${toName ? `<small class="muted">Presente para <b data-nt>${esc(toName)}</b></small>` : ''}</div>
        ${review ? '' : `<span class="pix-timer" id="pix-timer">${pixTime(expiresAt - Date.now())}</span>`}
      </div>
      ${review || late || !svg
        ? `<div class="pix-qr pix-qr-wait">${icon('clock', 38)}<span>${review ? 'Uma pessoa da equipe vai conferir a conta e aprovar.' : 'Já pagou? Avise abaixo. Se ainda não pagou, gere outro código.'}</span></div>`
        : `<div class="pix-qr">${svg}</div>
      <p class="muted small pix-label">Ou use o Pix copia e cola:</p>
      <div class="pix-copy"><code id="pix-code">${esc(payload)}</code><button class="btn sm" id="pix-copy-btn" title="Copiar código" aria-label="Copiar código">${icon('copy', 15)}</button></div>`}
      <div class="pix-key">${icon('info', 14)} Quem recebe: <b>${esc(receiver)}</b>${key ? ` · chave <b>${esc(key)}</b>` : ''}</div>
      ${txid ? `<div class="pix-key">${icon('scroll-text', 14)} Código do pedido: <b>${esc(txid)}</b></div>` : ''}
      <p class="pix-note">${icon('user-check', 14)} ${review
        ? toName ? 'O app não vê o seu banco. Assim que a equipe aprovar, o plano entra na conta de quem ganhou o presente.' : 'O app não vê o seu banco. Assim que a equipe aprovar, o plano entra sozinho e você recebe um aviso aqui.'
        : 'A confirmação é feita por uma pessoa, não na hora. Depois de pagar, clique em <b>Já paguei</b>: a equipe confere a conta e só então ativa o plano. Nenhum cristal é debitado.'}</p>
    </div>`,
    actions: review ? [{ label: 'Fechar', kind: 'primary' }] : [
      late ? { label: 'Fechar' } : { label: 'Cancelar pedido', fn: async () => {
        if (!(await confirmDialog('Cancelar pedido Pix', 'Cancele só se ainda não pagou. O código deixa de valer.', { ok: 'Cancelar pedido', danger: true }))) return false;
        const res = await rpc('pix:cancel', { orderId });
        if (res.ok) refreshPixOrders({ force: true });
        return res.ok;
      } },
      { label: 'Já paguei', kind: 'primary', fn: async () => {
        const res = await rpc('pix:confirm', { orderId }, { silent: true });
        refreshPixOrders({ force: true });
        if (!res.ok) { toast(res.error || 'Não foi possível avisar a equipe.', 'error'); return false; }
        pixOrderModal({ ...o, status: 'under_review' });
      } }
    ],
    onMount: (m) => {
      const copy = m.el.querySelector('#pix-copy-btn');
      if (copy) copy.onclick = () => copyText(payload, 'Código Pix copiado!');
      const el = m.el.querySelector('#pix-timer');
      clearInterval(pixCountdown);
      if (!el) return;
      const tick = () => {
        const left = expiresAt - Date.now();
        el.textContent = left > 0 ? pixTime(left) : 'expirou';
        el.classList.toggle('expired', left <= 0);
        if (left <= 0) clearInterval(pixCountdown);
      };
      tick();
      pixCountdown = setInterval(tick, 1000);
    },
    onClose: () => clearInterval(pixCountdown)
  });
}

async function openPixCheckout(t, giftTo = null) {
  const r = await rpc('pix:create', { tier: t.id, ...(giftTo ? { giftTo } : {}) }, { silent: true });
  if (!r.ok) { toast(r.error || 'Não foi possível gerar o Pix.', 'error'); return false; }
  pixOrderModal({ ...r, tierName: r.tierName || t.name, toName: giftTo ? prof(giftTo).displayName : null });
  refreshPixOrders({ force: true });
  return true;
}

// Busca os pedidos Pix da conta e atualiza a lista do GR sem loop de render.
function refreshPixOrders({ force = false } = {}) {
  const wantsList = S.view === 'gr';
  return rpc('pix:list-mine', {}, { silent: true }).then(r => {
    if (!r.ok) return;
    if (r.key) shopState.pixKeyVal = r.key;
    shopState.pixReceiver = r.receiver || '';
    const orders = r.orders || [];
    const key = JSON.stringify(orders.map(o => [o.id, o.status, o.note, o.approvedAt, o.canConfirm]));
    if (!force && key === shopState.pixOrdersKey) return;
    shopState.pixOrdersKey = key;
    shopState.pixOrders = orders;
    if (wantsList && S.view === 'gr') renderGR();
  });
}

function pixMineHtml() {
  const orders = shopState.pixOrders || [];
  if (!orders.length) return '';
  const tiers = S.shop.grTiers;
  return `<section class="pix-mine" id="pix-mine">
    <div class="pix-mine-head">
      <div>
        <h2>${icon('qr-code', 18)} Meus pedidos Pix</h2>
        <p class="muted small">Pix para <b>${esc(shopState.pixReceiver || '')}</b> (${esc(shopState.pixKeyVal)}). Uma pessoa da equipe confere cada pagamento antes de ativar o plano.</p>
      </div>
      <button class="btn sm" id="pix-refresh">${icon('refresh-cw', 14)} Atualizar</button>
    </div>
    <div class="pix-orders">${orders.map(o => {
      const st = PIX_STATUS[o.status] || o.status;
      const awaiting = o.status === 'awaiting_payment';
      const tierName = o.tierName || tiers[o.tier]?.name || o.tier;
      const created = new Date(o.createdAt).toLocaleString(LOCAL, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const mins = Math.max(0, Math.ceil((o.expiresAt - Date.now()) / 60000));
      const ic = o.status === 'approved' ? 'check' : o.status === 'under_review' ? 'clock' : o.status === 'rejected' ? 'x' : awaiting ? 'qr-code' : 'scroll-text';
      return `<article class="pix-order-card ${esc(o.status)}">
        <div class="pix-oc-main">
          <span class="pix-oc-ico">${icon(ic, 18)}</span>
          <div class="pix-oc-text">
            <b>${esc(tierName)}</b> <span class="muted">· ${brl(o.amount)}</span>
            <small class="muted">Pedido ${esc(o.txid || '#' + o.id)} · ${created}${o.toName ? ` · presente para ${esc(o.toName)}` : ''}${awaiting && mins > 0 ? ` · QR válido por ${mins} min` : ''}</small>
            ${o.note ? `<small class="pix-oc-note">${esc(o.note)}</small>` : ''}
          </div>
          <span class="pix-status ${esc(o.status)}">${esc(st)}</span>
        </div>
        ${o.canConfirm || o.status === 'under_review' ? `<div class="pix-oc-actions">
          <button class="btn sm ${o.canConfirm ? 'primary' : ''}" data-pix-view="${esc(o.id)}">${icon(awaiting ? 'qr-code' : 'clock', 14)} ${awaiting ? 'Ver código / Já paguei' : o.canConfirm ? 'Paguei antes de expirar' : 'Ver andamento'}</button>
          ${awaiting ? `<button class="btn sm" data-pix-cancel="${esc(o.id)}">Cancelar</button>` : ''}
        </div>` : ''}
      </article>`;
    }).join('')}</div>
  </section>`;
}

function renderGR() {
  const view = $('#view-gr');
  const tiers = S.shop.grTiers;
  const info = S.me.grInfo;
  const status = info.lifetime ? 'GR vitalício. Valeu por criar tudo isso.'
    : info.tier !== 'none' ? `${tiers[info.tier].name} ativo até ${new Date(info.expiresAt).toLocaleDateString(LOCAL)} (${fmtRelative(info.expiresAt)}).`
    : 'Você está no plano gratuito.';
  const order = ['lite', 'plus', 'ultra'];
  const rank = Object.fromEntries(['none', ...order].map((id, i) => [id, i]));
  const card = (t) => {
    const active = info.tier === t.id;
    const lower = (rank[info.tier] ?? 0) > (rank[t.id] ?? 0) && !info.lifetime;
    const real = Number(t.priceBRL || 0).toLocaleString(LOCAL, { style: 'currency', currency: 'BRL' });
    const perks = (t.perks || []).map(p => `<li>${icon('check', 15)}<span>${esc(p)}</span></li>`).join('');
    return `<article class="tier ${t.id} ${active ? 'active' : ''} ${t.id === 'ultra' ? 'featured' : ''}">
      ${t.id === 'ultra' ? '<div class="tier-flag">O mais completo</div>' : ''}
      <header><span class="tier-mark">${icon(t.id === 'ultra' ? 'crown' : t.id === 'plus' ? 'sparkles' : 'gem', 22)}</span><h2>${esc(t.name)}</h2>${active ? '<span class="gr-chip">seu plano</span>' : ''}</header>
      <p class="muted">${esc(t.blurb || '')}</p>
      <div class="tier-price brl"><b>${real}</b><span class="muted small">/mês · ou ${fmtNum(t.price)} cristais</span></div>
      ${!info.lifetime && !lower && falta(t.price) ? `<p class="muted small">${faltaTexto(t.price)}</p>` : ''}
      <ul>${perks}</ul>
      <div class="tier-actions">
        ${info.lifetime ? '' : `
          <button class="btn ${t.id === 'ultra' ? 'gr-btn' : 'primary'} wide" data-gr-buy="${t.id}" ${lower ? 'disabled' : ''}>${active ? 'Renovar +30 dias' : lower ? 'Você já tem um plano maior' : `Ativar ${esc(t.name)}`}</button>
          <button class="btn wide gr-pix-btn" data-gr-pix="${t.id}" ${lower ? 'disabled' : ''}>${icon('qr-code', 15)} Pagar com Pix</button>
          <button class="btn wide gr-card-btn" data-gr-card="${t.id}">${icon('credit-card', 15)} Cartão de crédito/débito <span class="maint-tag">em manutenção</span></button>
          ${S.me.friends.length ? `<button class="btn wide" data-gr-gift="${t.id}">${icon('gift', 15)} Dar de presente</button>` : ''}
        `}
      </div>
    </article>`;
  };
  view.innerHTML = `<div class="gr-page">
    <section class="gr-hero">
      <div class="gr-word" aria-hidden="true">GR</div>
      <div class="gr-hero-text">
        <h1>Uma mãozinha pra casa, uns mimos pra você.</h1>
        <p class="muted">Escolha seu plano: ${order.filter(id => tiers[id]).map(id => `${esc(tiers[id].name)} ${brl(tiers[id].priceBRL)}`).join(' · ')}. Pague com Pix (a equipe confere e ativa) ou troque pelos cristais que você junta usando o app.</p>
        <p class="gr-status">${icon('info', 15)} ${esc(status)}</p>
        <div class="wallet-inline">${icon('gem', 16)}<b class="wallet-amount">${fmtNum(S.me.points)}</b><span class="muted small">cristais disponíveis</span></div>
      </div>
    </section>
    <div class="tiers">${order.map(id => tiers[id] ? card(tiers[id]) : '').join('')}</div>
    <section class="compare">
      <h2>Comparar planos</h2>
      <table><thead><tr><th></th>${['none', ...order].filter(id => tiers[id]).map(id => `<th class="${id === 'ultra' ? 'gr-text' : ''}">${esc(tiers[id].name)}</th>`).join('')}</tr></thead>
      <tbody>${GR_PERKS.map(([l, f]) => `<tr><td>${esc(l)}</td>${['none', ...order].filter(id => tiers[id]).map(id => `<td>${f(tiers[id])}</td>`).join('')}</tr>`).join('')}</tbody></table>
    </section>
    ${pixMineHtml()}
  </div>`;
  view.querySelectorAll('[data-gr-buy]').forEach(b => b.onclick = async () => {
    const t = tiers[b.dataset.grBuy];
    if (falta(t.price)) return avisarFalta(t.price);
    if (await confirmDialog(`Ativar ${t.name}`, `Usar ${fmtNum(t.price)} cristais para 30 dias de ${t.name}?`, { ok: 'Ativar' })) {
      const r = await rpc('gr:buy', { tier: t.id });
      if (r.ok) audioEngine.playTone('sininho');
    }
  });
  view.querySelectorAll('[data-gr-gift]').forEach(b => b.onclick = () => {
    const t = tiers[b.dataset.grGift];
    const escolhido = (m) => m.el.querySelector('input[name=gr-to]:checked')?.value || (toast('Escolha um amigo.', 'error'), null);
    openModal({
      title: `Dar ${t.name} de presente`, size: 'sm',
      body: `<p class="muted">30 dias de ${esc(t.name)} por ${fmtNum(t.price)} cristais ou ${brl(t.priceBRL)} no Pix.</p><div class="pick-list">${S.me.friends.map(f => `<label class="pick-item">${avatarHtml(f, 26)}<span>${esc(prof(f).displayName)}</span><small>#${esc(f)}</small><input type="radio" name="gr-to" value="${esc(f)}" /></label>`).join('')}</div>`,
      actions: [{ label: 'Cancelar' }, { label: `Usar ${fmtNum(t.price)} cristais`, fn: async (m) => {
        const to = escolhido(m);
        if (!to) return false;
        if (falta(t.price)) { avisarFalta(t.price); return false; }
        return (await rpc('gr:buy', { tier: t.id, giftTo: to })).ok;
      } }, { label: `Pagar ${brl(t.priceBRL)} com Pix`, kind: 'primary', fn: async (m) => {
        const to = escolhido(m);
        return to ? await openPixCheckout(t, to) : false;
      } }]
    });
  });
  view.querySelectorAll('[data-gr-pix]').forEach(b => b.onclick = () => openPixCheckout(tiers[b.dataset.grPix]));
  view.querySelectorAll('[data-gr-card]').forEach(b => b.onclick = () => openCardNotice(tiers[b.dataset.grCard]));
  const pixRefresh = view.querySelector('#pix-refresh');
  if (pixRefresh) pixRefresh.onclick = () => refreshPixOrders({ force: true }).then(() => toast('Pedidos atualizados.'));
  view.querySelectorAll('[data-pix-view]').forEach(b => b.onclick = () => {
    const o = (shopState.pixOrders || []).find(x => x.id === b.dataset.pixView);
    if (o) pixOrderModal({ ...o, orderId: o.id, tierName: o.tierName || tiers[o.tier]?.name, key: shopState.pixKeyVal, receiver: shopState.pixReceiver });
  });
  view.querySelectorAll('[data-pix-cancel]').forEach(b => b.onclick = async () => {
    if (!(await confirmDialog('Cancelar pedido Pix', 'Cancele só se ainda não pagou. O código deixa de valer.', { ok: 'Cancelar pedido', danger: true }))) return;
    const r = await rpc('pix:cancel', { orderId: b.dataset.pixCancel });
    if (r.ok) refreshPixOrders({ force: true });
  });
  refreshPixOrders();
}

// ---------------- itens personalizados (criados no painel ADM) ----------------
function playItemSound(id, quem) {
  const som = id === 'sound-free' ? '/sons/corneta.mp3' : shopItem(id)?.sound;
  if (som) audioEngine.playUrl(asset(som), quem);
}

const cssUrl = (u) => `url("${String(asset(u)).replace(/["\\\n]/g, '')}")`;
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#8b7cf6');
function customItemCss(i) {
  const img = i.image ? cssUrl(i.image) : 'none';
  const [c1, c2] = (i.colors || ['#8b7cf6', '#ffb38a']).map(safeColor);
  const id = String(i.id).replace(/[^a-z0-9-]/gi, '');
  switch (i.category) {
    case 'frame': return `.avatar.frame.${id}::after{background:${img} center/100% 100% no-repeat;inset:calc(var(--s) * -.2);border-radius:0;border:0;box-shadow:none;animation:none}`;
    case 'theme': return `.pcard.${id} .pc-banner:not(.has-img){background:${img} center/cover}.pcard.${id}{background:linear-gradient(180deg,color-mix(in srgb, ${c1} 18%, var(--bg1)),var(--bg1) 70%)}`;
    case 'effect': return `.fx.${id}{background:${img} center/cover no-repeat;opacity:.95}`;
    case 'nameColor': return `.uname.${id}{background-image:linear-gradient(90deg,${c1},${c2}${i.animated ? `,${c1}` : ''});-webkit-background-clip:text!important;background-clip:text!important;color:transparent!important;${i.animated ? 'background-size:200% auto;animation:slide 4s linear infinite;' : ''}}`;
    case 'bubble': return `.msg.${id}{box-shadow:inset 3px 0 0 ${c1};background:color-mix(in srgb, ${c2} 7%, transparent)}`;
    case 'nameplate': return i.image ? `.np.${id}::before{background:linear-gradient(90deg,transparent 55%,var(--bg2)),${img} center/cover no-repeat;opacity:.7}` : `.np.${id}::before{background:linear-gradient(90deg,${c1},${c2} 65%,transparent)${i.animated ? `;background-size:200% 100%;animation:slide 4s linear infinite` : ''}}`;
    default: return '';
  }
}
function applyCatalogStyles() {
  let el = document.getElementById('custom-items-css');
  if (!el) { el = document.createElement('style'); el.id = 'custom-items-css'; document.head.appendChild(el); }
  el.textContent = (S.shop?.items || []).filter(i => !i.builtIn).map(customItemCss).join('\n');
}
