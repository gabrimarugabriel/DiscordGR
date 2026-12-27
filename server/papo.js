// A IA própria do NiteGR: conversa, faz contas, sabe datas, sorteia e pesquisa na Wikipédia.
// Não usa chave nem modelo: roda no servidor grátis e sempre devolve uma resposta. Só fala português.
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const FUSO = 'America/Sao_Paulo';

// ---------- contas ----------
const EXTENSO = [[/\bmultiplicado por\b|\bvezes\b/g, '*'], [/\bdividido (por|para)\b/g, '/'], [/\bmais\b/g, '+'], [/\bmenos\b/g, '-'], [/\belevado a\b/g, '^'], [/\bao quadrado\b/g, '^2'], [/\bao cubo\b/g, '^3'],
  [/\b(?:a )?raiz (?:quadrada )?de (\d+(?:[.,]\d+)?)/g, '($1)^0.5'], [/(\d+(?:[.,]\d+)?) ?(?:%|por cento) (?:de|do|da) /g, '($1/100)*'], [/^(.*\d\)?)\s*([+-])\s*(\d+(?:[.,]\d+)?) ?(?:%|por cento)\s*$/, '($1)*(1$2$3/100)'], [/(\d+(?:[.,]\d+)?) ?(?:%|por cento)/g, '($1/100)'], [/(\d)\s*x\s*(?=\d)/g, '$1*'], [/[÷:]/g, '/'], [/×/g, '*']];
function calcular(texto) {
  let t = fold(texto).replace(/^(quanto|qual) (e|da|eh|vale|fica|seria|o resultado de)\b|^(calcul\w*|some|resolv\w*|me diz|me diga|quanto)\b/g, '').replace(/[?=!]+\s*$/, '');
  for (const [a, b] of EXTENSO) t = t.replace(a, b);
  t = t.replace(/(\d)\.(?=\d{3}(\D|$))/g, '$1').replace(/,/g, '.').replace(/\s+/g, '');
  if (/^\d+([-/.])\d+\1\d+$/.test(t)) return null; // é uma data
  if (t.length > 120 || !/^[\d.+\-*/^()]+$/.test(t) || !/\d[+\-*/^)]+.*\d/.test(t)) return null;
  const f = t.match(/\d+\.?\d*|\.\d+|[+\-*/^()]/g) || [];
  let i = 0;
  const base = (n) => {
    if (n > 40) throw 0;
    if (f[i] === '-') { i++; return -base(n + 1); }
    if (f[i] === '+') { i++; return base(n + 1); }
    if (f[i] === '(') { i++; const v = soma(n + 1); if (f[i++] !== ')') throw 0; return v; }
    const v = Number(f[i++]);
    if (Number.isNaN(v)) throw 0;
    return v;
  };
  const pot = (n) => { const v = base(n); if (f[i] !== '^') return v; i++; return v ** pot(n + 1); };
  const mult = (n) => { let v = pot(n); while (f[i] === '*' || f[i] === '/') v = f[i++] === '*' ? v * pot(n) : v / pot(n); return v; };
  const soma = (n) => { let v = mult(n); while (f[i] === '+' || f[i] === '-') v = f[i++] === '+' ? v + mult(n) : v - mult(n); return v; };
  try {
    const v = soma(0);
    if (i !== f.length) return null;
    return Number.isFinite(v) ? v : 'infinito';
  } catch { return null; }
}
const numero = (v) => (Math.abs(v) >= 1e15 ? v.toExponential(4).replace('.', ',') : v.toLocaleString('pt-BR', { maximumFractionDigits: 6 }));

const MEDIDAS = { km: ['m', 1000], quilometro: ['m', 1000], m: ['m', 1], metro: ['m', 1], cm: ['m', .01], centimetro: ['m', .01], mm: ['m', .001], milimetro: ['m', .001], milha: ['m', 1609.344], pe: ['m', .3048], polegada: ['m', .0254],
  kg: ['g', 1000], quilo: ['g', 1000], g: ['g', 1], grama: ['g', 1], tonelada: ['g', 1e6], libra: ['g', 453.59237], l: ['l', 1], litro: ['l', 1], ml: ['l', .001], mililitro: ['l', .001],
  hora: ['s', 3600], minuto: ['s', 60], segundo: ['s', 1], dia: ['s', 86400], semana: ['s', 604800], gb: ['b', 1024], mb: ['b', 1], tb: ['b', 1048576] };
