// Bots do servidor: galeria de bots prontos, criação de bot próprio e a chave do bot de programador.
const BOTS_PRONTOS = {
  recepcao: ['Recepção', 'hand', 'Dá as boas-vindas a quem chega, se despede de quem sai e já entrega um cargo.'],
  xerife: ['Xerife', 'shield-check', 'Barra convites, links, gritaria, mensagens repetidas e as palavras que você proibir.'],
  diversao: ['Diversão', 'party-popper', 'Dado, moeda, piada, bola mágica, pedra, papel ou tesoura e medidor de amor.'],
  lembretes: ['Lembretes', 'timer', 'Cada pessoa pede um lembrete e é chamada na hora certa.'],
  niveis: ['Níveis', 'trophy', 'Quem conversa ganha pontos, sobe de nível e aparece no ranking.'],
  sorteio: ['Sorteio', 'ticket', 'Abre um sorteio no canal. Quem reage participa, e o bot escolhe quem ganhou.']
};
const BOTS_COM_AJUSTE = ['recepcao', 'xerife', 'niveis', 'sorteio'];
// comando, uso e texto: cópia de COMANDOS em server/bots.js
const COMANDOS_DOS_BOTS = {
  diversao: [
    ['dado', '[lados]', 'Joga um dado. Aceita 20 ou 2d6'], ['moeda', '', 'Cara ou coroa'], ['escolher', 'pizza, lanche', 'Escolhe uma das opções'],
    ['8ball', 'pergunta', 'A bola mágica responde'], ['ppt', 'pedra', 'Pedra, papel ou tesoura'], ['piada', '', 'Conta uma piada'],
    ['amor', '@alguém', 'Mede o amor entre duas pessoas'], ['numero', '1 100', 'Tira um número entre dois']],
  lembretes: [['lembrar', '10m tirar o bolo', 'Lembra você na hora certa'], ['lembretes', '', 'Mostra os seus lembretes'], ['cancelar', '1', 'Cancela um lembrete seu']],
  niveis: [['nivel', '[@alguém]', 'Mostra o nível e os pontos'], ['ranking', '', 'As dez pessoas com mais pontos']],
  sorteio: [['sortear', '10m prêmio', 'Abre um sorteio no canal'], ['encerrar', '', 'Encerra agora o sorteio do canal'], ['resortear', '', 'Tira outro nome no último sorteio do canal']]
};
const botsTela = { serverId: null, dados: null, em: 0, erro: '' };

// no servidor da comunidade só a equipe liga bots
const podeMexerNosBots = (srv) => (srv.id === 'srv-geral' ? !!S.me.isPlatformAdmin : canI('MANAGE_SERVER', srv));

async function pedirBots(evento, dados = {}, { aviso = '', silent = false } = {}) {
  const serverId = botsTela.serverId, r = await rpc(evento, { serverId, ...dados }, { silent });
  if (!r.ok && evento === 'bots:ver' && botsTela.serverId === serverId) Object.assign(botsTela, { erro: r.error || 'erro', em: Date.now() });
  if (r.ok && botsTela.serverId === serverId) {
    botsTela.erro = '';
    botsTela.dados = r;
    botsTela.em = Date.now();
    comandosDosBots.delete(serverId);
    if (aviso) toast(aviso);
  }
  if (srvSettings?.tab === 'bots' && srvSettings.serverId === serverId) drawServerSettings();
  return r;
}

// O que o bot ligado está fazendo agora, embaixo da descrição.
function estadoDoBot(k, d, srv) {
  if (!d.bots[k].ligado) return '';
  const conta = (n, um, varios) => (n > 0 ? (n === 1 ? um : `${n} ${varios}`) : '');
  if (k === 'recepcao') {
    const canal = srv.channels.find(c => c.id === d.bots.recepcao.canal && c.type === 'text' && !c.isPrivate);
    return canal ? `<small class="muted">Fala em <b data-nt>#${esc(canal.name)}</b></small>` : '<small style="color:var(--danger)">Escolha outro canal</small>';
  }
  const texto = { lembretes: () => conta(d.numeros.lembretes, '1 lembrete marcado', 'lembretes marcados'), sorteio: () => conta(d.numeros.sorteios, '1 sorteio aberto', 'sorteios abertos'), niveis: () => conta(d.numeros.pessoas, '1 pessoa com pontos', 'pessoas com pontos') }[k]?.();
  return texto ? `<small class="muted">${texto}</small>` : '';
}

