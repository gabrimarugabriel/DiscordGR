// Combinados e Ligue Quatro na tela de verdade, no Edge sem janela: PC, iPhone e janela estreita.
// Uso: node tests/telas-cartoes.js   (NITEGR_FOTOS=<pasta> guarda fotos; pula se não houver Edge)
const fs = require('fs');
const path = require('path');
const { bancada, espera } = require('./cartoes-base');
const { abrirNavegador, acharEdge } = require('./navegador');
if (!acharEdge()) { console.log('  telas dos cartões: PULADO (o Microsoft Edge não está instalado)'); process.exit(0); }
const { checks, ligar, conta, rodar } = bancada('telas-cartoes');
const FOTOS = process.env.NITEGR_FOTOS || '';
if (FOTOS) fs.mkdirSync(FOTOS, { recursive: true });

rodar('telas dos cartões', async () => {
  const s = await ligar('a');
  const dona = await conta(s, 'Dona'), ana = await conta(s, 'Ana'), rui = await conta(s, 'Rui');
  const srv = (await dona.pedir('server:create', { name: 'Turma da rua' })).serverId;
  await dona.pedir('channel:create', { serverId: srv, name: 'Mesa de som', type: 'voice' });
  const codigo = await dona.pedir('invite:create', { serverId: srv });
  for (const q of [ana, rui]) await q.pedir('server:join', { code: codigo.code || codigo.invite?.code });
  await dona.pedir('friends:request', { id: ana.id }); await ana.pedir('friends:accept', { id: dona.id });
  await espera(300);
  const canais = dona.c.vistos.filter(([e, d]) => e === 'server:update' && d.id === srv).at(-1)[1].channels;
  const texto = canais.find(c => c.type === 'text').id, mesa = canais.find(c => c.name === 'Mesa de som').id;

  const nav = await abrirNavegador(), problemas = [];
  let n = 0;
  const conferir = async (p, tela) => {
    if (FOTOS) { await espera(400); await p.foto(path.join(FOTOS, `${String(++n).padStart(2, '0')}-${p.nome}-${tela}.png`)); }
    for (const d of await p.defeitos()) problemas.push(`${p.nome} ${tela}: ${d}`);
  };
  const abrir = async (opcoes, quem) => {
    const p = await nav.novaPagina({ ...opcoes, armazenar: { [`dgr_welcomed_${quem.id}`]: '1', dgr_token: quem.token } });
    paginas.push(p);
    await p.abrir(s.url);
    await p.esperar('entrar', () => S.ready);
    return p;
  };
  const paginas = [];
  const irPara = (p, canal) => p.rodar((c) => openChannel(c).then(() => new Promise(r => setTimeout(r, 500))), canal); // espera a tela deslizar
  try {
    const pc = await abrir({ nome: 'pc' }, dona), fone = await abrir({ nome: 'iphone', iphone: true }, ana), estreita = await abrir({ nome: 'estreita', largura: 393, altura: 800 }, rui);

    await irPara(pc, texto);
    await conferir(pc, 'compositor');
    await pc.tocar('#btn-mais');
    await pc.tocar('.menu-item', 'Combinar dia e hora');
    await pc.digitar('#comb-titulo', 'Noite de Minecraft com a turma toda <b>');
    await pc.escolher('#comb-sala', mesa);
    await conferir(pc, 'marcar');
    await pc.tocar('.modal-foot .btn', 'Marcar');
    await pc.ver('.comb strong', 'Minecraft');
    await pc.ver('.comb .minha', 'Vou');

    await irPara(fone, texto);
    await fone.tocar('.comb-respostas button', 'Vou');
    await fone.ver('.comb-respostas .minha', '2');
    await fone.tocar('.comb-gente');
    await fone.ver('.comb-pessoa', 'Dona');
    await conferir(fone, 'quem');
    await fone.tocar('.modal-foot .btn', 'Fechar');
    await fone.some('.modal');
    await fone.tocar('.tool.mais');
    await fone.ver('.menu-item', 'Combinar dia e hora');
    await conferir(fone, 'mais');
    await fone.tocar('.menu-item', 'Combinar dia e hora');
    await fone.digitar('#comb-titulo', 'Pizza');
    await conferir(fone, 'marcar');
    await fone.digitar('#comb-onde', 'Casa da Ana, no portão azul do fim da rua');
    await fone.tocar('.modal-foot .btn', 'Marcar');
    await fone.ver('.msg.own .comb strong', 'Pizza');
    await conferir(fone, 'cartao');
    await fone.tocar('#btn-mobile-menu');
    await fone.rodar(() => { goHome(); });
    await fone.ver('.proximos button', 'Pizza');
    await conferir(fone, 'conversas');
    await fone.tocar('.proximos button', 'Minecraft');
    await fone.ver('.msg.flash .comb', 'Minecraft');

    await irPara(estreita, texto);
    await estreita.tocar('#btn-mais');
    await estreita.ver('.menu-item', 'Enquete');
    await conferir(estreita, 'mais');
    await estreita.tecla('Escape');

    // teclado: o foco continua no botão depois que o cartão é redesenhado
    await pc.rodar(() => document.querySelector('.comb [data-foco="talvez"]').focus());
    await pc.tecla('Enter');
    await pc.ver('.comb .minha', 'Talvez');
    checks.focoFicaNoBotao = await pc.rodar(() => document.activeElement.dataset.foco === 'talvez');
    // sala aberta a 10 minutos do começo, e o menu de quem marcou
    const perto = await dona.pedir('message:send', { channelId: texto, combinado: { titulo: 'Já vai começar', inicio: Date.now() + 9.5 * 60000, sala: mesa } });
    checks.botaoDaSala = perto.ok && !!(await pc.ver('.comb [data-mact="comb-sala"]', 'Entrar na sala'));
    await conferir(pc, 'conversa');
    await pc.segurar('.comb strong', 'Minecraft');
    await pc.tocar('.menu-item', 'Cancelar combinado');
    await pc.tocar('.modal-foot .btn.danger', 'Cancelar');
    await pc.ver('.comb.cancelado', 'Cancelado');
    checks.canceladoNosOutros = !!(await fone.ver('.comb.cancelado', 'Cancelado'));
    await pc.tocar('#rail-home');
    await pc.ver('#view-home .proximos button', 'Pizza');
    checks.canceladoSaiDosProximos = await pc.rodar(() => !document.querySelector('.proximos').innerText.includes('Minecraft'));
    await conferir(pc, 'amigos');

    // Ligue Quatro: desafio no PC, resposta no iPhone, quem está fora só assiste
    await irPara(pc, texto);
    await pc.tocar('#btn-mais');
    await pc.tocar('.menu-item', 'Jogar Ligue Quatro');
    await pc.tocar('.modal-foot .btn', 'Desafiar');
    await pc.ver('.jogo', 'Esperando alguém topar');
    await fone.ver('.jogo', 'Quem topa jogar?');
    await fone.tocar('.jogo .btn', 'Topar');
    await fone.ver('.jogo-pe', 'Sua vez');
    checks.colunaCabeNoDedo = await fone.rodar(() => document.querySelector('.q-coluna').getBoundingClientRect().width >= 34);
    await conferir(fone, 'jogo');
    await fone.tocar('[data-foco="c0"]');
    await pc.ver('.jogo-pe', 'Sua vez');
    // só com o teclado: a seta anda e o Enter solta; o foco sobrevive ao redesenho
    await pc.rodar(() => document.querySelector('[data-foco="c3"]').focus());
    await pc.tecla('ArrowRight');
    await pc.tecla('Enter');
    await pc.ver('.jogo-pe', 'Vez de Ana');
    checks.jogaComTeclado = await pc.rodar(() => document.activeElement.dataset.foco === 'c4' && document.activeElement.querySelectorAll('.ficha').length === 1);
    await conferir(pc, 'jogo');
    checks.assistirNaoJoga = await estreita.rodar(() => !!document.querySelector('.q-tabuleiro') && !document.querySelector('.jogo button'));
    await conferir(estreita, 'jogo');
    // quem está em outro lugar recebe o aviso da vez
    await pc.tocar('#rail-home');
    await fone.tocar('[data-foco="c0"]');
    await pc.ver('.toast', 'É a sua vez');
    await irPara(pc, texto);
    for (let i = 0; i < 2; i++) {
      await pc.tocar('[data-foco="c4"]');
      await fone.ver('.jogo-pe', 'Sua vez');
      await fone.tocar('[data-foco="c0"]');
      await pc.ver('.jogo-pe', i ? 'Ana venceu' : 'Sua vez');
    }
    await fone.ver('.jogo-pe', 'Você venceu!');
    await conferir(fone, 'vitoria');
    await conferir(pc, 'derrota');
    await pc.tocar('.jogo .btn', 'Revanche');
    await fone.ver('.jogo-pe', 'Dona desafiou você', { ultimo: true });
    checks.revancheUmaVez = await fone.rodar(() => ![...document.querySelectorAll('.jogo .btn')].some(b => b.innerText.includes('Revanche')));
    await conferir(fone, 'revanche');

    for (const p of [pc, fone, estreita]) problemas.push(...p.problemas.map(x => `${p.nome}: ${x}`));
    checks.semDefeitos = !problemas.length;
    if (problemas.length) console.error('  ' + [...new Set(problemas)].join('\n  '));
  } catch (e) {
    if (FOTOS) for (const p of paginas) await p.foto(path.join(FOTOS, `falha-${p.nome}.png`));
    throw e;
  } finally { await nav.fechar(); }
});
