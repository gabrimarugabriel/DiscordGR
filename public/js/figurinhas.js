// Figurinhas do NiteGR: desenhos próprios, em cores chapadas. Na mensagem vai só a marca
// [figurinha:nome]; quem está numa versão antiga lê esse texto. A lista de nomes aceitos
// pelo servidor fica em server/catalog.js.
const FIGURINHAS = (() => {
  const T = '#12312c', C = '#f6efd9', A = '#f5b82e', L = '#ec5b38', R = '#f7b9b0', V = '#1b5247', Z = '#7db5e3', M = '#a9d08a';
  const olhos = (x, y, d = 9, cor = T) => `<g fill="${cor}"><ellipse cx="${x - d}" cy="${y}" rx="3" ry="4"/><ellipse cx="${x + d}" cy="${y}" rx="3" ry="4"/></g>`;
  const traco = (d, cor = T, w = 4) => `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const boca = (x, y, cor = T) => `<path d="M${x - 7} ${y}h14a7 7 0 0 1-14 0Z" fill="${cor}"/>`;
  const bochecha = (x, y, d, cor = R) => `<g fill="${cor}"><circle cx="${x - d}" cy="${y}" r="4"/><circle cx="${x + d}" cy="${y}" r="4"/></g>`;
  // [nome, fundo, desenho]: o fundo tem o canto de pétala do app
  return {
    'oi': ['Oi', V, `<g transform="rotate(12 50 60)"><g fill="none" stroke="${A}" stroke-width="11" stroke-linecap="round"><path d="M36 55V31"/><path d="M48 52V24"/><path d="M60 52V27"/><path d="M71 57V36"/><path d="M31 70L20 57"/></g><path fill="${A}" d="M30 50H76.500V66A22 22 0 0 1 54.500 88H52A24 24 0 0 1 28 66Z"/>${olhos(53, 62, 8)}${boca(53, 70)}</g>${traco('M82 20q8 5 9 14M13 42q-3-8 1-15', C)}`],
    'risada': ['Risada', L, `<circle cx="50" cy="52" r="33" fill="${A}"/>${traco('M29 46q6-8 12 0M59 46q6-8 12 0')}<path fill="${T}" d="M31 56H69A19 19 0 0 1 31 56Z"/><path fill="${R}" d="M39 70a14 9 0 0 1 22 0a19 19 0 0 1-22 0Z"/><path fill="${Z}" d="M22 50q-11 9-9 16a7 7 0 0 0 13-2ZM78 50q11 9 9 16a7 7 0 0 1-13-2Z"/>`],
    'amor': ['Amor', R, `<path fill="${L}" d="M50 87C20 67 11 52 14 36C17 20 38 15 50 32C62 15 83 20 86 36C89 52 80 67 50 87Z"/>${olhos(50, 47, 13)}${boca(50, 55)}${bochecha(50, 57, 22)}<path fill="${C}" d="M24 34q3-8 11-7" stroke="${C}" stroke-width="4" stroke-linecap="round" fill-opacity="0"/>`],
    'triste': ['Triste', Z, `<path fill="${C}" d="M26 62A16 16 0 0 1 27 30A22 22 0 0 1 68 26A18 18 0 0 1 75 62Z"/>${olhos(50, 42, 11)}${traco('M43 54q7-7 14 0')}<g fill="${V}"><path d="M30 70q-6 9 0 13q6-4 0-13Z"/><path d="M50 74q-6 9 0 13q6-4 0-13Z"/><path d="M70 70q-6 9 0 13q6-4 0-13Z"/></g>`],
    'raiva': ['Raiva', A, `<path fill="${V}" d="M10 90L36 40H64L90 90Z"/><path fill="${L}" d="M36 40H64L69 50Q64 60 59 50Q54 64 48 51Q42 60 38 51Q34 55 31 50Z"/><path fill="${L}" d="M50 34C36 30 40 18 48 8C49 17 56 16 58 11C64 22 62 32 50 34Z"/>${olhos(50, 72, 11, C)}${traco('M31 63l11 5M69 63l-11 5M43 84q7-6 14 0', C)}`],
    'sono': ['Sono', '#35618f', `<path fill="${A}" d="M58 14A37 37 0 1 0 85 69A31 31 0 0 1 58 14Z"/>${traco('M20 52q5 5 10 0M37 56q5 5 10 0M29 68q5 3 9 0')}${traco('M66 20h11l-11 13h11M83 41h7l-7 9h7', C)}`],
    'joia': ['Joia', M, `<path fill="${A}" d="M37 46L49 17A9 9 0 0 1 63 24L60 42H77A8 8 0 0 1 82 55A8 8 0 0 1 80 67A8 8 0 0 1 75 78A7 7 0 0 1 69 86H46Q40 86 37 82Z"/><rect x="16" y="43" width="20" height="45" rx="5" fill="${V}"/>${olhos(56, 57, 8)}${boca(56, 65)}`],
    'festa': ['Festa', V, `<path fill="${L}" d="M14 88L35 34L68 67Z"/><path fill="${A}" d="M27.500 53.500L47 73.500L36 78.500L21 69.500Z"/><ellipse cx="51.500" cy="50.500" rx="23" ry="8" transform="rotate(45 51.500 50.500)" fill="${C}"/>${traco('M58 40q2-12 12-13t9-13M66 50q10-4 14 2t11 1', R)}<g fill="${A}"><circle cx="45" cy="19" r="5"/><circle cx="85" cy="35" r="4"/></g><g fill="${Z}"><circle cx="77" cy="74" r="5"/><path d="M55 9l9 3-6 7Z"/></g><path fill="${M}" d="M28 14l8 5-8 5Z"/>`],
    'cafe': ['Café', L, `<path fill="${C}" d="M18 44H70V70A20 20 0 0 1 50 90H38A20 20 0 0 1 18 70Z"/>${traco('M70 52h6a9 9 0 0 1 0 20h-6', C, 7)}${traco('M34 34c-7-9 7-12 0-22M54 34c-7-9 7-12 0-22', C, 5)}${olhos(44, 60, 10)}${boca(44, 69)}${bochecha(44, 69, 18)}`],
    'gg': ['Vitória', Z, `${traco('M26 26H13q0 24 20 25M74 26H87q0 24-20 25', A, 7)}<path fill="${A}" d="M24 14H76V40A26 26 0 0 1 24 40Z"/><path fill="${A}" d="M44 62H56V78H44Z"/><path fill="${T}" d="M28 76H72V90H28Z"/>${olhos(50, 33, 11)}${boca(50, 42)}<path fill="${C}" d="M83 60l3 7 7 3-7 3-3 7-3-7-7-3 7-3ZM14 62l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>`],
    'fogo': ['Fogo', C, `<path fill="${L}" d="M50 92C24 92 15 72 23 54C27 46 33 42 32 30C41 34 44 42 44 48C52 40 54 24 48 8C70 18 84 42 82 62C80 82 68 92 50 92Z"/><path fill="${A}" d="M50 88C36 88 31 77 36 66C39 60 45 58 46 50C56 55 58 60 58 64Q62 62 62 57C70 68 68 88 50 88Z"/>${olhos(50, 71, 8)}${boca(50, 78)}`],
    'susto': ['Susto', R, `<path fill="${C}" d="M20 90V46A30 30 0 0 1 80 46V90L70 81L60 90L50 81L40 90L30 81Z"/><g fill="${T}"><circle cx="38" cy="44" r="7"/><circle cx="62" cy="44" r="7"/><ellipse cx="50" cy="65" rx="8" ry="11"/></g><g fill="${C}"><circle cx="40" cy="42" r="2.500"/><circle cx="64" cy="42" r="2.500"/></g>${traco('M12 28l-6-6M88 28l6-6M50 10V3', L)}`],
    'capivara': ['De boa', M, `<path fill="#a8633a" d="M22 100V56Q22 32 44 32H62Q86 32 86 56V72Q86 80 76 80H70V100Z"/><circle cx="32" cy="34" r="7" fill="#7d4526"/><path fill="#7d4526" d="M62 48H78Q88 48 88 58V70Q88 80 78 80H66Q56 80 56 68Q56 54 62 48Z"/>${traco('M40 50h12M66 72q6 4 13 0')}<g fill="${T}"><ellipse cx="68" cy="56" rx="2.500" ry="3.500"/><ellipse cx="79" cy="56" rx="2.500" ry="3.500"/></g><circle cx="54" cy="21" r="12" fill="${L}"/><path fill="${V}" d="M54 10Q58 0 69 4Q66 12 54 10Z"/>`],
    'beijo': ['Beijo', V, `<circle cx="46" cy="55" r="32" fill="${A}"/>${traco('M27 46q6-6 11 0')}<ellipse cx="57" cy="47" rx="3" ry="4" fill="${T}"/>${traco('M46 57q8 1 3 6q7 2 0 8', L)}${bochecha(46, 61, 20)}<path fill="${L}" d="M78 42C66 34 62 28 64 21C66 14 74 13 78 20C82 13 90 14 92 21C94 28 90 34 78 42Z"/>`],
    'jogo': ['Jogar', A, `<path fill="${V}" d="M28 30H72C88 30 95 56 93 72C91 86 78 86 72 74L68 67H32L28 74C22 86 9 86 7 72C5 56 12 30 28 30Z"/><path fill="${C}" d="M24 40h7v6h6v7h-6v6h-7v-6h-6v-7h6Z"/><circle cx="73" cy="42" r="5" fill="${L}"/><circle cx="81" cy="52" r="5" fill="${R}"/>${olhos(53, 44, 7, C)}${boca(53, 52, C)}${traco('M50 30q0-8-8-8t-8-9', V)}`],
    'pizza': ['Pizza', Z, `<path fill="${A}" d="M50 94L15 27Q50 12 85 27Z"/><path fill="none" stroke="#a8633a" stroke-width="11" stroke-linecap="round" d="M15 27Q50 12 85 27"/><g fill="${L}"><circle cx="33" cy="40" r="6"/><circle cx="67" cy="40" r="6"/><circle cx="50" cy="78" r="5"/></g>${olhos(50, 46, 9)}${boca(50, 56)}`]
  };
})();