function comandosDoBotDialog(k) {
  const d = botsTela.dados;
  openModal({
    title: BOTS_PRONTOS[k][0], size: 'sm',
    body: `${COMANDOS_DOS_BOTS[k].map(([cmd, uso, faz]) => `<p style="margin-bottom:10px"><b class="bot-ex" data-nt>${esc(d.prefixo + cmd + (uso ? ' ' + uso : ''))}</b><br><small class="muted">${faz}</small></p>`).join('')}<p class="muted small">Funciona nos canais de texto abertos.</p>`,
    actions: d.bots[k].ligado ? [] : [{ label: 'Ligar este bot', kind: 'primary', fn: async () => (await pedirBots('bots:ligar', { bot: k, ligado: true })).ok }]
  });
}

function ssBots(box, srv) {
  if (botsTela.serverId !== srv.id) Object.assign(botsTela, { serverId: srv.id, dados: null, em: 0, erro: '' });
  const d = botsTela.dados;
  if (!d && botsTela.erro) {
    box.innerHTML = '<h2>Bots</h2><p class="muted">Não deu para carregar os bots.</p><button class="btn" id="bots-de-novo">Tentar de novo</button>';
    $('#bots-de-novo', box).onclick = () => { Object.assign(botsTela, { em: 0, erro: '' }); drawServerSettings(); };
    return;
  }
  if (Date.now() - botsTela.em > 5000) { botsTela.em = Date.now(); pedirBots('bots:ver', {}, { silent: !d }); }
  if (!d) { box.innerHTML = `<h2>Bots</h2><div class="msg-loading">${icon('loader-circle', 22, 'spin')}</div>`; return; }
  const p = d.prefixo, prog = d.bots.programador;
  const chave = (ligado, nome, attr) => `<input type="checkbox" class="switch" ${attr} ${ligado ? 'checked' : ''} aria-label="${esc(nome)}" />`;
  box.innerHTML = `<h2>Bots</h2>
    <p class="muted bots-intro">Ajudantes que trabalham sozinhos neste servidor. Ligue os que quiser. Eles só falam em canais de texto abertos.</p>
    <div class="bots-grade">${Object.entries(BOTS_PRONTOS).map(([k, [nome, ic, desc]]) => `<article class="bot-cartao ${d.bots[k].ligado ? 'ligado' : ''}">
        <header><span class="bot-icone">${icon(ic, 24)}</span>${chave(d.bots[k].ligado, nome, `data-bot-ligar="${k}"`)}</header>
        <b>${nome}</b><p class="muted">${desc}</p>${estadoDoBot(k, d, srv)}
        <div class="row wrap" style="column-gap:8px">${BOTS_COM_AJUSTE.includes(k) ? `<button class="btn sm" data-bot-ajustar="${k}">${icon('sliders-horizontal', 15)} Configurar</button>` : ''}${COMANDOS_DOS_BOTS[k] ? `<button class="btn sm" data-bot-comandos="${k}">Ver comandos</button>` : ''}</div>
      </article>`).join('')}</div>
    <section class="set-sec"><div class="row between"><div><h3>Seus bots</h3><p class="muted">Crie um bot com nome, ícone e respostas suas. Não precisa programar.</p></div>
      ${d.meus.length < d.limites.meus ? `<button class="btn sm primary" id="bot-criar">${icon('plus', 15)} Criar bot</button>` : ''}</div>
      ${d.meus.map(m => `<div class="bot-linha"><span class="bot-icone">${icon(m.icone, 20)}</span><div><b data-nt>${esc(m.nome)}</b><small class="muted" data-nt>${m.comandos.slice(0, 6).map(c => esc(p + c.gatilho)).join(' ')}${m.comandos.length > 6 ? ' …' : ''}</small></div>
        <button class="ghost-icon" data-bot-editar="${esc(m.id)}" title="Editar bot">${icon('pencil', 16)}</button><button class="ghost-icon" data-bot-apagar="${esc(m.id)}" title="Apagar bot">${icon('trash-2', 16)}</button>${chave(m.ligado, m.nome, `data-meu-ligar="${esc(m.id)}"`)}</div>`).join('')}
    </section>
    <section class="set-sec"><h3>Começo dos comandos</h3>
      <p class="muted">Todo comando começa com este símbolo. Escreva <b class="bot-ex" data-nt>${esc(p)}ajuda</b> num canal para ver a lista.</p>
      <div class="row gap"><input id="bot-prefixo" class="bot-prefixo" maxlength="3" value="${esc(p)}" aria-label="Começo dos comandos" autocomplete="off" /><button class="btn" id="bot-prefixo-ok">Salvar</button></div>
    </section>
    <section class="set-sec"><div class="row between"><h3>Bot de programador</h3>${prog.temToken ? chave(prog.ligado, 'Bot de programador', 'data-bot-ligar="programador"') : ''}</div>
      <p class="muted">Para quem programa: uma chave que deixa um programa seu ler e escrever nos canais abertos deste servidor, e só deste.</p>
      ${prog.temToken ? `<p class="muted small">Chave criada em ${esc(fmtStamp(prog.criadoEm))}. ${prog.conectados ? 'Um bot está ligado agora.' : 'Nenhum bot ligado agora.'}</p>` : ''}
      <button class="btn" id="bot-chave">${icon('key-round', 16)} ${prog.temToken ? 'Trocar a chave' : 'Criar a chave'}</button>
    </section>`;

  box.querySelectorAll('[data-bot-ligar]').forEach(i => i.onchange = async () => {
    const bot = i.dataset.botLigar, ligado = i.checked, n = ligado ? 0 : { lembretes: d.numeros.lembretes, sorteio: d.numeros.sorteios }[bot];
    if (n > 0 && !await confirmDialog(bot === 'sorteio' ? 'Desligar o Sorteio' : 'Desligar os Lembretes',
      bot === 'sorteio' ? 'Os sorteios abertos param até o bot ser ligado de novo. O que já tiver acabado sai quando ele voltar.' : 'Os lembretes marcados param até o bot ser ligado de novo. Os atrasados saem quando ele voltar.',
      { ok: 'Desligar', danger: true })) { i.checked = true; return; }
    pedirBots('bots:ligar', { bot, ligado });
  });
  box.querySelectorAll('[data-bot-comandos]').forEach(b => b.onclick = () => comandosDoBotDialog(b.dataset.botComandos));
  box.querySelectorAll('[data-bot-ajustar]').forEach(b => b.onclick = () => ajustarBot(srv, b.dataset.botAjustar));
  const meu = (id) => d.meus.find(m => m.id === id);
  // o pedido leva a ficha inteira: busca a de agora, para não desfazer o que outra pessoa mudou
  const redesenhar = () => { if (srvSettings?.tab === 'bots' && srvSettings.serverId === srv.id) drawServerSettings(); };
  const meuAgora = async (id) => {
    const r = await rpc('bots:ver', { serverId: srv.id });
    if (!r.ok || botsTela.serverId !== srv.id) return null;
    Object.assign(botsTela, { dados: r, em: Date.now() });
    return r.meus.find(m => m.id === id) || null;
  };
  box.querySelectorAll('[data-meu-ligar]').forEach(i => {
    let indo = false;
    i.onclick = (e) => { if (indo) e.preventDefault(); }; // desativar a chave tiraria o foco do teclado
    i.onchange = async () => {
      const ligado = i.checked;
      indo = true;
      const m = await meuAgora(i.dataset.meuLigar);
      if (m) return pedirBots('bots:salvar-meu', { ...m, ligado });
      redesenhar();
    };
  });
  box.querySelectorAll('[data-bot-editar]').forEach(b => b.onclick = async () => {
    const m = await meuAgora(b.dataset.botEditar);
    if (!srvSettings) return;
    redesenhar();
    if (m) meuBotDialog(srv, m);
  });
  box.querySelectorAll('[data-bot-apagar]').forEach(b => b.onclick = async () => {
    const m = meu(b.dataset.botApagar);
    if (await confirmDialog('Apagar bot', `Apagar "${m.nome}" e os comandos dele?`, { ok: 'Apagar', danger: true })) pedirBots('bots:apagar-meu', { id: m.id }, { aviso: 'Bot apagado.' });
  });
  const criar = $('#bot-criar', box);
  if (criar) criar.onclick = () => meuBotDialog(srv, null);
  const prefixo = $('#bot-prefixo', box), salvarPrefixo = async () => { prefixo.blur(); if ((await pedirBots('bots:prefixo', { prefixo: prefixo.value.trim() }, { aviso: 'Começo dos comandos salvo.' })).ok) mostrarSalvo(srv.id, 'bots'); };
  $('#bot-prefixo-ok', box).onclick = salvarPrefixo;
  prefixo.onkeydown = (e) => { if (e.key === 'Enter') salvarPrefixo(); };
  $('#bot-chave', box).onclick = async () => {
    if (prog.temToken && !await confirmDialog('Trocar a chave', 'A chave antiga para de funcionar na hora, e o bot que usa ela é desligado.', { ok: 'Trocar', danger: true })) return;
    const r = await pedirBots('bots:chave');
    if (r.ok) mostrarChaveDoBot(r.token);
    delete r.token;
  };
}

