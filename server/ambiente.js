// Pastas, versão e variáveis de ambiente num lugar só.
// Funciona igual em desenvolvimento (server/*.js com public/ um nível acima) e
// empacotado pelo esbuild em um arquivo (nitegr.js com public/ ao lado).
const fs = require('fs');
const path = require('path');

// NITEGR_X tem prioridade; DISCORDGR_X continua valendo para instalações antigas.
function env(name) {
  const novo = process.env['NITEGR_' + name];
  return novo !== undefined && novo !== '' ? novo : process.env['DISCORDGR_' + name];
}

const ROOT = env('RAIZ') ? path.resolve(env('RAIZ'))
  : fs.existsSync(path.join(__dirname, 'public')) ? __dirname
    : path.join(__dirname, '..');

const VERSION = require('../package.json').version.replace(/^(\d+\.\d+)\.0-/, '$1 '); // 1.0.0-beta aparece como 1.0 beta

// versão de cada aplicativo publicado (muda junto com desktop/Cargo.toml, build.gradle e o projeto do iPhone)
const APPS = require('../package.json').nitegr.apps;

module.exports = { env, ROOT, VERSION, APPS };
