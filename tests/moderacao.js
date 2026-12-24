'use strict';
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
let finishLoad;
Module._load = function (name, parent, isMain) {
    if (name === '@tensorflow/tfjs') return { enableProdMode() {} };
    if (name === 'nsfwjs') return { load: () => new Promise(resolve => { finishLoad = resolve; }) };
    if (name === 'sharp') return {};
    return originalLoad.call(this, name, parent, isMain);

};
const mod = require('../server/moderation');
const previousLog = console.log;
const pending = mod.scanImage(Buffer.alloc(1), { enabled: true, sexual: { action: 'block', threshold: 0.5 }, gore: { action: 'off' } });
setImmediate(async () => {
    const unchanged = console.log === previousLog;
    assert.equal(typeof finishLoad, 'function');
    finishLoad(null);
    const result = await pending;
    Module._load = originalLoad;
    await mod.unload();
    assert.ok(unchanged, 'O carregamento não deve silenciar o log global');
    assert.strictEqual(console.log, previousLog);
    assert.equal(result.verdict, 'ok');
    // depois de descarregar, o próximo envio precisa carregar o modelo de novo
    Module._load = function (name, parent, isMain) {
        if (name === 'nsfwjs') return { load: () => Promise.resolve(null) };
        return originalLoad.call(this, name, parent, isMain);
    };
    let loads = 0;
    const load = Module._load;
    Module._load = function (name, ...rest) { if (name === 'nsfwjs') loads++; return load.call(this, name, ...rest); };
    await mod.scanImage(Buffer.alloc(1), { enabled: true, sexual: { action: 'block', threshold: 0.5 }, gore: { action: 'off' } });
    Module._load = originalLoad;
    assert.equal(loads, 1, 'depois de unload() o modelo precisa ser carregado de novo');
    // biblioteca opcional ausente não é erro
    mod.state.gore.status = 'em espera';
    mod.checkInstalled();
    let installed = true;
    try { require.resolve('@huggingface/transformers'); } catch { installed = false; }
    assert.equal(mod.state.gore.status, installed ? 'em espera' : 'não instalado');
    console.log('moderação: OK (6 verificações)');

});