function mostrarChaveDoBot(token) {
  const exemplo = `const { io } = require('socket.io-client');
const bot = io('${S.serverUrl}/bots', {
  auth: { token: process.env.BOT_TOKEN, botName: 'Meu bot' }
});
bot.on('messageCreate', ({ channelId, author, content }) => {
  if (content === '!oi') bot.emit('message:send', { channelId, content: 'Oi, ' + author });
});`;
  openModal({
    title: 'Chave do bot', size: 'md', dismissable: false, // a chave aparece uma vez só
    body: `<p class="muted">Copie agora. Por segurança, ela não aparece de novo. Quem tiver esta chave fala como bot neste servidor.</p>
      <div class="link-row"><input id="bot-token" readonly data-nt value="${esc(token)}" aria-label="Chave do bot" /><button class="btn primary" id="bot-token-copiar">${icon('copy', 16)} Copiar</button></div>
      <h3 class="bot-ex-titulo">Exemplo em Node.js</h3><pre class="bot-codigo" data-nt>${esc(exemplo)}</pre>`,
    onMount: (m) => {
      const campo = m.el.querySelector('#bot-token');
      campo.onclick = () => campo.select();
      m.el.querySelector('#bot-token-copiar').onclick = () => copyText(token, 'Chave copiada.');
    },
    actions: [{ label: 'Já copiei', kind: 'primary' }]
  });
}

