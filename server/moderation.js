// Moderação automática de imagens.
// - Conteúdo sexual: modelo NSFWJS (MobileNetV2), embutido no pacote, roda offline.
// - Gore/violência gráfica: modelo CLIP (classificação por descrição), baixado na primeira vez (~90 MB).
// Os dois são opcionais: se as bibliotecas não estiverem instaladas, o servidor continua funcionando
// e o painel ADM mostra o status.
const path = require('path');

const MODEL_DIR = path.join(__dirname, '..', '.modelos');

const state = {
  sexual: { status: 'desligado', error: null },
  gore: { status: 'desligado', error: null }
};

let tf = null, sharp = null, nsfwModel = null, goreClf = null, RawImage = null;
let nsfwLoading = null, goreLoading = null;

function tryRequire(name) {
  try { return require(name); } catch { return null; }
}

async function loadSexual() {
  if (nsfwModel) return nsfwModel;
  if (nsfwLoading) return nsfwLoading;
  nsfwLoading = (async () => {
    state.sexual.status = 'carregando';
    tf = tryRequire('@tensorflow/tfjs');
    const nsfwjs = tryRequire('nsfwjs');
    sharp = sharp || tryRequire('sharp');
    if (!tf || !nsfwjs || !sharp) throw new Error('Bibliotecas não instaladas (rode npm install).');
    tf.enableProdMode();
    const origLog = console.log;
    console.log = () => {}; // o nsfwjs imprime avisos longos
    try { nsfwModel = await nsfwjs.load('MobileNetV2'); } finally { console.log = origLog; }
    state.sexual.status = 'pronto';
    return nsfwModel;
  })().catch((err) => {
    state.sexual.status = 'erro';
    state.sexual.error = err.message;
    nsfwLoading = null;
    return null;
  });
  return nsfwLoading;
}

async function loadGore() {
  if (goreClf) return goreClf;
  if (goreLoading) return goreLoading;
  goreLoading = (async () => {
    state.gore.status = 'carregando';
    let mod;
    try { mod = await import('@huggingface/transformers'); } catch { throw new Error('Biblioteca não instalada (rode npm install).'); }
    mod.env.cacheDir = MODEL_DIR;
    RawImage = mod.RawImage;
    goreClf = await mod.pipeline('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32');
    state.gore.status = 'pronto';
    return goreClf;
  })().catch((err) => {
    state.gore.status = 'erro';
    state.gore.error = err.message;
    goreLoading = null;
    return null;
  });
  return goreLoading;
}

function warmUp() {
  loadSexual();
  loadGore();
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

async function classify(buffer) {
  const result = { sexual: null, gore: null, details: {} };
  const model = await loadSexual();
  if (model && sharp) {
    const { data, info } = await sharp(buffer, { animated: false, limitInputPixels: 0 })
      .rotate().resize(224, 224, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const x = tf.tensor3d(new Uint8Array(data), [info.height, info.width, 3], 'int32');
    try {
      const preds = await model.classify(x, 5);
      const map = Object.fromEntries(preds.map(p => [p.className, p.probability]));
      result.details.sexual = map;
      result.sexual = (map.Porn || 0) + (map.Hentai || 0);
    } finally { x.dispose(); }
  }
  const clf = await loadGore();
  if (clf && sharp) {
    const png = await sharp(buffer, { animated: false, limitInputPixels: 0 }).rotate().resize(336, 336, { fit: 'inside' }).png().toBuffer();
    const image = await RawImage.fromBlob(new Blob([png], { type: 'image/png' }));
    const out = await clf(image, [...GORE_LABELS, ...SAFE_LABELS]);
    const map = Object.fromEntries(out.map(o => [o.label, o.score]));
    result.details.gore = map;
    result.gore = GORE_LABELS.reduce((a, l) => a + (map[l] || 0), 0);
  }
  return result;
}

// Retorna { verdict: 'ok' | 'sexual' | 'gore', scores, action }
async function scanImage(buffer, settings) {
  if (!settings?.enabled) return { verdict: 'ok', scores: null };
  return enqueue(async () => {
    let r;
    try { r = await classify(buffer); }
    catch (err) {
      console.error('[moderação] falha ao analisar imagem:', err.message);
      return { verdict: 'ok', scores: null, error: err.message };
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

module.exports = { scanImage, warmUp, state, isImage: (mime) => /^image\/(png|jpeg|webp|gif)$/.test(mime) };
