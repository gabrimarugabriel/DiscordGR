// Moderação automática de imagens.
// - Conteúdo sexual: modelo NSFWJS (MobileNetV2), embutido no pacote, roda offline.
// - Gore/violência gráfica: modelo CLIP (classificação por descrição), baixado na primeira vez (~90 MB).
// Os dois são opcionais: se as bibliotecas não estiverem instaladas, o servidor continua funcionando
// e o painel ADM mostra o status.
//
// Economia de RAM:
// - Nada é carregado no boot. Cada modelo só sobe quando a primeira imagem precisa dele
//   e só se a ação correspondente não estiver "off".
// - Depois de alguns minutos sem nenhuma imagem para analisar, os modelos são descarregados
//   e a memória volta para o sistema (o próximo envio recarrega do disco).
// - A classificação aceita Buffer OU caminho de arquivo: o sharp lê direto do disco e só
//   gera miniaturas pequenas, sem carregar anexos de até 150 MB na memória do servidor.
const path = require('path');

const { env } = require('./ambiente');
const { DATA_DIR } = require('./database');
const MODEL_DIR = path.join(DATA_DIR, 'modelos'); // fora da pasta do programa, que é refeita a cada atualização
const IDLE_MS = Math.max(30000, Number(env('MOD_IDLE_MS')) || 3 * 60 * 1000);
const MAX_PIXELS = 50_000_000; // 50 MP: evita bomba de descompressão sem recusar fotos de celular

const state = {
  sexual: { status: 'em espera', error: null },
  gore: { status: 'em espera', error: null }
};

let tf = null, sharp = null, nsfwModel = null, goreClf = null, RawImage = null;
let nsfwLoading = null, goreLoading = null;
let idleTimer = null, busy = 0;

function tryRequire(name) {
  try { return require(name); } catch { return null; }
}
// As bibliotecas são opcionais: não ter instalado é uma escolha, não uma falha.
const INSTALL = 'npm run moderacao:instalar';
const NOT_INSTALLED = 'não instalado';
function missing() { const e = new Error(`Bibliotecas opcionais não instaladas (${INSTALL}).`); e.missing = true; return e; }
function failed(kind, err) {
  state[kind].status = err.missing ? NOT_INSTALLED : 'erro';
  state[kind].error = err.message;
  return null;
}
// Procura as bibliotecas sem carregá-las, para o painel saber antes do primeiro envio.
function checkInstalled() {
  const has = (name) => { try { require.resolve(name); return true; } catch (e) { return e.code !== 'MODULE_NOT_FOUND'; } };
  for (const [kind, names] of [['sexual', ['@tensorflow/tfjs', 'nsfwjs', 'sharp']], ['gore', ['@huggingface/transformers', 'sharp']]]) {
    if (['em espera', NOT_INSTALLED].includes(state[kind].status)) {
      const ok = names.every(has);
      state[kind].status = ok ? 'em espera' : NOT_INSTALLED;
      state[kind].error = ok ? null : missing().message;
    }
  }
}

async function loadSexual() {
  if (nsfwModel) return nsfwModel;
  if (nsfwLoading) return nsfwLoading;
  state.sexual.status = 'carregando';
  state.sexual.error = null;
  nsfwLoading = (async () => {
    tf = tf || tryRequire('@tensorflow/tfjs');
    const nsfwjs = tryRequire('nsfwjs');
    sharp = sharp || tryRequire('sharp');
    if (!tf || !nsfwjs || !sharp) throw missing();
    tf.enableProdMode();
    nsfwModel = await nsfwjs.load('MobileNetV2');
    state.sexual.status = 'pronto';
    return nsfwModel;
  })().catch((err) => {
    nsfwLoading = null;
    return failed('sexual', err);
  });
  return nsfwLoading;
}

async function loadGore() {
  if (goreClf) return goreClf;
  if (goreLoading) return goreLoading;
  state.gore.status = 'carregando';
  state.gore.error = null;
  goreLoading = (async () => {
    sharp = sharp || tryRequire('sharp');
    if (!sharp) throw missing();
    let mod;
    try { mod = await import('@huggingface/transformers'); } catch (e) { throw e.code === 'ERR_MODULE_NOT_FOUND' ? missing() : e; }
    mod.env.cacheDir = MODEL_DIR;
    RawImage = mod.RawImage;
    goreClf = await mod.pipeline('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32');
    state.gore.status = 'pronto';
    return goreClf;
  })().catch((err) => {
    goreLoading = null;
    return failed('gore', err);
  });
  return goreLoading;
}

// Descarrega os modelos e devolve a RAM para o sistema. Chamado depois do tempo
// ocioso e na hora em que o ADM desliga a moderação ou zera as duas ações.
async function unload() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (busy > 0) return; // termina a análise em andamento e agenda de novo no finally
  const hadSexual = !!nsfwModel, hadGore = !!goreClf;
  try { nsfwModel?.dispose?.(); } catch {}
  try { nsfwModel?.model?.dispose?.(); } catch {}
  nsfwModel = null;
  nsfwLoading = null; // sem isto, o próximo envio recebia o modelo já descartado
  if (hadSexual && tf) { try { tf.disposeVariables(); } catch {} }
  try { await goreClf?.dispose?.(); } catch {}
  try { await goreClf?.model?.dispose?.(); } catch {}
  goreClf = null;
  goreLoading = null;
  RawImage = null;
  if (state.sexual.status === 'pronto') state.sexual.status = 'em espera';
  if (state.gore.status === 'pronto') state.gore.status = 'em espera';
  return { unloaded: hadSexual || hadGore };
}