function converter(t) {
  const c = t.match(/(-?\d+(?:[.,]\d+)?) ?(?:graus )?(celsius|fahrenheit|°c|°f) (?:em|para|pra) (?:graus )?(celsius|fahrenheit|°c|°f)/);
  if (c) {
    const v = Number(c[1].replace(',', '.')), deC = /c/.test(c[2][0] === '°' ? c[2][1] : c[2][0]), praC = /c/.test(c[3][0] === '°' ? c[3][1] : c[3][0]);
    return `${numero(v)} ${deC ? '°C' : '°F'} são **${numero(deC === praC ? v : deC ? v * 9 / 5 + 32 : (v - 32) * 5 / 9)} ${praC ? '°C' : '°F'}**.`;
  }
  const achar = (u) => MEDIDAS[u] || MEDIDAS[u.replace(/s$/, '')];
  let m = t.match(/(\d+(?:[.,]\d+)?) ?([a-z]+) (?:em|para|pra|equivale a|sao quantos|sao quantas|tem quantos|tem quantas) ([a-z]+)/), n = m && [m[1], m[2], m[3]];
  if (!n && (m = t.match(/quant[oa]s ([a-z]+) (?:tem|sao|da|ha) (?:em )?(\d+(?:[.,]\d+)?|uma?) ?([a-z]+)/))) n = [m[2].startsWith('um') ? '1' : m[2], m[3], m[1]];
  const a = n && achar(n[1]), b = n && achar(n[2]);
  return a && b && a[0] === b[0] ? `${n[0]} ${n[1]} = **${numero(Number(n[0].replace(',', '.')) * a[1] / b[1])} ${n[2]}**` : null;
}

// ---------- datas ----------
const FESTAS = { natal: [12, 25], 'ano novo': [1, 1], reveillon: [12, 31], 'dia das criancas': [10, 12], halloween: [10, 31], 'dia dos namorados': [6, 12], 'sao joao': [6, 24], tiradentes: [4, 21], independencia: [9, 7] };
const hojeEm = (agora) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(agora).map(x => [x.type, Number(x.value)])); return Date.UTC(p.year, p.month - 1, p.day); };
const porExtenso = (d, o) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, ...o }).format(d);
// lugar -> [fuso, como se diz]
const LUGARES = { japao: ['Asia/Tokyo', 'no Japão'], portugal: ['Europe/Lisbon', 'em Portugal'], londres: ['Europe/London', 'em Londres'], inglaterra: ['Europe/London', 'na Inglaterra'], 'nova york': ['America/New_York', 'em Nova York'],
  manaus: ['America/Manaus', 'em Manaus'], acre: ['America/Rio_Branco', 'no Acre'], brasil: [], brasilia: [], 'sao paulo': [] };
// "que dia é hoje" só tem estas palavras; com qualquer outra ("que ano o Brasil foi descoberto") a pergunta não é sobre hoje
const DE_HOJE = new Set('em que qual e eh a o de do dia data mes ano da semana foi vai ser sera estamos estou hoje hj amanha ontem agora mesmo oi me diz diga fala por favor voce vc sabe'.split(' '));
function datas(t, agora) {
  if (/\bque horas?\b|\bhora certa\b|\bhoras sao\b/.test(t)) {
    const onde = t.match(/\bhoras?(?: sao| e| eh)?(?: agora)? (?:no|na|em|nos|nas) (.+?)(?: agora)?[?!.\s]*$/)?.[1];
    if (onde && !Object.hasOwn(LUGARES, onde)) return null;
    const [fuso, dito] = LUGARES[onde] || [], hora = { hour: '2-digit', minute: '2-digit' };
    return fuso ? `São **${porExtenso(agora, { ...hora, timeZone: fuso })}** ${dito}.` : `São **${porExtenso(agora, hora)}**, no horário de Brasília.`;
  }
  for (const [nome, [mes, dia]] of Object.entries(FESTAS)) if (t.includes(nome) && /falta|quando|quantos dias|dia e|\bcai\b/.test(t)) {
    const h = hojeEm(agora), ano = new Date(h).getUTCFullYear(); let alvo = Date.UTC(ano, mes - 1, dia); if (alvo < h) alvo = Date.UTC(ano + 1, mes - 1, dia);
    const n = Math.round((alvo - h) / 86400000), semana = /\bdia da semana\b/.test(t) ? `, ${porExtenso(alvo, { timeZone: 'UTC', weekday: 'long' })}` : '';
    return n ? `${n === 1 ? 'Falta **1 dia**' : `Faltam **${n} dias**`}. Cai em ${dia}/${String(mes).padStart(2, '0')}${semana}.` : `É hoje${semana}!`;
  }
  const quando = /\bamanha\b/.test(t) ? 1 : /\bontem\b/.test(t) ? -1 : 0;
  if (/\bque dia\b|\bqual (e )?a? ?data\b|\bdia (da semana|e hoje)\b|\bem que (mes|ano)\b|\bque (mes|ano)\b/.test(t) && t.match(/[a-z0-9]+/g).every(w => DE_HOJE.has(w))) return `${quando === 1 ? 'Amanhã é' : quando ? 'Ontem foi' : 'Hoje é'} **${porExtenso(new Date(+agora + quando * 86400000), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}**.`;
  return null;
}

