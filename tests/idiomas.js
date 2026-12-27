// As listas de idioma precisam ter o mesmo tamanho e os mesmos marcadores do português.
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'public', 'i18n');
const ler = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const pt = ler('pt.json');
const codigos = [...fs.readFileSync(path.join(dir, '..', 'js', 'i18n.js'), 'utf8').split('const idiomaEscolhido')[0].matchAll(/(\w\w): \['/g)].map(m => m[1]);
let erros = 0, n = 0;
const falha = (t) => { erros++; console.error('  FALHOU', t); };
if (codigos.length !== 25) falha(`esperava 25 idiomas, há ${codigos.length}`);
for (const c of codigos) {
  const lista = ler(`${c}.json`);
  n++;
  if (lista.length !== pt.length) falha(`${c}: ${lista.length} textos, esperado ${pt.length}`);
  lista.forEach((t, i) => {
    if (!t || !String(t).trim()) falha(`${c} ${i}: vazio`);
    for (const m of String(t).match(/\{\d\}/g) || []) if (!pt[i].includes(m)) falha(`${c} ${i}: marcador ${m} não existe no original`);
    if (/[<>]/.test(t) && !/[<>]/.test(pt[i])) falha(`${c} ${i}: contém < ou >`);
  });
}
// todo motivo do Xerife precisa estar nas listas de idioma
const bots = fs.readFileSync(path.join(__dirname, '..', 'server', 'bots.js'), 'utf8');
const corpo = bots.slice(bots.indexOf('function proibido('), bots.indexOf('function criar('));
const motivos = [...corpo.matchAll(/return '([^']+)'/g), ...bots.matchAll(/repetindo\(ctx\.srv[^\n]*\? '([^']+)'/g)].map(m => m[1]);
if (motivos.length < 5) falha(`só achei ${motivos.length} motivos do Xerife`);
for (const m of motivos) if (!pt.includes(`Xerife: ${m}.`)) falha(`motivo do Xerife sem tradução: ${m}`);
if (erros) process.exit(1);
console.log(`  idiomas: OK (${n} idiomas, ${pt.length} textos cada)`);
