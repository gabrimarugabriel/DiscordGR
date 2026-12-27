// O NiteGR.exe minimizado: a janela vazia pergunta em /api/espera se chegou algo.
const { preparar, sleep, ate } = require('./apoio');
const T = preparar('espera');
const { checks, pedir, conta } = T;

const perguntar = async (token, { desde, ip = '203.0.113.200', aparelho } = {}) => {
  const r = await fetch(`${T.url}/api/espera${desde ? `?desde=${desde}` : ''}`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'cf-connecting-ip': ip, ...(aparelho ? { 'x-nitegr-aparelho': aparelho } : {}) } });
  return { status: r.status, ...(await r.json()) };
};
const cronometrar = async (p) => { const t = Date.now(), r = await p; return { ...r, ms: Date.now() - t }; };

T.rodar(async () => {
  await T.ligar({ NITEGR_ESPERA_S: '4' });
  const dona = await conta('Dona'), ana = await conta('Ana'), beto = await conta('Beto'), caio = await conta('Caio');
  for (const x of [ana, caio]) { await pedir(x.s, 'friends:request', { id: beto.id }); await pedir(beto.s, 'friends:accept', { id: x.id }); }
  const dm = 'dm:' + [ana.id, beto.id].sort((a, b) => a - b).join(':');
  const mandar = (content, channelId = dm) => pedir(ana.s, 'message:send', { channelId, content });
  const situacao = () => T.vezes(ana.s, 'profile:update').filter(p => p.id === beto.id).at(-1)?.status;

  // ---------- quem pode perguntar ----------
  checks.semSessaoNaoEntra = (await perguntar('')).status === 401 && (await perguntar('x'.repeat(64))).status === 401;
  checks.chaveNoEnderecoNaoVale = (await fetch(`${T.url}/api/espera?t=${beto.token}`)).status === 401;

  // ---------- conferência antes de fechar a página ----------
  await mandar('antes de dormir');
  const prova = await cronometrar(perguntar(beto.token));
  checks.conferenciaRespondeNaHora = prova.status === 200 && prova.ms < 1500 && prova.avisar === 0 && prova.ligacao === false && Math.abs(prova.agora - Date.now()) < 5000;
  beto.s.close();
  checks.viraAusente = await ate(() => situacao() === 'idle');

  // ---------- sem novidade, a pergunta espera; com novidade, volta logo ----------
  let desde = prova.agora;
  const vazia = await cronometrar(perguntar(beto.token, { desde }));
  checks.seguraSemNovidade = vazia.ms > 3000 && vazia.avisar === 0 && vazia.novas === 0;
  const espera = cronometrar(perguntar(beto.token, { desde: vazia.agora }));
  await sleep(300);
  await mandar('segredo da Ana');
  const chegou = await espera;
  checks.avisaMensagem = chegou.avisar === 1 && chegou.novas === 1 && chegou.ms < 3500;
  checks.soNumeros = !JSON.stringify(chegou).includes('segredo') && Object.keys(chegou).sort().join() === 'agora,avisar,ligacao,ms,novas,ok,status';
  desde = chegou.agora;
  checks.naoRepeteAviso = (await perguntar(beto.token, { desde })).avisar === 0;
  checks.numeroEstragadoNaoQuebra = (await perguntar(beto.token, { desde: 'abc' })).avisar === 0 && (await perguntar(beto.token, { desde: Date.now() + 9e9 })).avisar === 0;
  checks.continuaAusente = situacao() === 'idle';

  // ---------- silêncio e não perturbe ----------
  const volta = await T.conectar(beto);
  await pedir(volta, 'auth:resume', { token: beto.token });
  checks.voltaDisponivel = await ate(() => situacao() === 'online');
  await pedir(volta, 'mute:set', { alvo: dm, minutos: 60 });
  desde = (await perguntar(beto.token)).agora;
  await mandar('calado');
  const mudo = await perguntar(beto.token, { desde });
  checks.silenciadoNaoAvisa = mudo.avisar === 0 && mudo.novas === 1;
  await pedir(volta, 'mute:set', { alvo: dm, minutos: null });
  await pedir(volta, 'profile:update', { status: 'dnd' });
  await mandar('não perturbe');
  checks.naoPerturbeNaoAvisa = (await perguntar(beto.token, { desde })).avisar === 0;
  await pedir(volta, 'profile:update', { status: 'online' });

  // ---------- ligação ----------
  desde = (await perguntar(beto.token)).agora;
  volta.close();
  const toque = cronometrar(perguntar(beto.token, { desde }));
  await sleep(400);
  const lig = await pedir(ana.s, 'call:start', { id: beto.id });
  const tocou = await toque;
  checks.ligacaoAcordaNaHora = tocou.ligacao === true && tocou.ms < 1500;
  const acordou = await T.conectar(beto);
  await pedir(acordou, 'auth:resume', { token: beto.token });
  checks.ligacaoContinuaTocando = await ate(() => T.vezes(acordou, 'call:incoming').some(l => l.id === lig.ligacao.id));
  await pedir(ana.s, 'call:hangup', { id: lig.ligacao.id });
  checks.ligacaoAcabou = (await perguntar(beto.token)).ligacao === false;

  // ---------- fechar o programa dormindo ----------
  desde = (await perguntar(beto.token)).agora;
  acordou.close();
  const corta = new AbortController();
  const cortada = fetch(`${T.url}/api/espera?desde=${desde}`, { headers: { authorization: `Bearer ${beto.token}` }, signal: corta.signal }).catch(() => {});
  await sleep(700);
  checks.dormindoAusente = await ate(() => situacao() === 'idle');
  corta.abort();
  await cortada;
  checks.fechouFicaOffline = await ate(() => situacao() === 'offline', 12000);

  // ---------- perguntas demais ----------
  const juntas = await Promise.all(Array.from({ length: 7 }, () => perguntar(caio.token, { desde: Date.now() })));
  checks.abertasDemaisVoltamLogo = juntas.every(r => r.status === 200);
  const muitas = await Promise.all(Array.from({ length: 70 }, () => perguntar(caio.token)));
  checks.ritmoLimitado = muitas.some(r => r.status === 429);

  // ---------- banimento e sessão encerrada ----------
  const banida = perguntar(beto.token, { desde: Date.now() });
  await sleep(300);
  const ban = await pedir(dona.s, 'admin:ban', { id: beto.id, reason: 'teste', scope: { account: true }, minutes: 60 });
  checks.banidoNaoPergunta = ban.ok && (await banida).status === 401 && (await perguntar(beto.token)).status !== 200;
  const meio = perguntar(ana.token, { desde: Date.now() });
  await sleep(300);
  await pedir(ana.s, 'auth:logout');
  checks.sairDaContaEncerra = (await meio).status === 401;
});
