// Percorre o app de verdade no Edge sem janela, como uma pessoa faria: no PC e no iPhone.
// Falha com erro de script, erro no console, pedido que não chegou, tela mais larga que o
// aparelho e botão sem nome. Roda com `npm run test:telas`; pula se não houver Edge.
//   NITEGR_FOTOS=<pasta>  guarda uma foto de cada tela    TELAS_PORTA=<n>  fixa a porta
//   TELAS_SO=pc|iphone    percorre só um dos aparelhos
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { abrirNavegador, acharEdge, sleep } = require('./navegador');

if (!acharEdge()) { console.log('  telas: PULADO (o Microsoft Edge não está instalado; aponte NITEGR_EDGE para o msedge)'); process.exit(0); }

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nitegr-telas-'));
const PORTA = Number(process.env.TELAS_PORTA) || 36000 + Math.floor(Math.random() * 900);
const URL_APP = `http://127.0.0.1:${PORTA}`;
const FOTOS = process.env.NITEGR_FOTOS || '';
const IMAGEM = path.join(ROOT, 'public', 'icon-192.png');
if (FOTOS) fs.mkdirSync(FOTOS, { recursive: true });
fs.mkdirSync(path.join(DIR, 'baixados'));

const inicio = Date.now();
const defeitos = new Map(); // texto -> telas onde apareceu
let servidor = null, saida = '', ultimaConta = 0;