// ---------- coisas que ela sabe de cabeça ----------
const CAPITAIS = Object.fromEntries('brasil:Brasília|franca:Paris|portugal:Lisboa|espanha:Madri|italia:Roma|alemanha:Berlim|inglaterra:Londres|reino unido:Londres|argentina:Buenos Aires|uruguai:Montevidéu|paraguai:Assunção|chile:Santiago|peru:Lima|colombia:Bogotá|venezuela:Caracas|equador:Quito|bolivia:Sucre (o governo fica em La Paz)|mexico:Cidade do México|estados unidos:Washington, D.C.|eua:Washington, D.C.|canada:Ottawa|cuba:Havana|japao:Tóquio|china:Pequim|coreia do sul:Seul|coreia do norte:Pyongyang|india:Nova Délhi|russia:Moscou|ucrania:Kiev|polonia:Varsóvia|grecia:Atenas|turquia:Ancara|egito:Cairo|marrocos:Rabat|angola:Luanda|mocambique:Maputo|africa do sul:Pretória, Cidade do Cabo e Bloemfontein|nigeria:Abuja|quenia:Nairóbi|australia:Camberra|nova zelandia:Wellington|holanda:Amsterdã|belgica:Bruxelas|suica:Berna|austria:Viena|suecia:Estocolmo|noruega:Oslo|dinamarca:Copenhague|finlandia:Helsinque|irlanda:Dublin|ira:Teerã|iraque:Bagdá|arabia saudita:Riade|indonesia:Jacarta|tailandia:Bangcoc|vietna:Hanói|filipinas:Manila|minas gerais:Belo Horizonte|sao paulo:São Paulo|rio de janeiro:Rio de Janeiro|bahia:Salvador|parana:Curitiba|santa catarina:Florianópolis|rio grande do sul:Porto Alegre|goias:Goiânia|ceara:Fortaleza|pernambuco:Recife|para:Belém|amazonas:Manaus|espirito santo:Vitória|mato grosso do sul:Campo Grande|mato grosso:Cuiabá|maranhao:São Luís|paraiba:João Pessoa|rio grande do norte:Natal|alagoas:Maceió|sergipe:Aracaju|piaui:Teresina|tocantins:Palmas|rondonia:Porto Velho|roraima:Boa Vista|acre:Rio Branco|amapa:Macapá'.split('|').map(x => x.split(':')));
const PIADAS = ['O que o pato disse para a pata? Vem quá!', 'Por que o livro de matemática ficou triste? Porque tinha muitos problemas.', 'O que é um pontinho amarelo no céu? Um yellowcóptero.', 'Qual é o cúmulo da velocidade? Dar a volta na mesa e encostar nas próprias costas.', 'O que a impressora disse para a outra? Essa folha é sua ou é impressão minha?', 'Por que a planta não fala? Porque ela ainda é muda.', 'Qual é o doce preferido do átomo? Pé de moléculas.', 'O que o tomate foi fazer no banco? Tirar extrato.'];
const CHARADAS = [['O que é, o que é: quanto mais se tira, maior fica?', 'Um buraco.'], ['O que é, o que é: tem dentes, mas não morde?', 'O pente.'], ['O que é, o que é: cai em pé e corre deitado?', 'A chuva.'], ['O que é, o que é: está sempre na sua frente, mas você não vê?', 'O futuro.'], ['O que é, o que é: quanto mais seca, mais molhada fica?', 'A toalha.']];
const FATOS = ['O mel quase não estraga: já acharam potes com milhares de anos no Egito.', 'O polvo tem três corações.', 'Banana é botanicamente uma baga, e morango não é.', 'Um dia em Vênus dura mais que um ano em Vênus.', 'O cocô do vombate é em forma de cubo.', 'A capivara é o maior roedor do mundo.', 'A luz do Sol leva uns 8 minutos para chegar aqui.'];
const FAZER = ['chamar alguém para uma partida de **Ligue Quatro**: é só tocar no **+** da conversa', 'entrar em uma sala de voz e tocar um som para zoar a galera', 'marcar um **combinado** com dia e hora para o fim de semana', 'responder à **pergunta do dia** na tela **Amigos**', 'me pedir uma charada. Duvido você acertar!'];