// ---------- configurar um bot pronto ----------
function ajustarBot(srv, bot) {
  const c = botsTela.dados.bots[bot];
  const chave = (campo, titulo, texto) => `<label class="switch-row"><span><b>${titulo}</b><small class="muted">${texto}</small></span><input type="checkbox" class="switch" data-campo="${campo}" ${c[campo] ? 'checked' : ''} /></label>`;
  const opcoes = (lista, atual) => lista.map(([v, l]) => `<option value="${esc(v)}" ${String(atual) === String(v) ? 'selected' : ''}>${l}</option>`).join('');
  const daMao = (l) => l.map(x => `<option value="${esc(x.id)}" data-nt ${[c.canal, c.cargo].includes(x.id) ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const canais = srv.channels.filter(x => x.type === 'text' && !x.isPrivate);
  const cargos = srv.roles.filter(r => r.id !== 'role-everyone' && r.permissions.every(p => ['SEND_MESSAGES', 'CONNECT_VOICE', 'STREAM_SCREEN', 'CREATE_INVITE'].includes(p)));
  const dica = '<p class="muted small">Escreva {nome} e {servidor} onde eles devem aparecer.</p>';
  const FORMAS = {
    recepcao: () => `<label class="field"><span>Canal</span><select data-campo="canal" data-nt>${daMao(canais)}</select></label>
      <label class="field"><span>Mensagem de boas-vindas</span><textarea data-campo="texto" rows="3" maxlength="500">${esc(c.texto)}</textarea></label>${dica}
      ${chave('saida', 'Avisar quando alguém sair', 'Manda uma despedida no mesmo canal.')}
      <label class="field"><span>Mensagem de despedida</span><textarea data-campo="textoSaida" rows="2" maxlength="500">${esc(c.textoSaida)}</textarea></label>
      <label class="field"><span>Cargo para quem entra</span><select data-campo="cargo"><option value="">Nenhum</option>${daMao(cargos)}</select></label>
      <p class="muted small">Cargos com permissões de moderação não aparecem aqui.</p>`,
    xerife: () => `${chave('convites', 'Barrar convites', 'Convites do NiteGR, Discord, WhatsApp e Telegram.')}
      ${chave('links', 'Barrar todos os links', 'Qualquer endereço de site.')}
      ${chave('maiusculas', 'Barrar gritaria', 'Mensagens quase todas em letras maiúsculas.')}
      ${chave('repeticao', 'Barrar repetição', 'A mesma mensagem várias vezes, ou mensagens rápido demais.')}
      <label class="field"><span>Palavras proibidas</span><textarea data-campo="palavras" rows="3" data-nt placeholder="${esc(traduzir('Uma por linha'))}">${esc(c.palavras.join('\n'))}</textarea></label>
      <label class="field"><span>Como avisar</span><select data-campo="aviso">${opcoes([['particular', 'Só para quem escreveu'], ['canal', 'Também no canal']], c.aviso)}</select></label>
      <p class="muted small">A mensagem barrada nem chega a aparecer. Quem é da moderação não passa pelo Xerife.</p>`,
    niveis: () => `${chave('avisar', 'Avisar quando alguém subir', 'O bot dá os parabéns no canal.')}
      <label class="field"><span>Tempo entre pontos</span><select data-campo="intervalo" data-numero>${opcoes([...new Set([15, 30, 60, 120, 300, 600, c.intervalo])].sort((a, b) => a - b).map(v => [v, v < 60 ? `${v} segundos` : v === 60 ? '1 minuto' : `${Math.round(v / 60)} minutos`]), c.intervalo)}</select></label>
      <p class="muted small">Mandar muitas mensagens seguidas não dá mais pontos.</p>
      <button type="button" class="btn sm danger" id="bot-zerar">${icon('undo-2', 14)} Zerar os pontos</button>`,
    sorteio: () => `<label class="field"><span>Duração, quando ninguém disser</span><select data-campo="minutos" data-numero>${opcoes([...new Set([5, 10, 30, 60, 360, 1440, 10080, c.minutos])].sort((a, b) => a - b).map(v => [v, v < 60 ? `${v} minutos` : v === 60 ? '1 hora' : v < 1440 ? `${Math.round(v / 60)} horas` : v === 1440 ? '1 dia' : `${Math.round(v / 1440)} dias`]), c.minutos)}</select></label>
      <label class="field"><span>Quantas pessoas ganham</span><input type="number" min="1" max="10" data-campo="ganhadores" data-numero value="${c.ganhadores}" /></label>
      ${chave('todos', 'Todo mundo pode sortear', 'Desligado, só a moderação abre sorteios.')}
      <p class="muted small">Para abrir um sorteio, escreva no canal:</p><p><b class="bot-ex" data-nt>${esc(botsTela.dados.prefixo)}sortear 10m ${esc(traduzir('um cartão de presente'))}</b></p>`
  };
  openModal({
    title: BOTS_PRONTOS[bot][0], size: 'sm', cls: 'bot-ajuste', body: FORMAS[bot](),
    onMount: (m) => {
      const zerar = m.el.querySelector('#bot-zerar');
      if (zerar) zerar.onclick = async () => { if (await confirmDialog('Zerar os pontos', 'Todo mundo volta para o nível 0. Não dá para desfazer.', { ok: 'Zerar', danger: true })) pedirBots('bots:zerar-niveis', {}, { aviso: 'Pontos zerados.' }); };
    },
    actions: [{ label: 'Cancelar' }, { label: c.ligado ? 'Salvar' : 'Salvar e ligar', kind: 'primary', fn: async (m) => {
      const config = Object.fromEntries($$('[data-campo]', m.el).map(e => [e.dataset.campo, e.type === 'checkbox' ? e.checked
        : e.dataset.campo === 'palavras' ? e.value.split(/[\n,]/).map(x => x.trim()).filter(Boolean) : 'numero' in e.dataset ? Number(e.value) : e.value]));
      const r = await pedirBots('bots:configurar', { bot, config });
      return r.ok && (c.ligado || (await pedirBots('bots:ligar', { bot, ligado: true })).ok);
    } }]
  });
}

// ---------- bot próprio ----------
function meuBotDialog(srv, atual) {
  const { prefixo, icones, limites } = botsTela.dados;
  let icone = atual?.icone || 'bot', inicio = '';
  // tudo o que está escrito na janela, para saber se há algo a perder
  const retrato = (m) => JSON.stringify([m.el.querySelector('#mb-nome').value, icone, ...$$('.bot-comando', m.el).map(l => [l.querySelector('[data-gatilho]').value, l.querySelector('[data-resposta]').value])]);
  const gatilhoDe = (v) => semAcento(v).trim().replace(/^[^\w]+/, ''); // como o servidor guarda
  const marcar = (campo, motivo) => {
    campo.setAttribute('aria-invalid', 'true');
    campo.style.borderColor = 'var(--danger)';
    campo.scrollIntoView({ block: 'center' });
    campo.focus({ preventScroll: true });
    if (motivo) toast(motivo, 'error');
    return false;
  };
  const linhaHtml = (c = { gatilho: '', resposta: '' }) => `<div class="bot-comando"><div class="bot-gatilho"><span data-nt>${esc(prefixo)}</span><input data-gatilho maxlength="24" value="${esc(c.gatilho)}" placeholder="regras" aria-label="Comando" autocomplete="off" autocapitalize="off" spellcheck="false" /></div>
    <textarea data-resposta rows="2" maxlength="1000" placeholder="O que o bot responde" aria-label="Resposta">${esc(c.resposta)}</textarea>
    <button type="button" class="ghost-icon" data-tirar title="Tirar comando">${icon('x', 16)}</button></div>`;
  openModal({
    title: atual ? 'Editar bot' : 'Criar bot', size: 'md', dismissable: false,
    body: `<div class="bot-previa"><span class="bot-icone" id="mb-icone">${icon(icone, 24)}</span><label class="field grow"><span>Nome</span><input id="mb-nome" maxlength="24" value="${esc(atual?.nome || '')}" placeholder="Garçom" autocomplete="off" /></label></div>
      <div class="field"><span>Ícone</span><div class="bot-icones">${icones.map(i => `<button type="button" class="ghost-icon ${i === icone ? 'escolhido' : ''}" data-ic="${esc(i)}" aria-label="Ícone ${esc(i)}" aria-pressed="${i === icone}">${icon(i, 20)}</button>`).join('')}</div></div>
      <div class="field"><span>Comandos</span><div id="mb-comandos">${(atual?.comandos || [undefined]).map(linhaHtml).join('')}</div>
        <button type="button" class="btn sm" id="mb-mais">${icon('plus', 15)} Mais um comando</button></div>
      <p class="muted small">Escreva {nome} na resposta para chamar a pessoa pelo nome, e {servidor} para o nome do servidor.</p>`,
    onMount: (m) => {
      const lista = m.el.querySelector('#mb-comandos'), mais = m.el.querySelector('#mb-mais');
      const contar = () => { mais.classList.toggle('hidden', lista.children.length >= limites.comandos); };
      mais.onclick = () => { lista.insertAdjacentHTML('beforeend', linhaHtml()); lista.lastElementChild.querySelector('input').focus(); contar(); };
      lista.onclick = (e) => { const b = e.target.closest('[data-tirar]'); if (!b) return; b.closest('.bot-comando').remove(); if (!lista.children.length) lista.innerHTML = linhaHtml(); contar(); };
      lista.oninput = (e) => { e.target.removeAttribute('aria-invalid'); e.target.style.borderColor = ''; };
      m.el.querySelectorAll('[data-ic]').forEach(b => b.onclick = () => {
        icone = b.dataset.ic;
        m.el.querySelectorAll('[data-ic]').forEach(x => { x.classList.toggle('escolhido', x === b); x.setAttribute('aria-pressed', x === b); });
        m.el.querySelector('#mb-icone').innerHTML = icon(icone, 24);
      });
      contar();
      inicio = retrato(m);
    },
    actions: [{ label: 'Cancelar', fn: async (m) => retrato(m) === inicio || confirmDialog('Descartar mudanças', 'O que você escreveu neste bot vai se perder.', { ok: 'Descartar', danger: true }) }, { label: atual ? 'Salvar' : 'Criar bot', kind: 'primary', fn: async (m) => {
      const linhas = $$('.bot-comando', m.el).map(l => ({ comando: l.querySelector('[data-gatilho]'), resposta: l.querySelector('[data-resposta]') })).filter(l => l.comando.value.trim() || l.resposta.value.trim());
      const usados = new Set();
      for (const l of linhas) {
        const g = gatilhoDe(l.comando.value);
        if (!g) return marcar(l.comando, 'Escreva o comando desta resposta.');
        if (!l.resposta.value.trim()) return marcar(l.resposta, 'Escreva a resposta de cada comando.');
        if (usados.has(g)) return marcar(l.comando, `O comando ${g} já existe.`);
        usados.add(g);
      }
      const comandos = linhas.map(l => ({ gatilho: l.comando.value, resposta: l.resposta.value }));
      const r = await pedirBots('bots:salvar-meu', { id: atual?.id, nome: m.el.querySelector('#mb-nome').value, icone, ligado: atual?.ligado, comandos }, { aviso: atual ? 'Bot salvo.' : 'Bot criado. Já pode testar no canal.' });
      const repetido = !r.ok && /^O comando (\S+) já existe\.$/.exec(r.error || '')?.[1], onde = repetido && linhas.find(l => gatilhoDe(l.comando.value) === repetido);
      return onde ? marcar(onde.comando) : r.ok;
    } }]
  });
}

// ---------- sugestões enquanto a pessoa digita ----------
const comandosDosBots = new Map(); // servidor -> { em, prefixo, comandos }
function sugestoesDeBots(antes) {
  const info = channelContextInfo();
  if (info?.kind !== 'server' || info.ch?.type !== 'text' || info.ch.isPrivate || !/^[!?.$%&+=~;:,-]\S*$/.test(antes)) return [];
  const id = info.srv.id, sei = comandosDosBots.get(id);
  if (!sei || Date.now() - sei.em > 60000) {
    comandosDosBots.set(id, { prefixo: '!', comandos: [], ...sei, em: Date.now() });
    rpc('bots:comandos', { serverId: id }, { silent: true }).then(r => {
      if (!r.ok) return;
      comandosDosBots.set(id, { em: Date.now(), prefixo: r.prefixo, comandos: r.comandos });
      if (document.activeElement === $('#composer-input')) handleAutocomplete();
    });
  }
  const { prefixo, comandos } = comandosDosBots.get(id);
  if (!antes.startsWith(prefixo)) return [];
  const q = antes.slice(prefixo.length).toLowerCase();
  if (comandos.some(c => c.cmd === q)) return []; // já está completo: Enter manda
  return comandos.filter(c => c.cmd.startsWith(q)).slice(0, 8)
    .map(c => ({ html: `<b data-nt>${esc(prefixo + c.cmd)}</b><small ${c.meu ? 'data-nt' : ''}>${esc(c.meu ? c.bot : c.faz)}</small>`, insert: prefixo + c.cmd + ' ', whole: true }));
}
