// Percorre o app de verdade no Edge sem janela, como uma pessoa faria: no PC e no iPhone.
// Falha com erro de script, erro no console, pedido que não chegou, tela mais larga que o
// aparelho e botão sem nome. Roda com `npm run test:telas`; pula se não houver Edge.
//   NITEGR_FOTOS=<pasta>  guarda uma foto de cada tela    TELAS_PORTA=<n>  fixa a porta (o iPhone usa a seguinte)
//   node tests/telas.js pc|iphone   percorre só um aparelho; sem nada, os dois ao mesmo tempo
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const SO = ['pc', 'iphone'].includes(process.argv[2]) ? process.argv[2] : '';
const { io } = require('socket.io-client');
const { abrirNavegador, acharEdge, sleep } = require('./navegador');

if (!acharEdge()) { console.log('  telas: PULADO (o Microsoft Edge não está instalado; aponte NITEGR_EDGE para o msedge)'); process.exit(0); }

const ROOT = path.join(__dirname, '..');
// cada aparelho tem o seu servidor e o seu navegador, em processos separados
if (!SO) {
  Promise.all(['pc', 'iphone'].map(so => new Promise(fim => spawn(process.execPath, [__filename, so], { stdio: 'inherit' }).once('exit', fim))))
    .then(saidas => process.exit(saidas.some(Boolean) ? 1 : 0));
  return;
}
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nitegr-telas-'));
const PORTA = Number(process.env.TELAS_PORTA) + (SO === 'iphone' ? 1 : 0) || 36000 + Math.floor(Math.random() * 900);
const URL_APP = `http://127.0.0.1:${PORTA}`;
const FOTOS = process.env.NITEGR_FOTOS || '';
const IMAGEM = path.join(ROOT, 'public', 'icon-192.png');
const FOTOS_DO_ANEXO = [IMAGEM, path.join(ROOT, 'public', 'icon-512.png'), path.join(ROOT, 'public', 'apple-touch-icon.png')];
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
  for (let i = 0; i < 250; i++) {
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
// o servidor aceita uma conta a cada 8 s por endereço
async function vezDeCriarConta() {
  const falta = Math.max(0, 8100 - (Date.now() - ultimaConta));
  ultimaConta = Date.now() + falta;
  await sleep(falta);
}
// com o PC ocupado o clique atrasa e a conta cai dentro dos 8 s da anterior: espera a vez e tenta de novo
async function enviarConta(p) {
  for (let vez = 0; vez < 4; vez++) {
    await vezDeCriarConta();
    await p.tocar('#form-register [type=submit]');
    const cedo = await p.rodar(async () => {
      for (let i = 0; i < 50; i++) {
        if (document.querySelector('#auth-credentials .code-grid')) return false;
        if (document.querySelector('#form-register')?.innerText.includes('Aguarde alguns segundos')) return true;
        await new Promise(r => setTimeout(r, 100));
      }
      return false;
    });
    if (!cedo) return;
  }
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
  const abrirConfig = async () => { if (p.iphone) { await aba('eu'); await p.tocar('.menu-item:last-of-type'); } else await p.tocar('#me-bar [data-act="settings"]'); await p.ver('.settings-layout'); };
  // no iPhone a lista de assuntos e o assunto são duas telas
  const abrirAjuste = async (sel) => { if (p.iphone && await p.rodar(() => !document.querySelector('.settings-layout').classList.contains('so-lista'))) await p.tocar('.set-topo .painel-volta'); await p.tocar(sel); };
  const ajustes = (nome) => p.rodar((n) => [...document.querySelectorAll(`[data-${n}]`)].filter(b => getComputedStyle(b).display !== 'none').map(b => b.dataset[n]), nome);
  // no iPhone fixadas e membros ficam no "…" da conversa, e o painel cobre a tela
  const abrirPainel = async (qual, nomeNoMenu) => { if (p.iphone && nomeNoMenu) { await p.tocar('[data-act="chat-more"]'); await p.tocar('.menu-item', nomeNoMenu); } else await p.tocar(`.topbar [data-act="${qual}"]`); };
  const fecharPainel = async (qual) => { await p.tocar(p.iphone ? '#side-panel .painel-volta' : `.topbar [data-act="${qual}"]`); await p.esperar('fechar o painel', () => !S.panel); };
  const semJanela = () => p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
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
    await enviarConta(p);
    await p.ver('#auth-credentials .code-grid');
    await conferir(p, 'códigos de recuperação');
    if (!p.iphone && await p.rodar(() => document.querySelector('#cred-continue').getBoundingClientRect().bottom > innerHeight)) anotar('PC › códigos de recuperação', 'PC: o botão "Continuar" fica abaixo da tela de 768 px');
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
    if (await p.rodar(() => document.querySelectorAll('.escolha').length) !== 3) throw new Error('as boas-vindas não têm as três escolhas');
    await p.tocar('.escolha', 'Adicionar um amigo');
    await p.ver('#af-id');
    await fecharJanela();
  });

  await passo(p, 'sair, entrar e recuperar a senha', async () => {
    await sair();
    await p.digitar('#login-id', id);
    await p.digitar('#login-password', 'SenhaErrada9');
    await p.tocar('#form-login [type=submit]');
    await p.ver('#form-login .auth-erro', 'Número ou senha incorretos');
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
    await p.ver('.friend-row [data-act="call"]');
    await p.tocar('.friend-row [data-f="dm"]');
    await p.ver('.chan-intro', 'Equipe');
    await p.ver('.topbar [data-act="call"]'); // ligar para o amigo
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

  await passo(p, 'pergunta do dia', async () => {
    await adm.rodar(() => rpc('pergunta:responder', { texto: 'resposta da equipe' }));
    if (p.iphone) await aba('conversas'); else await p.tocar('#rail-home');
    await p.tocar('.pergunta', 'Equipe já respondeu');
    await p.ver('#pergunta-texto');
    if (await p.rodar(() => document.body.innerText.includes('resposta da equipe'))) throw new Error('a resposta do amigo apareceu antes da hora');
    await conferir(p, 'pergunta do dia');
    await p.digitar('#pergunta-texto', `resposta de ${nome}`);
    await p.tocar('.pergunta-janela [type=submit]');
    await p.ver('.pergunta-resposta', 'resposta da equipe');
    await conferir(p, 'respostas do dia');
    await fecharJanela();
    await p.ver('.pergunta.feita', 'Ver respostas');
  });

  const srv = `Casa de ${nome}`;
  await passo(p, 'criar servidor e canal, convidar e entrar', async () => {
    if (p.iphone) await aba('conversas');
    await p.tocar('#rail-add');
    await p.digitar('#ns-name', srv);
    await p.tocar('[data-modelo="jogos"]');
    await p.ver('#ns-salas .sala', 'montar time');
    await conferir(p, 'criar servidor');
    await p.tocar('.modal-foot .btn', 'Criar servidor');
    await p.ver('#inv-link'); // o servidor nasce já oferecendo o convite
    await conferir(p, 'convite');
    const codigo = await p.rodar(() => document.querySelector('#inv-link').value);
    if (!/\/convite\/\w+$/.test(codigo)) throw new Error('link de convite estranho: ' + codigo);
    await fecharJanela();
    await p.ver('.srv-title', srv);
    for (const c of ['geral', 'montar-time', 'clipes', 'Sala principal']) await p.ver('.side-item.ch', c);
    await conferir(p, 'servidor novo');
    await p.tocar('[data-create-channel="text"]');
    await p.digitar('#cd-name', 'jogos');
    await conferir(p, 'criar canal');
    await p.tocar('.modal-foot .btn', 'Criar canal');
    await p.ver('.topbar h1', 'jogos');
    await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
    await adm.tocar('#rail-join');
    await adm.digitar('#js-code', codigo);
    await adm.ver('#js-prev .convite-card', srv);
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
    await abrirPainel('pins', 'Mensagens fixadas');
    await p.ver('#side-panel .result', 'primeira mensagem');
    await conferir(p, 'fixadas');
    await fecharPainel('pins');

    if (p.iphone) { await p.tocar('.tool.mais'); await p.tocar('.menu-item', 'Enquete'); } else { await p.tocar('#btn-mais'); await p.tocar('.menu-item', 'Enquete'); }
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
    await p.tocar(p.iphone ? '#side-panel .painel-volta' : '#thread-close');
    await p.ver('.thread-pill', '1 resposta');

    await p.tocar('.topbar [data-act="search"]');
    await p.digitar('#search-input', 'corrigida');
    await p.tecla('Enter');
    await p.ver('#search-results .result', 'mensagem corrigida');
    await conferir(p, 'busca');
    await fecharPainel('search');
    await abrirPainel('members', 'Membros');
    await p.ver('.member', 'Equipe');
    await conferir(p, 'membros');
    await fecharPainel('members');

    await p.tocar('#btn-emoji');
    await p.tocar('[data-aba-emoji="figurinhas"]');
    await conferir(p, 'figurinhas');
    await p.tocar('[data-figurinha="capivara"]');
    await p.ver('.msg.own .figurinha');
    await adm.ver('.msg:not(.own) .figurinha');
  });

  await passo(p, 'várias fotos e filtros da busca', async () => {
    p.arquivo = FOTOS_DO_ANEXO;
    if (p.iphone) { await p.tocar('.tool.mais'); await p.tocar('.menu-item', 'Foto ou vídeo'); }
    else {
      // pelo teclado: Shift+Tab a partir do campo de texto chega no anexo
      await p.tocar('#composer-input');
      await p.tecla('Tab', 'Tab', 9, 8);
      if (await p.rodar(() => document.activeElement.id) !== 'file-input') anotar('PC › anexo', 'PC: anexar arquivo não é alcançado pelo Tab');
      await p.tocar('.composer label.tool');
    }
    await p.esperar('os três anexos subirem', () => chat.uploads.length === 3 && chat.uploads.every(u => u.id));
    await conferir(p, 'anexos prontos');
    await p.tocar('.composer .send');
    for (const quem of [p, adm]) await quem.esperar('as três fotos', () => { const f = [...document.querySelectorAll('.fotos .att-media img')]; return f.length === 3 && f.every(i => i.naturalWidth); });
    await escrever(adm, 'recado da equipe');
    await conferir(p, 'canal cheio');
    await p.tocar('.fotos .att-media img');
    await p.ver('.lb-conta', '1 / 3');
    await conferir(p, 'fotos abertas');
    if (p.iphone) await p.arrastar('.lb-palco img', '', -120); else await p.tecla('ArrowRight', 'ArrowRight', 39);
    await p.ver('.lb-conta', '2 / 3');
    if (p.iphone) await sleep(400); // logo depois de um arrasto o navegador trata o toque como "pare de deslizar"
    await p.tocar('[data-lb="1"]');
    await p.ver('.lb-conta', '3 / 3');
    await p.tocar('.lb-barra [data-close]');
    await semJanela();

    await abrirPainel('search');
    await p.rodar(() => { document.querySelector('#search-input').value = ''; }); // o texto da busca anterior continua valendo junto
    await p.tocar('[data-tem="image"]');
    await p.esperar('só a mensagem com fotos', () => document.querySelectorAll('#search-results .result').length === 1 && document.querySelectorAll('#search-results .result-foto').length === 3);
    await conferir(p, 'busca por foto');
    await p.tocar('[data-tem="image"]');
    await p.escolher('#search-de', '1');
    await p.esperar('só o que a equipe escreveu', () => { const r = [...document.querySelectorAll('#search-results .result')]; return r.length === 1 && r[0].innerText.includes('recado da equipe'); });
    await p.escolher('#search-de', '');
    await fecharPainel('search');
    await voltar();
  });

  await passo(p, 'configurações do servidor', async () => {
    await p.tocar('.srv-title');
    await conferir(p, 'menu do servidor');
    await p.tocar('.menu-item', 'Configurações do servidor');
    await p.ver('.modal [data-sstab]');
    await conferir(p, 'configurações do servidor');
    for (const t of await ajustes('sstab')) { await abrirAjuste(`[data-sstab="${t}"]`); await conferir(p, `servidor › ${t}`); }
    await fecharJanela();
  });

  await passo(p, 'sala de voz', async () => {
    await p.tocar('.side-item.ch', 'Sala principal');
    await p.esperar('entrar na call', () => voice.channelId && !voice.joining);
    if (p.iphone) {
      await p.ver('.tela-call .call-pessoa', nome);
      await conferir(p, 'call aberta');
      await p.tocar('.tela-call [data-call="fechar"]');
      await p.ver('.barra-call.fora .call-tempo');
      await conferir(p, 'barra da call na lista');
      await p.tocar('.side-item.ch', 'jogos');
      await p.ver('.barra-call.dentro .call-tempo');
      await conferir(p, 'barra da call na conversa');
      await p.tocar('.barra-call.dentro [data-call="mudo"]');
      await p.esperar('silenciar', () => voice.muted);
      await p.tocar('.barra-call.dentro [data-call="sair"]');
    } else {
      await p.ver('#voice-panel');
      await conferir(p, 'painel de voz');
      await p.rodar(() => leaveVoice());
    }
    await p.esperar('sair da call', () => !voice.channelId && !document.querySelector('.barra-call:not(.hidden)'));
    await voltar();
  });

  await passo(p, 'perfil e tema', async () => {
    if (p.iphone) await aba('conversas');
    await abrirConfig();
    await conferir(p, 'configurações');
    await p.digitar('#st-busca', 'idioma');
    await p.tocar('[data-ajuste="Idioma"]');
    await p.ver('#ap-idioma');
    await abrirAjuste('#st-busca');
    await p.rodar(() => { const b = document.querySelector('#st-busca'); b.value = ''; b.oninput(); b.blur(); });
    await abrirAjuste('[data-stab="profile"]');
    p.arquivo = IMAGEM;
    await p.tocar('#pe-avatar');
    await p.ver('#pe-card .avatar img');
    await p.digitar('#pe-about', `Sobre ${nome}`);
    await p.tocar('#pe-save');
    await p.ver('.toast', 'Perfil salvo');
    await adm.esperar('o perfil novo chegar para os outros', (i, n) => S.profiles[i].about === `Sobre ${n}` && S.profiles[i].avatar, [id, nome]);
    const abasDeAjuste = await p.rodar(() => [...document.querySelectorAll('[data-stab]')].map(b => b.dataset.stab)).then(async (todas) => {
      if (p.iphone) await p.tocar('.set-topo .painel-volta');
      const visiveis = await ajustes('stab');
      if (p.iphone && visiveis.includes('keys')) anotar('iPhone › configurações', 'iPhone: a aba Atalhos aparece onde não há teclado');
      return todas.filter(t => visiveis.includes(t));
    });
    for (const t of abasDeAjuste) { await abrirAjuste(`[data-stab="${t}"]`); await conferir(p, `configurações › ${t}`); }
    await abrirAjuste('[data-stab="appearance"]');
    await p.tocar('[data-theme-opt="light"]');
    await p.esperar('o tema claro', () => document.documentElement.dataset.theme === 'light');
    await conferir(p, 'tema claro');
  });

  await passo(p, 'idioma', async () => {
    await p.escolher('#ap-idioma', 'en');
    await p.esperar('o app em inglês', () => document.documentElement.lang === 'en' && S.ready);
    await abrirAmigos();
    await p.ver('[data-home-tab="all"]', 'All');
    await p.some('.daily small', 'seguido');
    if (await p.rodar(() => document.documentElement.dataset.theme) !== 'light') throw new Error('o tema se perdeu ao recarregar');
    await conferir(p, 'inglês');
    // alemão tem as palavras mais compridas; árabe vira a tela da direita para a esquerda
    for (const [cod, lingua] of [['de', 'alemão'], ['ar', 'árabe']]) {
      await p.rodar((c) => { mudarIdioma(c); }, cod).catch(() => {});
      await p.esperar(`o app em ${lingua}`, (c) => document.documentElement.lang === c && S.ready && document.querySelector('#app:not(.hidden)'), [cod]);
      if (await p.rodar(() => document.documentElement.dir) !== (cod === 'ar' ? 'rtl' : '')) throw new Error(`direção errada em ${lingua}`);
      await abrirAmigos();
      await conferir(p, `amigos em ${lingua}`);
      if (p.iphone) await aba('conversas');
      await servidorAberto(srv);
      if (p.iphone) await conferir(p, `canais em ${lingua}`);
      await p.tocar('.side-item.ch', 'jogos');
      await p.ver('.msg-content', 'mensagem corrigida');
      await conferir(p, `conversa em ${lingua}`);
      await voltar();
      if (p.iphone) await aba('loja'); else await p.tocar('#rail-shop');
      await p.ver('.shop-hero');
      await conferir(p, `loja em ${lingua}`);
      if (p.iphone) await aba('planos'); else await p.tocar('#rail-gr');
      await p.ver('.gr-page');
      await conferir(p, `planos em ${lingua}`);
      await abrirConfig();
      await conferir(p, `configurações em ${lingua}`);
      for (const t of ['security', 'appearance']) { await abrirAjuste(`[data-stab="${t}"]`); await conferir(p, `${t} em ${lingua}`); }
      if (cod === 'de') await fecharJanela();
    }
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
    await p.tocar('[data-tipo="ajuda"]');
    await p.digitar('#sup-titulo', `Erro de ${nome}`);
    await p.digitar('#sup-texto', 'A tela trava quando abro a loja.');
    await conferir(p, 'falar com a equipe');
    await p.tocar('#sup-enviar');
    await p.ver('.ped.aberto .ped-situacao', 'Recebido');
    await adm.tocar('#rail-admin');
    await adm.tocar('[data-atab="support"]');
    await adm.tocar('.ped-topo', `Erro de ${nome}`);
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

  await passo(p, 'não lidas continuam depois de recarregar', async () => {
    await adm.tocar(`.rail-srv[title="${srv}"]`);
    await adm.tocar('.side-item.ch', 'jogos');
    await escrever(adm, 'chegou enquanto você estava fora');
    await p.ver(`.rail-srv.unread[title="${srv}"]`);
    await p.rodar(() => { window.antiga = true; location.reload(); });
    await p.esperar('o app reabrir', () => !window.antiga && S.ready);
    if (p.iphone) await aba('conversas'); else await p.tocar('#rail-home');
    await p.ver(`.rail-srv.unread[title="${srv}"]`);
    if (p.iphone) {
      await servidorAberto(srv);
      await p.ver('.side-item.ch.unread', 'jogos');
      await conferir(p, 'canal com não lidas');
      await p.tocar('.side-item.ch', 'jogos');
    } else await p.rodar((n) => { // dois cliques antes de o servidor responder: a marca de novas não pode sumir
      const s = S.servers.find(x => x.name === n), c = s.channels.find(x => x.name === 'jogos');
      openServer(s.id); openChannel(c.id); openChannel(c.id);
    }, srv);
    await p.ver('.new-sep', 'Novas');
    await p.ver('.msg-content', 'chegou enquanto você estava fora');
    await p.esperar('deixar de ser não lida', () => !S.unread.has(S.activeChannelId));
    await p.ver('.msg-content', 'mensagem corrigida');
  });
}

// quem chega por link: vê de onde veio, cria a conta e cai direto no que o link pedia
async function chegarPorLink(p, link, titulo, nome) {
  await p.abrir(`${URL_APP}/?${link}`);
  await p.ver('#auth-link', titulo);
  await p.ver('#form-register h1');
  if (await p.rodar(() => location.search)) throw new Error('o link continuou no endereço');
  await conferir(p, `conta nova pelo link de ${p.passo}`);
  await p.digitar('#reg-name', nome);
  await p.digitar('#reg-password', 'SenhaDoLink1');
  await enviarConta(p);
  await p.tocar('#cred-ok');
  await p.tocar('#cred-continue');
}
async function links(nova, adm, iphone) {
  const codigo = await adm.rodar(async () => { const r = await rpc('server:create', { name: 'Clube do link' }); return (await rpc('invite:create', { serverId: r.serverId })).code; });
  const convidado = await nova({ nome: 'convidado', iphone });
  await passo(convidado, 'convite', async () => {
    await chegarPorLink(convidado, `convite=${codigo}`, 'Clube do link', 'Davi');
    await convidado.ver('#js-prev .convite-card', 'Clube do link');
    await conferir(convidado, 'convite recebido');
    await convidado.tocar('.modal-foot .btn', 'Entrar');
    await convidado.ver('.srv-title', 'Clube do link');
    await convidado.ver('#composer-input'); // cai direto na conversa, também no iPhone
    await conferir(convidado, 'dentro do servidor');
  });
  const amigo = await nova({ nome: 'amigo', iphone });
  await passo(amigo, 'amizade', async () => {
    await chegarPorLink(amigo, 'amigo=1', '#1', 'Elis');
    await amigo.ver('#af-preview .af-card', 'Equipe');
    await conferir(amigo, 'link de amizade');
    await amigo.tocar('.modal-foot .btn', 'Enviar pedido');
    await adm.esperar('o pedido de quem veio pelo link', () => S.me.incoming.some(i => S.profiles[i]?.displayName === 'Elis'));
  });
}

async function servidorCaiEVolta(pessoas, todos) {
  await sleep(500); // a gravação em disco é agendada para 300 ms depois
  for (const p of todos) p.tolerar = /WebSocket|ERR_CONNECTION|transport=polling|CONNECTION_/;
  await desligarServidor();
  await Promise.all(pessoas.map(p => passo(p, 'servidor cai', async () => {
    await p.ver('.conn-banner');
    await conferir(p, 'sem conexão');
    if (p.iphone && await p.rodar(() => document.querySelector('.conn-banner').getBoundingClientRect().top < document.querySelector('#topbar').getBoundingClientRect().bottom)) anotar('iPhone › sem conexão', 'iPhone: o aviso de conexão cobre a barra de cima');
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
    if (t === 'platform') {
      await p.tocar('#db-restaurar');
      await p.ver('.restaurar [data-arquivo]');
      await conferir(p, 'restaurar backup');
      await p.tocar('.restaurar [data-nao]');
      await p.esperar('fechar a janela', () => !document.querySelector('.modal-backdrop'));
    }
  }
}

async function passo(p, titulo, fn) {
  const t = Date.now();
  p.passo = titulo;
  try { await fn(); } catch (e) { e.message = `em "${titulo}": ${e.message}`; throw e; }
  if (process.env.TELAS_TEMPO) console.log(`    ${((Date.now() - inicio) / 1000).toFixed(1)}s ${p.nome} · ${titulo}: ${Date.now() - t} ms`);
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
      // o aviso de aparelho novo aparece nos aparelhos que já estavam na conta, não no que acabou de entrar
      // (e a primeira entrada, sem ninguém conectado, fica guardada para o aparelho seguinte)
      const antes = paginas.filter(x => x !== p && /equipe/.test(x.nome));
      for (const q of antes.length ? [...antes, p] : []) {
        await q.ver('.modal', 'Novo acesso à sua conta');
        await q.tocar('.modal-foot .btn', 'Entendi');
      }
      return p;
    };
    const iphone = SO === 'iphone';
    const adm = await abrirEquipe({ nome: 'equipe' });
    const pessoa = await nova({ nome: iphone ? 'iPhone' : 'PC', iphone });
    const chegando = links(nova, adm, iphone);
    chegando.catch(() => {}); // o erro é contado no await lá embaixo
    await percorrer(pessoa, adm);
    await chegando;
    await servidorCaiEVolta([pessoa], paginas);
    const painel = iphone ? await abrirEquipe({ nome: 'equipe no iPhone', iphone }) : adm;
    await passo(painel, 'painel da equipe', () => percorrerPainel(painel));
  } catch (e) {
    erro = e;
    for (const p of paginas) await p.foto(path.join(FOTOS || os.tmpdir(), `nitegr-falha-${SO}-${p.nome.replace(/\W+/g, '-')}.png`)).catch(() => {});
  }
  for (const p of paginas) for (const t of p.problemas) anotar(`${p.nome} › ${p.passo || ''}`, t);
  await navegador?.fechar();
  await desligarServidor();
  for (let i = 0; i < 10; i++) { try { fs.rmSync(DIR, { recursive: true, force: true }); break; } catch { await sleep(200); } }

  for (const [texto, telas] of defeitos) console.error(`  DEFEITO ${texto}\n          em ${telas.join(', ')}`);
  if (erro) console.error(`  PAROU ${erro.message}\n          fotos em ${FOTOS || os.tmpdir()}/nitegr-falha-${SO}-*.png`);
  const s = ((Date.now() - inicio) / 1000).toFixed(0);
  if (erro || defeitos.size) { console.error(`  telas ${SO}: FALHOU (${defeitos.size} defeito(s), ${s} s)`); process.exit(1); }
  console.log(`  telas ${SO}: OK (${s} s)`);
  process.exit(0);
})();