// [o que a pessoa disse, respostas]. Vale a primeira que bater.
const TRISTE = ['Poxa, sinto muito. Quer me contar o que aconteceu? Às vezes escrever já alivia um pouco.', 'Que dia difícil, hein. Estou aqui para ouvir. E se tiver alguém de confiança por perto, vale conversar também.'];
const CONVERSA = [
  [/\b(me matar|suicid\w*|quero morrer|(nao (quero|aguento) mais|nao quero|cansei de) viver|nao vejo sentido em viver|(acabar com|tirar|dar fim (a|na)) (a )?minha (propria )?vida|(quero|queria) estar mort[oa]|me (machucar|cortar|mutilar)|me jogar d[aeo] (ponte|predio|janela)|(quero|queria|vou) (sumir|desaparecer)(?= *([.!]*$|de vez|para sempre|pra sempre|do mundo)))\b/, ['Sinto muito que você esteja passando por isso, e fico feliz que tenha falado. Ligue agora para o **CVV, no 188**: é de graça, a qualquer hora, e tem gente de verdade para ouvir. Se o perigo é agora, ligue **192**. Tem alguém de confiança perto de você?']],
  [/\b(seu nome|quem (e|eh) (voce|vc|tu)|o que (e|eh) (voce|vc)|voce (e|eh) (um|uma) (robo|bot|ia|humano|pessoa)|(e|eh) um robo)\b/, ['Eu sou o **Assistente**, a IA do NiteGR. Não sou uma pessoa, mas estou aqui a qualquer hora.']],
  [/\b(quem (te )?(criou|fez|inventou)( voce| vc)?|seu (criador|dono))\b/, ['Fui feito junto com o NiteGR, especialmente para ele.']],
  [/\b(o que (voce|vc) (faz|sabe|consegue)|(voce|vc) (faz|sabe fazer) o que|como (voce|vc) funciona|me ajuda com o que)\b/, ['Eu posso:\n- tirar dúvidas do NiteGR\n- fazer contas e converter medidas\n- dizer a data, a hora e quanto falta para o Natal\n- pesquisar assuntos: tente **o que é buraco negro**\n- sortear, contar piada e fazer charada\n- bater papo']],
  [/\b(quantos anos (voce|vc)|sua idade)\b/, ['Sou bem novo: nasci na versão 1.1 do NiteGR.']],
  [/\b((voce|vc) (dorme|come|sente|sonha|tem sentimentos)|(voce|vc) (e|eh) de verdade)\b/, ['Não. Sou um programa: não durmo, não como e não sinto como você. A parte boa é que nunca me canso de conversar.']],
  [/\b(piada|me faz rir|algo engracado)\b/, PIADAS],
  [/\b(curiosidade|fato (curioso|interessante)|me conta (algo|uma coisa))\b/, FATOS],
  [/\b(tedio|entediad\w+|nada (pra|para) fazer|sem nada (pra|para) fazer|o que (eu )?(faco|posso fazer) (agora|hoje))\b/, FAZER.map(x => `Que tal ${x}`)],
  [/\b(triste|deprimid\w+|mal hoje|chorando|chorei|sozinh[oa]|sofrendo|magoad\w+|desanimad\w+|ansios\w+|estressad\w+)\b/, TRISTE],
  // perdas, mas não perguntas como "quando morreu Pelé"
  [/^(?!(quando|como|quem|onde|qual|em que|que|por ?que|pq)\b)(?!.*\?).*\b(perdi (o |a )?(meu|minha) (pai|mae|vo|avo|irma|irmao|amigo|amiga|cachorro|gato|cachorra|gata)|morreu|faleceu|(de|em) luto)\b/, TRISTE],
  // antes da alegria: "não estou feliz" e "não consegui" não são notícia boa
  [/\b(nao|nunca|nem) (?!(eu |me )?(sei|entend\w*|lembro|conheco|tudo)\b)(\w+ ){0,2}(feliz|animad\w+|bem)\b/, TRISTE],
  [/\b((nao|nunca|nem) (consegui|passei|ganhei|deu certo)|deu errado|consegui nao)\b/, ['Poxa, que chato. Me conta o que aconteceu, passo a passo, que eu tento ajudar.']],
  [/\b(feliz|animad\w+|consegui|passei (na|no|de)|ganhei|deu certo|melhor dia)\b/, ['Que notícia boa! Conta mais, como foi?', 'Aí sim! Comemorou com a galera?']],
  [/\b(cansad\w+|com sono|exaust\w+)\b/, ['Então descansa um pouco. A conversa espera, e eu não saio daqui.']],
  [/\b(com fome|o que (eu )?(como|comer)|to com fome)\b/, ['Ovo mexido com pão sai em cinco minutos. Tem ovo aí?', 'Um misto quente nunca decepciona.']],
  [/\b(te amo|gosto de (voce|vc)|(voce|vc) (e|eh) (legal|demais|incrivel|top|fofo|o melhor|muito bom))\b/, ['Ah, valeu! Você também é gente boa.', 'Assim eu fico sem jeito. Obrigado!']],
  [/\b(idiota|burr[oa]|lixo|inutil|horrivel|(voce|vc) (e|eh) (ruim|chat[oa])|cala a boca|odeio (voce|vc))\b/, ['Desculpe se não ajudei. Me diz com outras palavras o que você queria, que eu tento de novo.']],
  [/\b(obrigad\w+|valeu|vlw|brigad\w+|agradec\w+)\b/, ['De nada! Precisando, é só chamar.', 'Imagina! Tamo junto.']],
  [/\b(tchau|ate (mais|logo|amanha)|boa noite,? (vou|fui)|falou|flw|vou (dormir|sair|nessa))\b/, ['Até mais!', 'Falou! Volte quando quiser.']],
  [/\b(tudo bem|td bem|tudo bom|como (voce|vc|ce) (esta|ta|vai)|como vai|beleza|blz|de boa|suave|tranquilo)\b/, ['Tudo certo por aqui! E com você?', 'Tudo tranquilo. E você, como está?']],
  [/^(oi+e*|ola+|opa|eai|e ai|eae|iae|salve|hey|hello|hi|alo|fala( ai)?|coe|yo)\b|\bbom dia\b|\bboa (tarde|noite)\b/, ['Oi! Como você está?', 'E aí! No que posso ajudar?', 'Oi! Quer bater papo ou tirar uma dúvida?']],
  [/^(k{2,}|(ha){2,}|(he){2,}|(rs)+|lol|kkk\w*)$|[😂🤣]/u, ['Haha! Quer outra? É só pedir **piada**.', 'Hahaha, gostei.']],
  [/^(sim|s|claro|aham|uhum|isso|quero|bora|pode ser|ok|okay|ta|ta bom|certo|entendi|beleza)[.!]*$/, ['Boa! Me conta mais.', 'Combinado. O que mais?']],
  [/^(nao|n|nem|nada|nao sei|sei la|talvez|deixa)[.!]*$/, ['Tudo bem. Se mudar de ideia, estou aqui.', 'Sem problema. Quer falar de outra coisa?']],
  [/\b(jogo|jogar|game|gamer|minecraft|roblox|free fire|valorant|fortnite|gta)\b(?!.*\?)/, ['Gosto do assunto! Qual jogo você mais tem jogado?', 'Chama a galera em uma sala de voz que fica melhor ainda. O que vocês vão jogar?']],
  [/\b(futebol|flamengo|corinthians|palmeiras|cruzeiro|atletico|sao paulo fc|vasco|gremio|santos)\b(?!.*\?)/, ['Não vejo os jogos ao vivo, então não sei os resultados. Você torce para quem?']],
  [/\b(musica|cantor\w*|banda|rap|funk|sertanejo|rock|trap)\b(?!.*\?)/, ['Música boa salva o dia. O que você anda ouvindo?']]
];

