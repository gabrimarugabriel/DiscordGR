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
    console.log('moderação: OK (4 verificações)');

});