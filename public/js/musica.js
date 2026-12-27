// Músicas: a pessoa arrasta arquivos ou escolhe uma pasta e ouve dentro do app, sozinha ou com a chamada.
// Os arquivos ficam guardados só neste aparelho (IndexedDB, no disco). Nada vai para o servidor: na
// chamada a música entra junto com o microfone e segue direto para quem está na sala.
(() => {
  const EXT = { ...TIPOS_DE_SOM, opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac' };
  const extensao = (nome) => String(nome).split('.').pop().toLowerCase();
  const ehMusica = (f) => !!EXT[extensao(f.name)];
  const tempo = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–:––');
  const SOLTAS = 'Minhas músicas';
  const celular = document.documentElement.classList.contains('iphone'); // iPhone ou Android

  const m = {
    lista: [],            // {id, nome, artista, pasta, tamanho, duracao, em}; o arquivo só é lido na hora de tocar
    carregada: false, fila: [], ordem: [], atual: null, url: '', janela: null, pasta: '', busca: '', // ordem é a fila embaralhada
    aleatorio: safeGet('dgr_musica_aleatorio') === '1',
    repetir: ['nao', 'todas', 'uma'].includes(safeGet('dgr_musica_repetir')) ? safeGet('dgr_musica_repetir') : 'todas',
    volume: Math.min(1, Math.max(0, Number(safeGet('dgr_musica_vol') || 0.7))),
    volumeChamada: Math.min(1, Math.max(0, Number(safeGet('dgr_musica_vol_call') || 0.45))),
    paraTodos: false,     // sempre começa desligado: ninguém transmite música sem querer
    abaixar: safeGet('dgr_musica_abaixa') !== '0',
    importando: 0
  };
  const el = new Audio();
  el.preload = 'auto';
  el.volume = m.volume;
  // a saída de áudio escolhida nas Configurações; depois de entrar no grafo quem manda é o AudioContext
  const saida = () => { if (!m.noGrafo && el.setSinkId) el.setSinkId(safeGet('dgr_speaker') || '').catch(() => {}); };
  saida();

  // ---------- guardados neste aparelho ----------
  let abrindo = null;
  const banco = () => (abrindo ||= new Promise((ok, no) => {
    const r = indexedDB.open('nitegr-musicas', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('fichas', { keyPath: 'id' }); r.result.createObjectStore('arquivos'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { abrindo = null; no(r.error); };
  }));
  async function noBanco(modo, fn) {
    const db = await banco();
    return new Promise((ok, no) => {
      const tx = db.transaction(['fichas', 'arquivos'], modo), pedido = fn(tx.objectStore('fichas'), tx.objectStore('arquivos'));
      tx.oncomplete = () => ok(pedido?.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  }
  async function carregar() {
    if (m.carregada) return;
    try { m.lista = ordenar(await noBanco('readonly', (f) => f.getAll())); } catch (e) { console.warn('[músicas]', e); }
    m.carregada = true;
  }
  // álbum com o número no nome do arquivo ("01 Nome.mp3") fica na ordem das faixas
  const numerada = (x) => x.pasta !== SOLTAS && /^\d{1,3}[\s._-]/.test(x.arquivo || '');
  const ordenar = (l) => l.sort((a, b) => a.pasta.localeCompare(b.pasta, LOCAL) || numerada(b) - numerada(a)
    || (numerada(a) ? a.arquivo.localeCompare(b.arquivo, LOCAL, { numeric: true }) : 0) || a.nome.localeCompare(b.nome, LOCAL, { numeric: true }));
  // grava a mudança de uma ficha e só depois mostra
  async function mudarFicha(x, mudanca) {
    try { await noBanco('readwrite', (f) => f.put({ ...x, ...mudanca })); }
    catch (e) { console.warn('[músicas]', e); toast('Não deu para salvar a mudança.', 'error'); return false; }
    Object.assign(x, mudanca);
    return true;
  }

  // nome da música e de quem canta, quando o arquivo traz (ID3)
  async function etiqueta(file) {
    const out = {};
    try {
      const b = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
      if (b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return out;
      const v = b[3], n7 = (i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3], n8 = (i) => b[i] * 16777216 + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
      const fim = Math.min(b.length, 10 + n7(6));
      for (let i = 10; v >= 3 && i + 10 < fim;) {
        const id = String.fromCharCode(...b.subarray(i, i + 4)), tam = v === 4 ? n7(i + 4) : n8(i + 4);
        if (!/^[A-Z0-9]{4}$/.test(id) || !tam) break;
        if ((id === 'TIT2' || id === 'TPE1') && i + 10 + tam <= fim) {
          const cod = ['iso-8859-1', 'utf-16', 'utf-16be', 'utf-8'][b[i + 10]] || 'utf-8';
          out[id === 'TIT2' ? 'nome' : 'artista'] = new TextDecoder(cod).decode(b.subarray(i + 11, i + 10 + tam)).split('\0')[0].trim().slice(0, 120);
        }
        i += 10 + tam;
      }
    } catch {}
    return out;
  }
  // a capa que vem dentro do MP3 (ID3 2.3 e 2.4), reduzida; sem capa ou com etiqueta estragada, null
  async function capaDe(file) {
    try {
      const n7 = (b, i) => (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3], n8 = (b, i) => b[i] * 16777216 + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
      // algumas etiquetas põem um zero depois de cada FF
      const semZeros = (b) => { const out = new Uint8Array(b.length); let n = 0; for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0) i++; } return out.subarray(0, n); };
      const c = new Uint8Array(await file.slice(0, 10).arrayBuffer()), v = c[3];
      if (c[0] !== 0x49 || c[1] !== 0x44 || c[2] !== 0x33 || (v !== 3 && v !== 4)) return null;
      let b = new Uint8Array(await file.slice(10, Math.min(10 + n7(c, 6), 3 * 1048576)).arrayBuffer());
      if (v === 3 && c[5] & 0x80) b = semZeros(b);
      let i = c[5] & 0x40 ? (v === 4 ? n7(b, 0) : n8(b, 0) + 4) : 0;
      while (i + 10 < b.length) {
        const id = String.fromCharCode(...b.subarray(i, i + 4)), tam = v === 4 ? n7(b, i + 4) : n8(b, i + 4), jeito = b[i + 9];
        if (!/^[A-Z0-9]{4}$/.test(id) || !tam) return null;
        i += 10;
        if (id !== 'APIC') { i += tam; continue; }
        if (i + tam > b.length) return null;
        let q = b.subarray(i, i + tam), k = 1;
        if (v === 4 && jeito & 1) q = q.subarray(4);
        if (v === 4 && jeito & 2) q = semZeros(q);
        while (q[k]) k++;
        const mime = new TextDecoder('iso-8859-1').decode(q.subarray(1, k)).toLowerCase().replace('image/jpg', 'image/jpeg');
        if (!['image/jpeg', 'image/png'].includes(mime)) return null;
        k += 2; // o zero do fim e o tipo da figura
        if (q[0] === 1 || q[0] === 2) { while (k < q.length && (q[k] || q[k + 1])) k += 2; k += 2; } else { while (k < q.length && q[k]) k++; k++; }
        const img = await createImageBitmap(new Blob([q.subarray(k)], { type: mime })), menor = Math.min(1, 160 / Math.max(img.width, img.height));
        const tela = document.createElement('canvas');
        tela.width = Math.max(1, Math.round(img.width * menor));
        tela.height = Math.max(1, Math.round(img.height * menor));
        tela.getContext('2d').drawImage(img, 0, 0, tela.width, tela.height);
        img.close();
        return await new Promise(ok => tela.toBlob(ok, 'image/jpeg', .85));
      }
    } catch {}
    return null;
  }
  const capas = new Map(); // id -> endereço da imagem
  const urlDaCapa = (x) => { if (x?.capa && !capas.has(x.id)) capas.set(x.id, URL.createObjectURL(x.capa)); return (x && capas.get(x.id)) || ''; };
  const capaHtml = (x) => { const u = urlDaCapa(x); return u ? `<img src="${u}" alt="" loading="lazy" />` : ''; };
  // músicas adicionadas antes de existir capa: procura uma vez só, na hora de tocar
  async function procurarCapa(x, blob) {
    if (x.capa || x.semCapa) return;
    const capa = await capaDe(blob);
    if (!m.lista.includes(x) || !await mudarFicha(x, capa ? { capa } : { semCapa: true }) || !capa) return;
    document.querySelectorAll(`.mus-linha[data-id="${x.id}"] .mus-disco`).forEach(d => d.insertAdjacentHTML('beforeend', capaHtml(x)));
    sincronizar(); avisarSistema();
  }
  const duracaoDe = (file) => new Promise(ok => {
    const a = new Audio(), u = URL.createObjectURL(file), fim = (v) => { clearTimeout(t); a.removeAttribute('src'); URL.revokeObjectURL(u); ok(v); };
    const t = setTimeout(() => fim(0), 6000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => fim(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => fim(-1);
    a.src = u;
  });

  // arquivos: [{file, pasta}]
  async function importar(arquivos) {
    const bons = arquivos.filter(a => ehMusica(a.file));
    if (!bons.length) return toast('Nenhuma música encontrada. Use arquivos MP3, WAV, OGG, M4A ou FLAC.', 'error');
    if (m.importando) return toast('Espere terminar de adicionar as outras.', 'error');
    await carregar();
    navigator.storage?.persist?.().catch(() => {});
    const tenho = new Set(m.lista.map(x => `${x.veio || x.pasta}/${x.arquivo}/${x.tamanho}`));
    let novas = 0, repetidas = 0, ruins = 0, cheio = false, primeira = '';
    m.importando = bons.length;
    let feitas = 0;
    const barra = () => { const b = m.janela?.el.querySelector('.mus-andamento'); if (b) { b.classList.toggle('hidden', !m.importando); b.firstElementChild.textContent = `Adicionando ${feitas} de ${bons.length}`; b.lastElementChild.style.setProperty('--p', `${feitas / bons.length * 100}%`); } };
    barra();
    for (const { file, pasta } of bons) {
      const chave = `${pasta || SOLTAS}/${file.name}/${file.size}`;
      if (tenho.has(chave)) { repetidas++; feitas++; continue; }
      const [tag, duracao, capa] = await Promise.all([etiqueta(file), duracaoDe(file), capaDe(file)]);
      if (duracao < 0) { ruins++; feitas++; barra(); continue; }
      const ficha = { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, arquivo: file.name, nome: tag.nome || file.name.replace(/\.[^.]+$/, '').slice(0, 120), artista: tag.artista || '', pasta: (pasta || SOLTAS).slice(0, 80), tamanho: file.size, duracao, em: Date.now(), ...(capa ? { capa } : { semCapa: true }) };
      try {
        const copia = new Blob([file], { type: EXT[extensao(file.name)] });
        await noBanco('readwrite', (f, a) => { f.put(ficha); a.put(copia, ficha.id); });
      } catch (e) { console.warn('[músicas]', e); cheio = e?.name === 'QuotaExceededError'; if (cheio) break; ruins++; feitas++; continue; }
      tenho.add(chave);
      m.lista.push(ficha);
      primeira ||= ficha.pasta;
      novas++; feitas++;
      barra();
    }
    m.importando = 0;
    ordenar(m.lista);
    if (novas) {
      m.pasta = primeira;
      m.busca = '';
      const campo = m.janela?.el.querySelector('.mus-busca input');
      if (campo) campo.value = '';
    }
    barra();
    desenharLista();
    if (cheio) toast('O espaço deste aparelho acabou. Parte das músicas não entrou.', 'error');
    else if (novas) toast(novas === 1 ? 'Música adicionada.' : `${novas} músicas adicionadas.`, 'success');
    else toast(repetidas && !ruins ? 'Essas músicas já estão na sua lista.' : 'Este aparelho não conseguiu abrir esses arquivos.', 'error');
  }
  function escolher(pasta) {
    const campo = document.createElement('input');
    campo.type = 'file';
    campo.multiple = true;
    if (pasta) campo.webkitdirectory = true;
    else campo.accept = 'audio/*,' + Object.keys(EXT).map(e => '.' + e).join(',');
    campo.onchange = () => importar(Array.from(campo.files).map(file => ({ file, pasta: file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(-2, -1)[0] : '' })));
    campo.click();
  }
  // o que foi arrastado pode ser arquivo ou pasta, com pastas dentro
  async function lerArrastado(entradas) {
    const out = [];
    const andar = async (e, pasta) => {
      if (out.length > 3000) return;
      if (e.isFile) return new Promise(ok => e.file(file => { out.push({ file, pasta }); ok(); }, () => ok()));
      const leitor = e.createReader();
      for (;;) {
        const parte = await new Promise(ok => leitor.readEntries(ok, () => ok([])));
        if (!parte.length) break;
        for (const x of parte) await andar(x, e.name);
      }
    };
    for (const e of entradas) await andar(e, '');
    return out;
  }
  async function tirar(ids) {
    for (const id of ids) if (m.atual?.id === id) parar();
    await noBanco('readwrite', (f, a) => { for (const id of ids) { f.delete(id); a.delete(id); } });
    m.lista = m.lista.filter(x => !ids.includes(x.id));
    m.fila = m.fila.filter(id => !ids.includes(id));
    m.ordem = m.ordem.filter(id => !ids.includes(id));
    for (const id of ids) if (capas.has(id)) { URL.revokeObjectURL(capas.get(id)); capas.delete(id); }
    desenharLista();
  }

  // ---------- tocar ----------
  const daVez = () => { const q = semAcento(m.busca); return m.lista.filter(x => (!m.pasta || x.pasta === m.pasta) && (!q || semAcento(`${x.nome} ${x.artista} ${x.pasta}`).includes(q))); };
  // embaralha uma cópia; a música dada fica na frente
  const embaralhar = (ids, primeiro) => {
    const l = ids.filter(id => id !== primeiro);
    for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
    return primeiro ? [primeiro, ...l] : l;
  };
  let pedido = 0, trocando = false; // trocando: uma acabou e a próxima ainda não começou
  const mudou = () => { trocando = false; segurar(!el.paused); if (el.paused) guardarOnde(); conferir(); sincronizar(); avisarSistema(); };
  // de onde continuar depois de fechar ou recarregar o app
  let guardadoEm = 0;
  const guardarOnde = () => { guardadoEm = Date.now(); if (m.atual) safeJsonSet('dgr_musica_onde', { id: m.atual.id, t: el.ended ? 0 : Math.floor(el.currentTime) }); };
  async function tocar(id, fila) {
    const ficha = m.lista.find(x => x.id === id);
    if (!ficha) return mudou();
    const vez = ++pedido;
    if (fila) m.fila = fila;
    if (!m.fila.includes(id)) { m.fila = m.lista.filter(x => x.pasta === ficha.pasta).map(x => x.id); fila = m.fila; }
    if (fila || !m.ordem.includes(id)) m.ordem = embaralhar(m.fila, id);
    const blob = await noBanco('readonly', (f, a) => a.get(id)).catch(() => null);
    if (vez !== pedido) return;
    if (!blob) { mudou(); return toast('Este arquivo não está mais guardado aqui.', 'error'); }
    const velha = m.url;
    m.atual = ficha;
    m.url = URL.createObjectURL(blob);
    el.src = m.url;
    if (velha) URL.revokeObjectURL(velha);
    if (m.noGrafo) audioEngine.ensureContext();
    try { await el.play(); }
    catch (e) { if (e.name === 'AbortError' || vez !== pedido) return; mudou(); return toast('Não foi possível tocar esta música.', 'error'); }
    procurarCapa(ficha, blob);
  }
  // devolve true quando começa alguma coisa
  const proxima = (passo = 1, sozinha = false) => {
    if (!m.atual || !m.fila.length) return false;
    if (sozinha && m.repetir === 'uma') { el.currentTime = 0; el.play().catch(e => { if (e.name !== 'AbortError') mudou(); }); return true; }
    const f = m.aleatorio ? m.ordem : m.fila, vai = f.indexOf(m.atual.id) + passo;
    if (sozinha && m.repetir === 'nao' && vai >= f.length) return false;
    if (m.aleatorio && vai >= f.length && f.length > 1) {
      // outra volta, em outra ordem, sem repetir logo a que acabou de tocar
      m.ordem = embaralhar(m.fila);
      if (m.ordem[0] === m.atual.id) m.ordem.push(m.ordem.shift());
      tocar(m.ordem[0]);
      return true;
    }
    tocar(f[(vai + f.length) % f.length]);
    return true;
  };
  function tocarEmSeguida(id) {
    if (!m.atual) return tocar(id);
    if (m.atual.id === id) return;
    for (const qual of ['fila', 'ordem']) {
      const l = m[qual].filter(x => x !== id);
      l.splice(l.indexOf(m.atual.id) + 1, 0, id);
      m[qual] = l;
    }
    toast('Toca em seguida.');
  }
  const voltar = () => { if (el.currentTime > 4) el.currentTime = 0; else proxima(-1); };
  function alternar() {
    if (!m.atual) { const l = daVez(); if (l.length) tocar(l[0].id, l.map(x => x.id)); return; }
    if (!el.paused) return el.pause();
    if (m.noGrafo) audioEngine.ensureContext();
    el.play().catch(() => {});
  }
  function parar() {
    pedido++;
    el.pause();
    el.removeAttribute('src');
    el.load();
    if (m.url) URL.revokeObjectURL(m.url);
    m.url = ''; m.atual = null;
    safeRemove('dgr_musica_onde');
    mudou(); // load() cancela o aviso de pausa
  }
  el.onplay = mudou;
  // no fim da música o navegador avisa "pausou" antes de "acabou": quem decide é o segundo
  el.onpause = () => { if (!el.ended) mudou(); };
  el.onended = () => { trocando = true; if (!proxima(1, true)) mudou(); };
  el.ontimeupdate = () => { andar(); if (!el.paused && Date.now() - guardadoEm > 10000) guardarOnde(); };
  window.addEventListener('pagehide', guardarOnde);
  el.onloadedmetadata = () => andar();

  // ---------- música na chamada: vai na mesma faixa da voz, então todo aparelho ouve ----------
  let microfone = null, presa = false, vigia = null;
  // o motor de som dorme quando não há chamada; com a música passando por ele, fica acordado
  function segurar(sim) {
    const quero = !!(sim && m.noGrafo);
    if (quero === presa) return;
    presa = quero;
    if (quero) audioEngine.hold(); else audioEngine.release();
  }
  function entrarNoGrafo() {
    audioEngine.ensureContext();
    if (m.noGrafo) return;
    const c = audioEngine.ctx;
    m.noGrafo = c.createMediaElementSource(el);
    m.meu = c.createGain();
    m.meu.gain.value = m.volume;
    el.volume = 1;
    m.noGrafo.connect(m.meu).connect(audioEngine.masterGain);
    segurar(!el.paused);
  }
  function ligarMicrofoneNaMistura() {
    try { microfone?.disconnect(); } catch {}
    microfone = null;
    if (!api.mistura || !voice.localStream) return;
    microfone = audioEngine.ctx.createMediaStreamSource(voice.localStream);
    microfone.connect(m.saida);
  }
  let sala = null, outraVez = 0; // sala: a chamada em que "Tocar para a chamada" vale
  function conferir() {
    const desliga = () => { if (m.paraTodos) { m.paraTodos = false; sincronizar(); } };
    const chegou = !sala && !!voice.channelId;
    let saiu = false;
    clearTimeout(outraVez);
    if (voice.channelId) { if (sala && sala !== voice.channelId) desliga(); sala = voice.channelId; }
    else if (sala && voice.joining) outraVez = setTimeout(conferir, 1000); // se a troca de sala falhar ninguém avisa
    else if (sala && !voice.voltando) { sala = null; saiu = true; desliga(); }
    const quero = m.paraTodos && !!voice.channelId && !!m.atual && (!el.paused || trocando);
    if (quero !== api.naChamada) misturar(quero);
    if (quero && chegou) toast('A chamada vai ouvir a sua música.');
    if (saiu) avisarSistema(); // ao sair, a chamada apaga o nome da música dos controles do sistema
  }
  function misturar(sim) {
    if (sim) {
      const antes = minhaVoz();
      entrarNoGrafo();
      const c = audioEngine.ctx;
      m.saida = c.createMediaStreamDestination();
      m.paraEles = c.createGain();
      m.paraEles.gain.value = m.volumeChamada;
      m.noGrafo.connect(m.paraEles).connect(m.saida);
      api.mistura = m.saida.stream;
      api.naChamada = true;
      ligarMicrofoneNaMistura();
      trocarMinhaVoz(antes ? [antes.faixa] : []);
      vigia = setInterval(abaixarParaFalar, 180);
    } else {
      const faixa = api.mistura.getAudioTracks()[0];
      api.mistura = null;
      api.naChamada = false;
      clearInterval(vigia);
      try { m.noGrafo.disconnect(m.paraEles); m.paraEles.disconnect(); microfone?.disconnect(); } catch {}
      microfone = null;
      trocarMinhaVoz([faixa]).then(() => faixa.stop());
    }
    sincronizar();
  }
  // enquanto alguém fala, a música desce um pouco e depois volta
  function abaixarParaFalar() {
    const falando = m.abaixar && audioEngine.speaking.size > 0, t = audioEngine.ctx.currentTime;
    m.paraEles.gain.setTargetAtTime(m.volumeChamada * (falando ? 0.35 : 1), t, falando ? 0.08 : 0.5);
  }
  function mudarParaTodos(sim) {
    m.paraTodos = sim;
    conferir(); sincronizar();
    if (sim && voice.channelId) toast('A chamada vai ouvir a sua música.');
    else if (sim) toast('Entre em uma chamada: a música toca para todos lá.');
  }

  function avisarSistema() {
    const s = navigator.mediaSession;
    if (!s || voice.channelId) return; // na chamada os botões do sistema são os da ligação
    const por = (a, fn) => { try { s.setActionHandler(a, m.atual ? fn : null); } catch {} }, capa = urlDaCapa(m.atual);
    por('play', alternar); por('pause', alternar); por('nexttrack', () => proxima()); por('previoustrack', voltar);
    try {
      s.metadata = m.atual && window.MediaMetadata ? new MediaMetadata({ title: m.atual.nome, artist: m.atual.artista || 'NiteGR', artwork: [...(capa ? [{ src: capa, type: 'image/jpeg' }] : []), { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] }) : null;
      s.playbackState = !m.atual ? 'none' : el.paused ? 'paused' : 'playing';
    } catch {}
  }

  // ---------- telas ----------
  // regras das capas e do tocador no celular, onde ele fica solto em cima das abas
  const regras = document.createElement('style');
  regras.id = 'musicas-css';
  regras.textContent = `
.mus-disco { position: relative; overflow: hidden; }
.mus-disco img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.mus-disco i { position: relative; z-index: 1; }
.tocando .mus-disco:has(img) { color: #fff; }
.tocando .mus-disco:has(i) img { filter: brightness(.45); }
.mus-agora { display: flex; align-items: center; gap: 12px; min-width: 0; }
.mus-agora > div { min-width: 0; }
@media (max-width: 700px) { .mus-agora { justify-content: center; } }
html.iphone.com-musica { --barra: 62px; }
html.iphone.com-musica.em-call { --barra: 124px; }
html.iphone.com-musica:not(.em-call)[data-tela="conversa"] { --barra: 0px; }
html.iphone.com-musica.em-call[data-tela="conversa"] { --barra: 62px; }
html.iphone .tocador { position: absolute; left: 10px; right: 10px; bottom: calc(var(--abas) + 5px); z-index: 6; margin: 0; min-height: 52px; background: var(--bg3); }
html.iphone.em-call .tocador { bottom: calc(var(--abas) + 67px); }
html.iphone .tocador .ghost-icon { width: 44px; height: 44px; }
html.iphone:is([data-tela="conversa"], .teclado) .tocador { display: none; }
html.iphone .mus-vazio { border: 0; }`;
  document.head.appendChild(regras);
  const linha = (x) => `<div class="mus-linha" data-id="${x.id}"><button class="mus-tocar" data-toca="${x.id}"><span class="mus-disco">${icon('music', 16)}<i></i><i></i><i></i>${capaHtml(x)}</span><span class="mus-nome"><b data-nt>${esc(x.nome)}</b><small data-nt>${esc(x.artista || x.pasta)}</small></span><time>${x.duracao ? tempo(x.duracao) : ''}</time></button><button class="ghost-icon" data-mais="${x.id}" title="Opções" aria-label="Opções">${icon('ellipsis', 17)}</button></div>`;
  const controles = () => `<button class="ghost-icon" data-mus="aleatorio" title="Ordem aleatória">${icon('shuffle', 18)}</button>
    <button class="ghost-icon" data-mus="voltar" title="Anterior">${icon('skip-back', 20)}</button>
    <button class="mus-play" data-mus="alternar" title="Tocar">${icon('play', 22)}</button>
    <button class="ghost-icon" data-mus="proxima" title="Próxima">${icon('skip-forward', 20)}</button>
    <button class="ghost-icon" data-mus="repetir" title="Repetir">${icon('repeat', 18)}</button>`;

  async function abrir() {
    await carregar();
    if (m.janela) return;
    m.busca = '';
    const pastaSome = m.pasta && !m.lista.some(x => x.pasta === m.pasta);
    if (pastaSome) m.pasta = '';
    m.janela = openModal({
      title: 'Músicas', size: 'lg', cls: 'musicas',
      body: `<div class="mus-topo">
          <button class="btn primary" data-mus="arquivos">${icon('plus', 17)} Adicionar músicas</button>
          <button class="btn" data-mus="pasta">${icon('folder', 17)} Escolher uma pasta</button>
          <label class="mus-busca">${icon('search', 16)}<input type="search" placeholder="Buscar música" aria-label="Buscar música" autocomplete="off" /></label>
        </div>
        <div class="mus-andamento hidden" role="status"><span></span><i class="barra-atualizacao"></i></div>
        <div class="mus-pastas chips"></div>
        <div class="mus-lista" role="list"></div>
        <footer class="mus-player">
          <div class="mus-agora"><span class="mus-disco hidden"></span><div><b data-nt></b><small data-nt></small></div></div>
          <div class="mus-controles">${controles()}</div>
          <div class="mus-tempo"><time>0:00</time><input type="range" min="0" max="1000" value="0" data-mus-pos aria-label="Posição da música" /><time>0:00</time></div>
          <div class="mus-volumes">
            <label title="Meu volume">${icon('headphones', 16)}<input type="range" min="0" max="100" value="${Math.round(m.volume * 100)}" data-mus-vol aria-label="Meu volume" /></label>
            <label class="switch-row inline"><span><b>Tocar para a chamada</b></span><input type="checkbox" class="switch" data-mus-todos /></label>
          </div>
          <div class="mus-chamada">
            <label title="Volume na chamada">${icon('users', 16)}<span>Volume na chamada</span><input type="range" min="0" max="100" value="${Math.round(m.volumeChamada * 100)}" data-mus-volc aria-label="Volume na chamada" /></label>
            <label class="switch-row inline"><span>Abaixar quando alguém fala</span><input type="checkbox" class="switch" data-mus-abaixa ${m.abaixar ? 'checked' : ''} /></label>
          </div>
        </footer>`,
      onClose: () => { m.janela = null; }
    });
    const j = m.janela.el;
    j.querySelector('.mus-busca input').oninput = (e) => { const antes = m.busca; m.busca = e.target.value.trim(); if (!antes && m.busca) m.pasta = ''; desenharLista(); }; // a busca começa em todas as listas
    j.querySelector('[data-mus-abaixa]').onchange = (e) => { m.abaixar = e.target.checked; safeSet('dgr_musica_abaixa', m.abaixar ? '1' : '0'); };
    j.querySelector('[data-mus-volc]').oninput = (e) => { m.volumeChamada = e.target.value / 100; safeSet('dgr_musica_vol_call', m.volumeChamada); if (api.naChamada) abaixarParaFalar(); };
    desenharLista();
  }
  function desenharLista() {
    const j = m.janela?.el;
    if (m.pasta && !m.lista.some(x => x.pasta === m.pasta)) m.pasta = '';
    if (j) {
      // quem usa o teclado continua no mesmo botão depois do redesenho
      const foco = j.contains(document.activeElement) && document.activeElement, qual = foco && ['pasta', 'toca', 'mais'].find(k => foco.dataset[k] !== undefined);
      const pastas = [...new Set(m.lista.map(x => x.pasta))];
      j.querySelector('.mus-pastas').innerHTML = pastas.length > 1 || m.pasta ? `<button class="chip ${m.pasta ? '' : 'active'}" data-pasta="">Todas</button>${pastas.map(p => `<button class="chip ${p === m.pasta ? 'active' : ''}" data-pasta="${esc(p)}" ${p === SOLTAS ? '' : 'data-nt'}>${esc(p)}</button>`).join('')}${m.pasta && !m.busca ? `<button class="ghost-icon" data-mus="tirar-pasta" title="Tirar esta lista">${icon('trash-2', 17)}</button>` : ''}` : '';
      const l = daVez();
      j.querySelector('.mus-lista').innerHTML = l.map(linha).join('') || (m.lista.length ? '<p class="muted pad">Nada encontrado.</p>'
        : celular ? `<div class="empty mus-vazio">${icon('music', 40)}<h3>Suas músicas, dentro do app</h3><p>Escolha arquivos de música deste aparelho. Eles ficam guardados só aqui.</p><button class="btn primary" data-mus="arquivos">Escolher músicas</button></div>`
        : `<div class="empty mus-vazio">${icon('music', 40)}<h3>Arraste suas músicas para cá</h3><p>Pode soltar arquivos MP3 ou uma pasta inteira. Elas ficam guardadas só neste aparelho.</p></div>`);
      if (qual) j.querySelector(`[data-${qual}="${CSS.escape(foco.dataset[qual])}"]`)?.focus({ preventScroll: true });
    }
    if (popEl?.querySelector('.sb-musicas')) desenharNoSoundboard(popEl);
    sincronizar();
  }
  // o que está tocando, em todo lugar onde aparece
  function sincronizar() {
    mini();
    const tocando = !!m.atual && !el.paused;
    api.tocando = tocando;
    for (const raiz of [m.janela?.el, popEl, $('#tocador')].filter(Boolean)) {
      raiz.querySelectorAll('[data-id]').forEach(l => { const eu = l.dataset.id === m.atual?.id; l.classList.toggle('atual', eu); l.classList.toggle('tocando', eu && tocando); });
      raiz.querySelectorAll('[data-mus="alternar"]').forEach(b => { b.innerHTML = icon(tocando ? 'pause' : 'play', b.classList.contains('mus-play') ? 22 : 18); b.title = tocando ? 'Pausar' : 'Tocar'; });
      raiz.querySelectorAll('[data-mus="aleatorio"]').forEach(b => { b.classList.toggle('on', m.aleatorio); b.setAttribute('aria-pressed', m.aleatorio); });
      raiz.querySelectorAll('[data-mus="repetir"]').forEach(b => { b.classList.toggle('on', m.repetir !== 'nao'); b.innerHTML = icon(m.repetir === 'uma' ? 'repeat-1' : 'repeat', 18); b.title = { nao: 'Repetir desligado', todas: 'Repetindo a lista', uma: 'Repetindo esta música' }[m.repetir]; });
      raiz.querySelectorAll('[data-mus-todos]').forEach(c => { c.checked = m.paraTodos; });
    }
    const j = m.janela?.el;
    if (j) {
      j.querySelector('.mus-agora b').textContent = m.atual?.nome || '';
      j.querySelector('.mus-agora small').textContent = m.atual?.artista || m.atual?.pasta || '';
      porCapa(j.querySelector('.mus-agora .mus-disco'), m.atual);
      j.querySelector('.mus-agora .mus-disco').classList.toggle('hidden', !m.atual?.capa);
      j.querySelector('.mus-player').classList.toggle('parado', !m.atual);
      j.querySelector('.mus-chamada').classList.toggle('hidden', !m.paraTodos);
    }
    andar();
  }
  function porCapa(disco, x) {
    const u = urlDaCapa(x), img = disco.querySelector('img');
    if ((img?.src || '') === u) return;
    img?.remove();
    disco.insertAdjacentHTML('beforeend', capaHtml(x));
  }
  let mexendo = false;
  function andar() {
    const j = m.janela?.el, t = $('#tocador');
    const p = el.duration ? el.currentTime / el.duration : 0;
    t?.style.setProperty('--p', `${(p * 100).toFixed(1)}%`);
    if (!j || document.hidden) return;
    const [a, b] = j.querySelectorAll('.mus-tempo time');
    a.textContent = tempo(el.currentTime || 0);
    b.textContent = tempo(el.duration || m.atual?.duracao || 0);
    if (!mexendo) j.querySelector('[data-mus-pos]').value = Math.round(p * 1000);
  }
  // o tocador pequeno, no pé da coluna
  function mini() {
    let t = $('#tocador');
    if (celular) document.documentElement.classList.toggle('com-musica', !!m.atual);
    if (!m.atual) return t?.remove();
    if (!t) {
      t = document.createElement('div');
      t.id = 'tocador';
      t.className = 'tocador';
      t.innerHTML = `<button class="toc-nome" data-mus="abrir" title="Abrir as músicas"><span class="mus-disco">${icon('music', 15)}<i></i><i></i><i></i></span><span><b data-nt></b><small></small></span></button>
        <button class="ghost-icon" data-mus="alternar">${icon('play', 18)}</button><button class="ghost-icon" data-mus="proxima" title="Próxima">${icon('skip-forward', 17)}</button><button class="ghost-icon" data-mus="parar" title="Fechar">${icon('x', 16)}</button>`;
      if (celular) $('#app').appendChild(t); else $('#me-bar').before(t); // no celular as abas cobrem o pé da coluna
    }
    porCapa(t.querySelector('.mus-disco'), m.atual);
    t.classList.toggle('tocando', !el.paused);
    t.querySelector('b').textContent = m.atual.nome;
    t.querySelector('small').textContent = traduzir(api.naChamada ? 'Tocando para a chamada' : el.paused ? 'Pausada' : 'Tocando para você');
  }

  // a aba de músicas dentro do soundboard: tocar daqui é para a sala ouvir
  async function desenharNoSoundboard(pop) {
    await carregar();
    const alvo = pop.querySelector('.sb-musicas');
    if (!alvo) return;
    alvo.innerHTML = `${m.lista.map(linha).join('') || `<p class="muted small">${celular ? 'Toque em Adicionar para escolher suas músicas.' : 'Arraste arquivos MP3 ou uma pasta para cá.'}</p>`}`;
    sincronizar();
  }

  // ---------- cliques e arrastar ----------
  const FAZER = {
    abrir, alternar, voltar, parar, proxima: () => proxima(), arquivos: () => escolher(false), pasta: () => escolher(true),
    aleatorio: () => { m.aleatorio = !m.aleatorio; safeSet('dgr_musica_aleatorio', m.aleatorio ? '1' : '0'); if (m.aleatorio && m.atual) m.ordem = embaralhar(m.fila, m.atual.id); sincronizar(); },
    repetir: () => { m.repetir = { nao: 'todas', todas: 'uma', uma: 'nao' }[m.repetir]; safeSet('dgr_musica_repetir', m.repetir); sincronizar(); },
    'tirar-pasta': async () => { const p = m.pasta, ids = m.lista.filter(x => x.pasta === p).map(x => x.id); if (await confirmDialog('Tirar esta lista', `${ids.length === 1 ? `Tirar "${p}" e a música dela?` : `Tirar "${p}" e as ${ids.length} músicas dela?`} Os arquivos originais não mudam.`, { ok: 'Tirar', danger: true })) { m.pasta = ''; tirar(ids); } }
  };
  function menuDeListas(x, r) {
    // "veio" guarda a pasta de origem: importar a mesma pasta de novo não duplica a música
    const levar = async (pasta) => { if (pasta && pasta !== x.pasta && await mudarFicha(x, { pasta, veio: x.veio || x.pasta })) { ordenar(m.lista); desenharLista(); } };
    const outras = [...new Set(m.lista.map(i => i.pasta))].filter(p => p !== x.pasta);
    openMenu(r.right - 220, r.bottom + 4, [
      ...outras.map(p => ({ label: p, icon: 'folder', fn: () => levar(p) })), outras.length && '-',
      { label: 'Nova lista', icon: 'plus', fn: async () => levar(await promptDialog('Nova lista', { label: 'Nome da lista', maxlength: 80 })) }
    ]);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mus], [data-toca], [data-mais], [data-pasta]');
    if (!b || !b.closest('.musicas, .sb-pop, #tocador')) return;
    if (b.dataset.mus) { if (b.closest('.sb-pop') && b.dataset.mus === 'abrir') closePop(); return FAZER[b.dataset.mus]?.(); }
    if (b.dataset.pasta !== undefined) { m.pasta = b.dataset.pasta; return desenharLista(); }
    if (b.dataset.toca) {
      if (m.atual?.id === b.dataset.toca) return alternar();
      if (b.closest('.sb-pop') && !m.paraTodos) mudarParaTodos(true);
      return tocar(b.dataset.toca, (b.closest('.sb-pop') ? m.lista : daVez()).map(x => x.id));
    }
    const x = m.lista.find(i => i.id === b.dataset.mais), r = b.getBoundingClientRect();
    openMenu(r.right - 220, r.bottom + 4, [
      { label: 'Tocar agora', icon: 'play', fn: () => tocar(x.id, daVez().map(i => i.id)) },
      m.atual?.id !== x.id && { label: 'Tocar em seguida', icon: 'skip-forward', fn: () => tocarEmSeguida(x.id) },
      { label: 'Mudar de lista', icon: 'folder', fn: () => menuDeListas(x, r) },
      { label: 'Mudar nome', icon: 'pencil', fn: async () => {
        const nome = await promptDialog('Mudar nome', { label: 'Nome da música', value: x.nome, maxlength: 120 });
        if (nome && nome !== x.nome && await mudarFicha(x, { nome })) { ordenar(m.lista); desenharLista(); avisarSistema(); }
      } },
      x.tamanho <= MAX_SOM_MB * 1048576 && { label: 'Salvar nos meus sons', icon: 'sticker', fn: async () => { const f = await noBanco('readonly', (_, a) => a.get(x.id)); if (f) guardarMeuSom(new File([f], `${x.nome}.${extensao(x.arquivo)}`), r); } },
      '-', { label: 'Tirar da lista', icon: 'trash-2', danger: true, fn: () => tirar([x.id]) }
    ]);
  });
  document.addEventListener('input', (e) => {
    const d = e.target.dataset;
    if (d?.musPos !== undefined) { mexendo = true; if (el.duration) el.currentTime = e.target.value / 1000 * el.duration; }
    if (d?.musVol !== undefined) { m.volume = e.target.value / 100; safeSet('dgr_musica_vol', m.volume); if (m.meu) m.meu.gain.value = m.volume; else el.volume = m.volume; }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'v-spk') saida(); // o próprio campo já guardou a escolha
    if (e.target.dataset?.musPos !== undefined) mexendo = false;
    if (e.target.dataset?.musTodos !== undefined) mudarParaTodos(e.target.checked);
  });

  // Soltar um arquivo fora da conversa abria o arquivo no lugar do app. Agora música vira música e o resto é ignorado.
  const naConversa = (e) => !m.janela && !!e.target.closest?.('#view-chat, #composer, .modal, .popover:not(.sb-pop)');
  document.addEventListener('dragover', (e) => {
    if (naConversa(e) || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    document.documentElement.classList.add('soltando-musica');
  });
  const fimDoArrasto = () => document.documentElement.classList.remove('soltando-musica');
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) fimDoArrasto(); });
  document.addEventListener('drop', async (e) => {
    fimDoArrasto();
    if (naConversa(e) || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (!S.ready) return;
    const entradas = Array.from(e.dataTransfer.items || []).map(i => i.webkitGetAsEntry?.()).filter(Boolean), soltos = Array.from(e.dataTransfer.files);
    const lista = entradas.length ? await lerArrastado(entradas) : soltos.map(file => ({ file, pasta: '' }));
    if (!m.janela && !popEl?.querySelector('.sb-musicas')) await abrir();
    importar(lista);
  });

  const api = window.niteMusica = { mistura: null, naChamada: false, tocando: false, abrir, conferir, noSoundboard: desenharNoSoundboard, importar,
    microfoneMudou: () => { if (api.naChamada) ligarMicrofoneNaMistura(); } };

  // ---------- continuar de onde parou: volta pausada, na mesma posição ----------
  async function continuar({ id, t }) {
    const vez = pedido, livre = () => !m.atual && vez === pedido;
    await carregar();
    const ficha = m.lista.find(x => x.id === id), blob = ficha && await noBanco('readonly', (f, a) => a.get(id)).catch(() => null);
    if (!livre()) return;
    if (!blob) return safeRemove('dgr_musica_onde');
    m.atual = ficha;
    m.fila = m.lista.filter(x => x.pasta === ficha.pasta).map(x => x.id);
    m.ordem = embaralhar(m.fila, id);
    m.url = URL.createObjectURL(blob);
    el.addEventListener('loadedmetadata', () => { if (m.atual === ficha && t > 0 && t < el.duration) el.currentTime = t; }, { once: true });
    el.src = m.url;
    sincronizar();
  }
  const onde = safeJson('dgr_musica_onde', null);
  if (onde?.id) { const espera = setInterval(() => { if (!S.ready) return; clearInterval(espera); continuar(onde); }, 300); }
})();