// pedido de socorro: esta resposta vem antes de qualquer outra
const urgente = (texto) => (CONVERSA[0][0].test(fold(texto)) ? CONVERSA[0][1][0] : null);

// o que procurar quando a pessoa pergunta por um assunto
const ASSUNTO = /^(?:(?:me )?(?:explica|explique|fala|fale|conta|conte|diz|diga|pesquis\w+|procur\w+|busc\w+)(?: pra mim| para mim)?(?: sobre| o que (?:e|sao|foi)| quem (?:e|foi))?|voce sabe o que (?:e|sao)|sabe o que (?:e|sao)|(?:o )?que (?:e|eh|sao|foi|significa)|qual (?:e )?o significado de|qual (?:e )?(?=[oa] )|quem (?:e|eh|foi|sao|era)|onde fica|sobre)\s+(?:(?:o|a|os|as|um|uma)\s+)?(.{2,80}?)[?!.\s]*$/;
const VAZIAS = new Set('o a os as um uma de do da dos das em no na e que com por para pra'.split(' '));
const palavras = (s) => (fold(s).match(/[a-z0-9]+/g) || []).filter(w => !VAZIAS.has(w));

// Só o assunto sai do servidor, sem quem perguntou. Devolve null se não achar uma página com esse nome.
async function pesquisar(assunto) {
  const q = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: assunto, gsrlimit: '4', prop: 'extracts|pageprops', exintro: '1', explaintext: '1', exsentences: '3', exlimit: '4', ppprop: 'disambiguation' });
  const r = await fetch(`https://pt.wikipedia.org/w/api.php?${q}`, { headers: { 'user-agent': 'NiteGR/1.2' }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) return null;
  const alvo = palavras(assunto);
  const paginas = Object.values((await r.json()).query?.pages || {}).filter(p => p.extract && !p.pageprops).map(p => {
    const nome = palavras(p.title.replace(/\(.*\)/, ''));
    return { p, bate: alvo.every(w => nome.some(n => n === w || n === `${w}s` || `${n}s` === w)) ? nome.length - alvo.length : 99 };
  }).filter(x => x.bate < 3).sort((a, b) => a.bate - b.bate || a.p.index - b.p.index);
  const p = paginas[0]?.p;
  if (!p) return null;
  const texto = p.extract.replace(/\s+/g, ' ').slice(0, 700).replace(/\s\S*$/, (x) => (p.extract.length > 700 ? '…' : x));
  return `${texto}\n\nFonte: [${p.title.replace(/[[\]]/g, '')}, na Wikipédia](https://pt.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_')).replace(/[()]/g, c => (c === '(' ? '%28' : '%29'))})`;
}