// Cada desenho entra uma vez só na página; as mensagens apontam para ele.
document.body.insertAdjacentHTML('beforeend', `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(FIGURINHAS)
  .map(([id, [, fundo, desenho]]) => `<symbol id="fig-${id}" viewBox="0 0 100 100"><path fill="${fundo}" d="M20 0H80A20 20 0 0 1 100 20V80A20 20 0 0 1 80 100H0V20A20 20 0 0 1 20 0Z"/>${desenho}</symbol>`).join('')}</svg>`);

function figurinhaDe(texto) {
  const id = /^\[figurinha:([a-z-]{2,20})\]$/.exec(String(texto || '').trim())?.[1];
  return id && Object.hasOwn(FIGURINHAS, id) ? id : null;
}
const figurinhaHtml = (id, tamanho = 148) => `<svg class="figurinha" width="${tamanho}" height="${tamanho}" role="img" aria-label="Figurinha: ${FIGURINHAS[id][0]}"><use href="#fig-${id}"/></svg>`;
// Para avisos, respostas e listas, onde não cabe o desenho
const semMarca = (texto) => { const id = figurinhaDe(texto); return id ? `Figurinha: ${FIGURINHAS[id][0]}` : String(texto || ''); };
// O mesmo, sem entregar o que está em spoiler. Quem modera uma denúncia vê o texto inteiro, com semMarca.
const semSpoiler = (texto) => semMarca(texto).replace(/\|\|([\s\S]+?)\|\|/g, '▒▒▒▒');