async function ligarServidor() {
  servidor = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    // só a conta #1 é ADM: a segunda e a terceira são pessoas comuns
    env: { ...process.env, PORT: String(PORTA), NITEGR_DADOS: DIR, NITEGR_ANEXOS: path.join(DIR, 'anexos'), ADMIN_IDS: '1', NITEGR_HTTPS: '0' }
  });
  for (const s of [servidor.stdout, servidor.stderr]) s.on('data', c => { saida = (saida + c).slice(-4000); });
  servidor.stderr.on('data', c => { if (/\[socket:|\[http\]|Error/.test(c)) anotar('servidor', String(c).slice(0, 400)); });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${URL_APP}/api/health`)).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error('o servidor não subiu: ' + saida);
}
const desligarServidor = () => new Promise(r => { if (!servidor || servidor.exitCode !== null) return r(); servidor.once('exit', r); servidor.kill(); });

function anotar(tela, texto) { if (!defeitos.has(texto)) defeitos.set(texto, []); if (defeitos.get(texto).length < 3) defeitos.get(texto).push(tela); }
let fotos = 0;
async function conferir(p, tela) {
  if (FOTOS) { await sleep(350); await p.foto(path.join(FOTOS, `${p.iphone ? 'iphone' : 'pc'}-${String(++fotos).padStart(2, '0')}-${tela.replace(/\W+/g, '-')}.png`)); }
  for (const d of await p.defeitos()) anotar(`${p.nome} › ${tela}`, `${p.iphone ? 'iPhone' : 'PC'}: ${d}`);
}

// a conta da equipe é criada direto no servidor; as pessoas criam a delas pela tela
async function criarEquipe() {
  const s = io(URL_APP, { transports: ['websocket'], auth: { device: 'teste-equipe-0001' } });
  const r = await new Promise(ok => s.emit('auth:register', { displayName: 'Equipe', passwordMode: 'fixed', password: 'SenhaDaEquipe1' }, ok));
  s.close();
  if (!r.ok) throw new Error(r.error);
  ultimaConta = Date.now();
}
async function entrar(p, id, senha) {
  await p.digitar('#login-id', id);
  await p.digitar('#login-password', senha);
  await p.tocar('#form-login [type=submit]');
  await p.ver('#app');
}
async function escrever(p, texto) {
  await p.digitar('#composer-input', texto);
  await p.tocar('.composer .send');
  await p.ver('.msg.own', texto, { ultimo: true });
}

// p é a pessoa (no PC ou no iPhone); adm é a tela da equipe que contracena com ela
async function percorrer(p, adm) {
  const nome = p.iphone ? 'Bia' : 'Caio', aba = (n) => p.tocar(`[data-aba="${n}"]`);
  const abrirAmigos = () => (p.iphone ? aba('amigos') : p.tocar('#rail-home'));
  const abrirConfig = async () => { if (p.iphone) { await aba('eu'); await p.tocar('.menu-item', 'Configurações'); } else await p.tocar('#me-bar [data-act="settings"]'); await p.ver('.settings-layout'); };
  const fecharJanela = async () => { await p.tocar('.modal-backdrop:last-child [data-close]'); await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop')); };
  const voltar = async () => { if (p.iphone) { await p.tocar('#btn-mobile-menu'); await p.esperar('voltar para a lista', () => document.documentElement.dataset.tela === 'lista' && !S.activeChannelId); } };
  const sair = async () => { await abrirConfig(); await p.tocar('#st-logout'); await p.tocar('.modal-foot .btn', 'Sair'); await p.ver('#form-login'); };
  const menuDaMensagem = async (texto, item) => { await p.segurar('.msg .msg-content', texto, { ultimo: true }); await p.tocar('.menu-item', item); };
  const servidorAberto = (nomeSrv) => p.tocar(`.rail-srv[title="${nomeSrv}"]`);
  let id = '', codigos = [], senha = 'PrimeiraSenha1';

  await passo(p, 'criar conta', async () => {
    await p.abrir(URL_APP);
    await p.ver('#form-login h1');
    await conferir(p, 'entrar');
    await p.tocar('[data-auth-go="register"]', 'Criar conta');
    await p.digitar('#reg-name', nome);
    await p.digitar('#reg-password', senha);
    await conferir(p, 'conta nova');
    const falta = 8100 - (Date.now() - ultimaConta); // o servidor aceita uma conta a cada 8 s por endereço
    ultimaConta = Date.now() + Math.max(0, falta);
    await sleep(Math.max(0, falta));
    await p.tocar('#form-register [type=submit]');
    await p.ver('#auth-credentials .code-grid');
    await conferir(p, 'códigos de recuperação');
    id = (await p.rodar(() => document.querySelector('#auth-credentials .id-number').textContent)).slice(1);
    codigos = await p.rodar(() => [...document.querySelectorAll('.code-grid code')].map(c => c.textContent));
    if (codigos.length !== 8) throw new Error(`esperava 8 códigos de recuperação, vieram ${codigos.length}`);
    await p.tocar('#cred-download');
    const arquivo = path.join(DIR, 'baixados', `nitegr-conta-${id}.txt`);
    for (let i = 0; i < 60 && !fs.existsSync(arquivo); i++) await sleep(50);
    if (!fs.existsSync(arquivo) || !fs.readFileSync(arquivo, 'utf8').includes(codigos[7])) throw new Error('o .txt baixado não tem os códigos');
    await p.tocar('#cred-ok');
    await p.tocar('#cred-continue');
    await p.ver('.modal .welcome');
    await conferir(p, 'boas-vindas');
    await p.tocar('.modal-foot .btn', 'Começar');
    await p.some('.modal .welcome');
  });

  await passo(p, 'sair, entrar e recuperar a senha', async () => {
    await sair();
    await p.digitar('#login-id', id);
    await p.digitar('#login-password', 'SenhaErrada9');
    await p.tocar('#form-login [type=submit]');
    await p.ver('.toast.error', 'ID ou senha incorretos');
    await entrar(p, id, senha);
    await sair();
    await p.tocar('[data-auth-go="recover"]');
    await p.digitar('#rec-id', id);
    await p.digitar('#rec-code', codigos[0]);
    await p.digitar('#rec-password', senha = 'SegundaSenha2');
    await conferir(p, 'recuperar acesso');
    await p.tocar('#form-recover [type=submit]');
    await p.ver('.toast', 'Restam 7');
    await p.ver('#app');
  });

  await passo(p, 'adicionar amigo pelo ID', async () => {
    await abrirAmigos();
    await conferir(p, 'amigos');
    await p.tocar('.topbar [data-act="add-friend"]');
    await p.digitar('#af-id', '1');
    await p.ver('#af-preview .af-card', 'Equipe');
    await conferir(p, 'adicionar amigo');
    await p.tocar('.modal-foot .btn', 'Enviar pedido');
    await p.some('.modal-head');
    await adm.tocar('#rail-home');
    await adm.tocar('[data-home-tab="pending"]');
    await adm.tocar(`.friend-row[data-fid="${id}"] [data-f="accept"]`);
    await p.tocar('[data-home-tab="all"]');
    await p.ver('.friend-row', 'Equipe');
    for (const t of ['pending', 'blocked', 'all']) { await p.tocar(`[data-home-tab="${t}"]`); await conferir(p, `amigos ${t}`); }
  });

  await passo(p, 'conversa particular', async () => {
    await p.tocar('.friend-row [data-f="dm"]');
    await p.ver('.chan-intro', 'Equipe');
    await escrever(p, `Oi, aqui é ${nome}`);
    await adm.tocar(`[data-open-dm="${id}"]`);
    await adm.ver('.msg-content', `aqui é ${nome}`);
    await escrever(adm, `Oi ${nome}, tudo certo`);
    await p.ver('.msg:not(.own) .msg-content', 'tudo certo');
    await conferir(p, 'conversa particular');
    await p.tocar('.msg:not(.own) [data-user]');
    await p.ver('.popover .pcard');
    await conferir(p, 'cartão de perfil');
    if (p.iphone) await p.rodar(() => closePop()); else await p.tecla('Escape');
    await voltar();
  });

  const srv = `Casa de ${nome}`;
  await passo(p, 'criar servidor e canal, convidar e entrar', async () => {
    if (p.iphone) await aba('conversas');
    await p.tocar('#rail-add');
    await p.digitar('#ns-name', srv);
    await conferir(p, 'criar servidor');
    await p.tocar('.modal-foot .btn', 'Criar');
    await p.ver('.srv-title', srv);
    await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
    await conferir(p, 'servidor novo');
    await p.tocar('[data-create-channel="text"]');
    await p.digitar('#cd-name', 'jogos');
    await conferir(p, 'criar canal');
    await p.tocar('.modal-foot .btn', 'Criar canal');
    await p.ver('.topbar h1', 'jogos');
    await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
    await p.tocar('.topbar [data-act="invite"]');
    await p.ver('.secret.big');
    await conferir(p, 'convite');
    const codigo = await p.rodar(() => document.querySelector('.secret.big').textContent);
    await fecharJanela();
    await adm.tocar('#rail-join');
    await adm.digitar('#js-code', codigo);
    await adm.tocar('.modal-foot .btn', 'Entrar');
    await adm.ver('.srv-title', srv);
    await adm.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
    await adm.tocar('.side-item.ch', 'jogos');
    await p.esperar('a equipe na lista de membros', (n) => S.servers.some(s => s.name === n && s.members['1']), [srv]);
  });

  await passo(p, 'mensagens', async () => {
    await escrever(p, 'primeira mensagem');
    await escrever(p, 'mensagem com erro');
    await menuDaMensagem('mensagem com erro', 'Editar');
    await p.rodar(() => { document.querySelector('.edit-box').value = ''; });
    await p.cdp('Input.insertText', { text: 'mensagem corrigida' });
    await p.tecla('Enter');
    await p.ver('.msg-content', 'mensagem corrigida');
    await p.ver('.edited', '(editada)');
    await adm.ver('.msg-content', 'mensagem corrigida');
    await escrever(p, 'esta vai sumir');
    await menuDaMensagem('esta vai sumir', 'Apagar');
    await p.tocar('.modal-foot .btn', 'Apagar');
    await p.some('.msg', 'esta vai sumir');
    await adm.some('.msg', 'esta vai sumir');
    await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));

    // responder: arrastando no iPhone, pelo botão da mensagem no PC
    if (p.iphone) await p.arrastar('.msg .msg-content', 'primeira mensagem', -80);
    else { await p.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 }); await p.rodar(() => { document.querySelector('.msg [data-mact="reply"]').click(); }); }
    await p.ver('#reply-bar', 'Respondendo a');
    await conferir(p, 'respondendo');
    await escrever(p, 'resposta aqui');
    await p.ver('.msg-ref', 'primeira mensagem');

    await p.segurar('.msg .msg-content', 'mensagem corrigida', { ultimo: true });
    await conferir(p, 'menu da mensagem');
    await p.tocar('.menu-item', 'Reagir');
    await conferir(p, 'emojis');
    await p.tocar('.emoji-pop [data-emoji="🔥"]');
    await p.ver('.react.mine', '🔥');
    await adm.tocar('.react', '🔥');
    await p.ver('.react.mine', '2');

    await menuDaMensagem('primeira mensagem', 'Fixar');
    await p.ver('.msg.pinned', 'primeira mensagem');
    await p.tocar('.topbar [data-act="pins"]');
    await p.ver('#side-panel .result', 'primeira mensagem');
    await conferir(p, 'fixadas');
    await p.tocar(p.iphone ? '.painel-volta' : '#side-panel [data-act="pins"]');

    await p.tocar('#btn-poll');
    await p.digitar('#poll-q', 'Qual jogo hoje?');
    await p.digitar('.poll-o:nth-child(1)', 'Damas');
    await p.digitar('.poll-o:nth-child(2)', 'Xadrez');
    await conferir(p, 'nova enquete');
    await p.tocar('.modal-foot .btn', 'Publicar enquete');
    await p.tocar('.poll-opt', 'Xadrez');
    await p.ver('.poll-opt.mine', '100%');
    await p.ver('.poll-foot', '1 voto');

    await menuDaMensagem('resposta aqui', 'Abrir tópico');
    await p.digitar('#thread-input', 'dentro do tópico');
    await p.tecla('Enter');
    await p.ver('.thread-msg', 'dentro do tópico');
    await conferir(p, 'tópico');
    await p.tocar(p.iphone ? '.painel-volta' : '#thread-close');
    await p.ver('.thread-pill', '1 resposta');

    await p.tocar('.topbar [data-act="search"]');
    await p.digitar('#search-input', 'corrigida');
    await p.tecla('Enter');
    await p.ver('#search-results .result', 'mensagem corrigida');
    await conferir(p, 'busca');
    await p.tocar(p.iphone ? '.painel-volta' : '#side-panel [data-act="search"]');
    await p.tocar('.topbar [data-act="members"]');
    await p.ver('.member', 'Equipe');
    await conferir(p, 'membros');
    await p.tocar(p.iphone ? '.painel-volta' : '.topbar [data-act="members"]');

    p.arquivo = IMAGEM;
    await p.tocar('.composer label.tool');
    await p.ver('#attach-bar .up-card');
    await p.esperar('o anexo subir', () => chat.uploads.every(u => u.id));
    await conferir(p, 'anexo pronto');
    await p.tocar('.composer .send');
    await p.esperar('a imagem aparecer', () => [...document.querySelectorAll('.att-media img')].some(i => i.naturalWidth === 192));
    await adm.esperar('a imagem para quem recebe', () => [...document.querySelectorAll('.att-media img')].some(i => i.naturalWidth === 192));
    await conferir(p, 'canal cheio');
    await p.tocar('.att-media img', '', { ultimo: true });
    await p.ver('.lightbox img');
    await conferir(p, 'imagem aberta');
    if (p.iphone) await p.rodar(() => modalStack.at(-1).close()); else await p.tecla('Escape');
    await p.esperar('fechar a imagem', () => !document.querySelector('.modal-backdrop'));
    await voltar();
  });

  await passo(p, 'configurações do servidor', async () => {
    await p.tocar('.srv-title');
    await conferir(p, 'menu do servidor');
    await p.tocar('.menu-item', 'Configurações do servidor');
    await p.ver('.modal [data-sstab]');
    for (const t of await p.rodar(() => [...document.querySelectorAll('[data-sstab]')].map(b => b.dataset.sstab))) { await p.tocar(`[data-sstab="${t}"]`); await conferir(p, `servidor › ${t}`); }
    await fecharJanela();
  });

  await passo(p, 'perfil e tema', async () => {
    if (p.iphone) await aba('conversas');
    await abrirConfig();
    p.arquivo = IMAGEM;
    await p.tocar('#pe-avatar');
    await p.ver('#pe-card .avatar img');
    await p.digitar('#pe-about', `Sobre ${nome}`);
    await p.tocar('#pe-save');
    await p.ver('.toast', 'Perfil salvo');
    await adm.esperar('o perfil novo chegar para os outros', (i, n) => S.profiles[i].about === `Sobre ${n}` && S.profiles[i].avatar, [id, nome]);
    for (const t of await p.rodar(() => [...document.querySelectorAll('[data-stab]')].map(b => b.dataset.stab))) { await p.tocar(`[data-stab="${t}"]`); await conferir(p, `configurações › ${t}`); }
    await p.tocar('[data-stab="appearance"]');
    await p.tocar('[data-theme-opt="light"]');
    await p.esperar('o tema claro', () => document.documentElement.dataset.theme === 'light');
    await conferir(p, 'tema claro');
  });

  await passo(p, 'idioma', async () => {
    await p.escolher('#ap-idioma', 'en');
    await p.esperar('o app em inglês', () => document.documentElement.lang === 'en' && S.ready);
    if (p.iphone) await aba('amigos'); else await p.tocar('#rail-home');
    await p.ver('[data-home-tab="all"]', 'All');
    if (await p.rodar(() => document.documentElement.dataset.theme) !== 'light') throw new Error('o tema se perdeu ao recarregar');
    await conferir(p, 'inglês');
    if (p.iphone) { await aba('eu'); await p.tocar('.menu-item:last-of-type'); } else await p.tocar('#me-bar [data-act="settings"]');
    await p.tocar('[data-stab="appearance"]');
    await conferir(p, 'aparência em inglês');
    await p.escolher('#ap-idioma', 'pt');
    await p.esperar('o app em português', () => document.documentElement.lang === 'pt-BR' && S.ready);
  });

  await passo(p, 'suporte', async () => {
    const principal = await p.rodar(() => S.servers.find(s => s.id === 'srv-geral').name);
    await servidorAberto(principal);
    await p.tocar('[data-channel-open="ch-bem-vindo"]');
    await p.ver('.sup-pagina h2');
    await conferir(p, 'boas-vindas do suporte');
    await p.tocar('.sup-pagina [data-act="read-rules"]');
    await p.ver('.sup-regras');
    await conferir(p, 'regras');
    await p.tocar('[data-act="accept-rules"]');
    await escrever(p, `dúvida de ${nome}`);
    await voltar();
    await p.tocar('.side-equipe');
    await p.tocar('[data-tipo="ideia"]');
    await p.digitar('#sup-titulo', `Ideia de ${nome}`);
    await p.digitar('#sup-texto', 'Quero um botão que faça café.');
    await conferir(p, 'falar com a equipe');
    await p.tocar('#sup-enviar');
    await p.ver('.ped.aberto .ped-situacao', 'Recebido');
    await adm.tocar('#rail-admin');
    await adm.tocar('[data-atab="support"]');
    await adm.tocar('.ped-topo', `Ideia de ${nome}`);
    await adm.digitar('.ped-resposta textarea', `Anotado, ${nome}`);
    await adm.tocar('.ped-resposta [data-responder]');
    await p.ver('.ped-fala.equipe', `Anotado, ${nome}`);
    await adm.tocar('[data-sit="feito"]');
    await p.ver('.ped-situacao', 'Resolvido');
    await conferir(p, 'pedido respondido');
    await fecharJanela();
  });

  await passo(p, 'loja', async () => {
    if (p.iphone) await aba('loja'); else await p.tocar('#rail-shop');
    await p.ver('.shop-hero');
    await conferir(p, 'loja');
    const antes = await p.rodar(() => S.me.points);
    const item = await p.rodar(() => S.shop.items.filter(i => !i.hidden && !i.grOnly && i.category === 'nameColor' && itemPrice(i).price <= S.me.points).sort((a, b) => a.price - b.price)[0].id);
    await p.tocar(`.shop-sec [data-shop="buy"][data-id="${item}"]`);
    await p.ver('.item-modal');
    await conferir(p, 'item da loja');
    await p.tocar('.modal-foot .btn', 'Comprar por');
    await p.esperar('a compra', (i, n) => S.me.inventory.includes(i) && S.me.points < n, [item, antes]);
    await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
    // a compra já põe o item em uso; tirar e pôr de volta
    await p.tocar(`.shop-sec [data-shop="equip"][data-id="${item}"]`, 'Remover');
    await p.tocar(`.shop-sec [data-shop="equip"][data-id="${item}"]`, 'Usar');
    await p.esperar('usar o item', (i) => S.me.equipped.nameColor === i, [item]);
    await p.tocar('[data-cat="bundles"]');
    await conferir(p, 'pacotes');
    if (p.iphone) await aba('planos'); else await p.tocar('#rail-gr');
    await p.ver('#view-gr');
    await conferir(p, 'planos');
  });

  await passo(p, 'voltar para a conversa', async () => {
    if (p.iphone) await aba('conversas');
    await servidorAberto(srv);
    await p.tocar('.side-item.ch', 'jogos');
    await p.ver('.msg-content', 'mensagem corrigida');
  });
}

async function servidorCaiEVolta(pessoas, todos) {
  await sleep(500); // a gravação em disco é agendada para 300 ms depois
  for (const p of todos) p.tolerar = /WebSocket|ERR_CONNECTION|transport=polling|CONNECTION_/;
  await desligarServidor();
  await Promise.all(pessoas.map(p => passo(p, 'servidor cai', async () => {
    await p.ver('.conn-banner');
    await conferir(p, 'sem conexão');
    await p.digitar('#composer-input', 'escrita sem conexão');
    await p.tocar('.composer .send');
    await p.ver('#outbox-bar', '1 mensagem na fila');
  })));
  await ligarServidor();
  await Promise.all(todos.map(p => p.esperar('reconectar', () => S.socket.connected && !document.querySelector('#conn-banner'), [], 15000)));
  for (const p of todos) p.tolerar = null;
  await Promise.all(pessoas.map(p => passo(p, 'servidor volta', async () => {
    await p.ver('.msg.own', 'escrita sem conexão', { prazo: 15000 });
    await p.some('#outbox-bar', 'na fila');
    await p.ver('.msg-content', 'mensagem corrigida');
    if (await p.rodar(() => S.channelCache.get(S.activeChannelId).list.filter(m => m.content === 'escrita sem conexão').length) !== 1) throw new Error('a mensagem da fila chegou repetida');
    await conferir(p, 'reconectado');
  })));
}

// o painel da equipe também precisa caber nas duas telas
async function percorrerPainel(p) {
  if (p.iphone) { await p.tocar('[data-aba="eu"]'); await p.tocar('.menu-item', 'Painel ADM'); } else await p.tocar('#rail-admin');
  for (const t of await p.esperar('as abas do painel', () => [...document.querySelectorAll('[data-atab]')].map(b => b.dataset.atab))) {
    await p.tocar(`[data-atab="${t}"]`);
    await p.esperar(`painel ${t}`, () => { const b = document.querySelector('#adm-body'); return b?.childElementCount && !/Carregando/.test(b.innerText); });
    await conferir(p, `painel › ${t}`);
  }
}

async function passo(p, titulo, fn) {
  const t = Date.now();
  p.passo = titulo;
  try { await fn(); } catch (e) { e.message = `em "${titulo}": ${e.message}`; throw e; }
  if (process.env.TELAS_TEMPO) console.log(`    ${((Date.now() - inicio) / 1000).toFixed(1)}s ${p.nome} · ${titulo}: ${Date.now() - t} ms`);
}
// como Promise.all, mas espera todos pararem antes de contar o primeiro erro
async function todos(lista) {
  const r = await Promise.allSettled(lista);
  const falha = r.find(x => x.status === 'rejected');
  if (falha) throw falha.reason;
  return r.map(x => x.value);
}

(async () => {
  let navegador = null, erro = null;
  const paginas = [];
  try {
    await ligarServidor();
    await criarEquipe();
    navegador = await abrirNavegador();
    const nova = async (o) => { const p = await navegador.novaPagina({ armazenar: { dgr_idioma: 'pt' }, baixarEm: path.join(DIR, 'baixados'), ...o }); paginas.push(p); return p; };
    // uma entrada por vez: o aviso de "novo acesso" é da conta, e duas juntas o entregariam na tela errada
    let fila = Promise.resolve();
    const abrirEquipe = (o) => { const r = fila.then(() => entrarNaEquipe(o)); fila = r.catch(() => {}); return r; };
    const entrarNaEquipe = async (o) => {
      const p = await nova({ ...o, armazenar: { dgr_idioma: 'pt', dgr_welcomed_1: '1' } });
      await p.abrir(URL_APP);
      await entrar(p, '1', 'SenhaDaEquipe1');
      await p.ver('.modal', 'Novo acesso à sua conta'); // aparelho novo: a pessoa é avisada
      await p.tocar('.modal-foot .btn', 'Entendi');
      return p;
    };
    // os dois aparelhos andam ao mesmo tempo e se encontram na queda do servidor
    const pessoas = await todos(['pc', 'iphone'].filter(so => !process.env.TELAS_SO || process.env.TELAS_SO === so).map(async (so) => {
      const p = await nova({ nome: so === 'pc' ? 'PC' : 'iPhone', iphone: so === 'iphone' });
      await percorrer(p, await abrirEquipe({ nome: `equipe (com ${p.nome})` }));
      return p;
    }));
    await servidorCaiEVolta(pessoas, paginas);
    await todos([paginas.find(p => p.nome.startsWith('equipe')), abrirEquipe({ nome: 'equipe no iPhone', iphone: true })].map(async (x) => { const p = await x; await passo(p, 'painel da equipe', () => percorrerPainel(p)); }));
  } catch (e) {
    erro = e;
    for (const p of paginas) await p.foto(path.join(FOTOS || os.tmpdir(), `nitegr-falha-${p.nome.replace(/\W+/g, '-')}.png`)).catch(() => {});
  }
  for (const p of paginas) for (const t of p.problemas) anotar(`${p.nome} › ${p.passo || ''}`, t);
  await navegador?.fechar();
  await desligarServidor();
  for (let i = 0; i < 10; i++) { try { fs.rmSync(DIR, { recursive: true, force: true }); break; } catch { await sleep(200); } }

  for (const [texto, telas] of defeitos) console.error(`  DEFEITO ${texto}\n          em ${telas.join(', ')}`);
  if (erro) console.error(`  PAROU ${erro.message}\n          fotos em ${FOTOS || os.tmpdir()}/nitegr-falha-*.png`);
  const s = ((Date.now() - inicio) / 1000).toFixed(0);
  if (erro || defeitos.size) { console.error(`  telas: FALHOU (${defeitos.size} defeito(s), ${s} s)`); process.exit(1); }
  console.log(`  telas: OK (PC e iPhone, ${s} s)`);
  process.exit(0);
})();