// historico: [{ role, content }], a última é da pessoa. s: { agora(), sorte(), buscar(assunto) }
module.exports = function criarPapo({ agora = () => new Date(), sorte = Math.random, buscar = pesquisar } = {}) {
  const um = (lista, antes = '') => { const novas = lista.filter(x => !antes.includes(x)); return (novas.length ? novas : lista)[Math.floor(sorte() * (novas.length || lista.length))]; };
  // sempre: nunca devolve null. exato: só o que tem resposta certa (contas, datas, sorteios); o resto fica para o modelo
  return async function papo(historico, { sempre = true, exato = false } = {}) {
    const dito = String(historico.at(-1).content).replace(/@?assistente\b[,:]?/gi, ' ').replace(/\s+/g, ' ').trim(), t = fold(dito);
    const antes = historico.slice(0, -1).filter(m => m.role === 'assistant').map(m => m.content), ultima = antes.at(-1) || '';
    if (!t) return sempre && !exato ? 'Oi! Pode falar.' : null;

    const socorro = urgente(t);
    if (socorro) return socorro;
    const conta = calcular(dito);
    if (conta !== null) return conta === 'infinito' ? 'Essa conta não tem resultado: não dá para dividir por zero.' : `**${numero(conta)}**`;
    const medida = converter(t) || datas(t, agora());
    if (medida) return medida;
    const capital = t.match(/\bcapital (?:do|da|de|dos|das) (?:estado (?:do|da|de) )?([a-z ]+)/);
    if (capital && CAPITAIS[capital[1].trim()]) return `**${CAPITAIS[capital[1].trim()]}**.`;

    const charada = CHARADAS.find(c => ultima.includes(c[0]));
    if (charada && !/charada|adivinha/.test(t)) {
      const certa = palavras(charada[1]).some(w => t.includes(w));
      return certa ? 'Acertou! Quer outra **charada**?' : `${/^(nao|n|nem|sei la|desisto|me (diz|fala|conta))\b/.test(t) ? 'Sem problema.' : 'Quase!'} A resposta é: ${charada[1].toLowerCase()} Quer outra **charada**?`;
    }
    if (/\b(charada|adivinha\w*|enigma|o que e o que e)\b/.test(t)) return um(CHARADAS.map(c => c[0]), antes.join('\n'));
    if (/\b(cara ou coroa|joga\w* (a |uma )?moeda)\b/.test(t)) return `Deu **${sorte() < .5 ? 'cara' : 'coroa'}**.`;
    const dado = t.match(/\b(?:rola|role|joga|jogue|lanca)\w* (?:o |um |uns )?dados?(?: de (\d{1,4}))?|\bd(4|6|8|10|12|20|100)\b/);
    if (dado) return `Saiu **${1 + Math.floor(sorte() * Math.max(2, Number(dado[1] || dado[2] || 6)))}**.`;
    const faixa = t.match(/\b(?:sorte\w*|escolh\w*|numero|fala)\b.*?(?:entre|de) (\d{1,9}) (?:e|a|ate) (\d{1,9})/);
    if (faixa) { const [a, b] = [Number(faixa[1]), Number(faixa[2])].sort((x, y) => x - y); return `**${a + Math.floor(sorte() * (b - a + 1))}**`; }
    const opcoes = dito.match(/^(?:escolh\w*|decid\w*|prefere|qual (?:é )?melhor|o que (?:é )?melhor|sorteia)[\s:,]+(?:entre )?(.+? (?:ou|e) .+?)[?!.]*$/i);
    if (opcoes) { const o = opcoes[1].split(/,| ou | e /i).map(x => x.trim()).filter(Boolean); if (o.length > 1) return `Eu fico com **${um(o)}**.`; }

    const nome = dito.match(/\b(?:meu nome é|me chamo|pode me chamar de)\s+([\p{L}]{2,20})/iu);
    if (nome) return `Prazer, ${nome[1][0].toUpperCase()}${nome[1].slice(1)}! No que posso ajudar?`;
    if (/\b(qual (e )?(o )?meu nome|como (eu )?me chamo|lembra (do )?meu nome)\b/.test(t)) {
      const m = historico.filter(h => h.role === 'user').map(h => h.content.match(/\b(?:meu nome é|me chamo|pode me chamar de)\s+([\p{L}]{2,20})/iu)).filter(Boolean).at(-1);
      return m ? `Você me disse que se chama ${m[1][0].toUpperCase()}${m[1].slice(1)}.` : 'Você ainda não me contou. Como você se chama?';
    }

    if (exato) return null;
    for (const [regra, respostas] of CONVERSA) if (regra.test(t)) return um(respostas, ultima);

    // só um pedido claro ou um assunto solto ("minecraft") sai para a Wikipédia: desabafo e conversa ficam aqui
    const busca = t.match(ASSUNTO)?.[1] || (/^[\p{L}\d-]{4,}( [\p{L}\d-]{3,})?[?!.]*$/u.test(dito) && !/\b(meu|minha|eu|voce|vc|ele|ela|nos|estou|to|tou|fui|vou|nao|sim)\b/.test(t) ? t.replace(/[?!.]+$/, '') : '');
    if (busca) { const achou = await Promise.resolve(buscar(busca)).catch(() => null); if (achou) return achou; }
    if (!sempre) return null;
    if (/\?\s*$|^(como|onde|qual|quais|quando|quanto|quem|por ?que|pq|cade)\b/.test(t)) return um(['Essa eu não sei responder. Tente com menos palavras, só com o assunto, como **o que é fotossíntese**.', 'Não achei uma resposta certa para isso, e prefiro não inventar. Se for sobre o NiteGR, use **Falar com a equipe**, no servidor de suporte.'], ultima);
    const chave = palavras(dito).filter(w => w.length > 4).sort((a, b) => b.length - a.length)[0];
    const original = chave && dito.split(/[^\p{L}\p{N}]+/u).find(w => fold(w) === chave);
    return um([...(original ? [`Entendi. E o que mais você acha sobre **${original.toLowerCase()}**?`] : []), 'Entendi. Me conta mais.', 'Saquei. E como isso ficou?', 'Hum, interessante. Por que você diz isso?'], ultima);
  };
};
module.exports.calcular = calcular;
module.exports.urgente = urgente;