function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { unload().catch(() => {}); }, IDLE_MS);
  idleTimer.unref?.();
}

// Mantido por compatibilidade: a pré-carga no boot foi removida de propósito
// (os modelos só sobem quando a primeira imagem é enviada).
function warmUp() {}

function info() {
  return {
    idleMs: IDLE_MS,
    busy,
    loaded: { sexual: !!nsfwModel, gore: !!goreClf },
    status: { sexual: state.sexual.status, gore: state.gore.status }
  };
}

// Descrições usadas pelo CLIP. O "score de gore" é a soma das três primeiras.
const GORE_LABELS = [
  'a graphic photo of gore with blood and open wounds',
  'a photo of a dead human body',
  'a photo of a mutilated or dismembered person'
];
const SAFE_LABELS = [
  'a normal everyday photo',
  'a selfie of a person',
  'a screenshot of a video game',
  'a meme with text',
  'a drawing or cartoon',
  'a photo of food',
  'a photo of a pet',
  'a landscape photo',
  'a screenshot of a website or document',
  'a horror movie poster with fake blood'
];

// fila: uma imagem por vez para não travar o servidor
let queue = Promise.resolve();
function enqueue(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// input pode ser Buffer ou caminho de arquivo (string). O sharp lê direto do
// caminho quando recebe string, então anexos grandes não passam pela RAM do Node.
async function classify(input, settings) {
  const result = { sexual: null, gore: null, details: {} };
  const wantSexual = settings?.sexual?.action !== 'off';
  const wantGore = settings?.gore?.action !== 'off';
  if (wantSexual) {
    const model = await loadSexual();
    if (model && sharp) {
      const { data, info: meta } = await sharp(input, { animated: false, limitInputPixels: MAX_PIXELS, sequentialRead: true })
        .rotate().resize(224, 224, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const x = tf.tensor3d(new Uint8Array(data), [meta.height, meta.width, 3], 'int32');
      try {
        const preds = await model.classify(x, 5);
        const map = Object.fromEntries(preds.map(p => [p.className, p.probability]));
        result.details.sexual = map;
        result.sexual = (map.Porn || 0) + (map.Hentai || 0);
      } finally { x.dispose(); }
    }
  }
  // Se o modelo sexual já disparou o limite, não gasta carregando o CLIP à toa.
  const sexualHit = result.sexual !== null && settings?.sexual?.action !== 'off' && result.sexual >= Number(settings.sexual.threshold ?? 0.85);
  if (wantGore && !sexualHit) {
    const clf = await loadGore();
    if (clf && sharp) {
      const png = await sharp(input, { animated: false, limitInputPixels: MAX_PIXELS, sequentialRead: true })
        .rotate().resize(336, 336, { fit: 'inside' }).png().toBuffer();
      const image = await RawImage.fromBlob(new Blob([png], { type: 'image/png' }));
      const out = await clf(image, [...GORE_LABELS, ...SAFE_LABELS]);
      const map = Object.fromEntries(out.map(o => [o.label, o.score]));
      result.details.gore = map;
      result.gore = GORE_LABELS.reduce((a, l) => a + (map[l] || 0), 0);
    }
  }
  return result;
}

// Retorna { verdict: 'ok' | 'sexual' | 'gore', scores, action }
// input: Buffer ou caminho de arquivo.
async function scanImage(input, settings) {
  if (!settings?.enabled) return { verdict: 'ok', scores: null };
  const bothOff = settings.sexual?.action === 'off' && settings.gore?.action === 'off';
  if (bothOff) return { verdict: 'ok', scores: null };
  return enqueue(async () => {
    busy++;
    clearTimeout(idleTimer);
    idleTimer = null;
    let r;
    try { r = await classify(input, settings); }
    catch (err) {
      console.error('[moderação] falha ao analisar imagem:', err.message);
      return { verdict: 'ok', scores: null, error: err.message };
    } finally {
      busy--;
      if (busy === 0) scheduleIdle();
    }
    const scores = { sexual: r.sexual, gore: r.gore, details: r.details };
    if (r.sexual !== null && r.sexual >= settings.sexual.threshold && settings.sexual.action !== 'off') {
      return { verdict: 'sexual', scores, action: settings.sexual.action };
    }
    if (r.gore !== null && r.gore >= settings.gore.threshold && settings.gore.action !== 'off') {
      return { verdict: 'gore', scores, action: settings.gore.action };
    }
    return { verdict: 'ok', scores };
  });
}

module.exports = {
  scanImage, warmUp, unload, info, state, checkInstalled,
  isImage: (mime) => /^image\/(png|jpeg|webp|gif)$/.test(mime)
};
