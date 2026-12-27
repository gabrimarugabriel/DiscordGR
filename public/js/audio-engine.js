// Motor de áudio do NiteGR: volume por pessoa, equalizador, áudio 3D/8D,
// detecção de fala, áudio separado para transmissões de tela e sons sintetizados.
// Rede de segurança: este arquivo já foi carregado antes do core.js em versões antigas.
// Se safeGet ainda não existir, usa um equivalente local para não quebrar o boot.
if (typeof safeGet !== 'function') {
  window.safeGet = function (key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch { return fallback; }
  };
}
// iPhone e iPad: com a tela apagada o AudioContext para, mas um <audio> comum continua tocando.
// Lá a voz sai pelo elemento sempre que ninguém mexeu em volume, equalizador ou áudio 3D.
const SOM_DIRETO = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) || safeGet('dgr_som_direto') === '1';
class NiteGRAudioEngine {
  constructor() {
    this.eqOn = false;
    this.speaking = new Set();
    this.onStateChange = null;    // avisa quando o navegador bloqueia ou libera o som
    this.ctx = null;
    this.masterGain = null;
    this.eqFilters = [];
    this.masterVolume = Number(safeGet('dgr_master_vol') || 1);
    this.deafened = false;
    this.tocando = new Map();
    this.spatialMode = 'stereo';
    this.peerNodes = new Map();   // socketId -> nó de voz
    this.streamNodes = new Map(); // socketId -> nó de áudio da transmissão de tela
    this.radarPositions = new Map();
    this.local = null;            // analisador do próprio microfone
    this.orbitAngle = 0;
    this.onSpeakingChange = null;
    this.lastSpeaking = '';
    this.timer = null;            // só roda com alguém para medir
    this.idleTimer = null;
    this.holds = 0;               // teste de microfone usando o contexto
    this.ringOn = safeGet('dgr_som') !== '0';
    this.callOn = safeGet('dgr_som_call') !== '0';
    this.alertVolume = Math.min(1, Math.max(0, Number(safeGet('dgr_som_vol') || 1)));
    this.sonsVolume = Math.min(1, Math.max(0, Number(safeGet('dgr_sons_vol', '0.8')))); // soundboard
    this.onFalandoMudo = null;    // a pessoa está falando com o microfone mudo
    this.janela = null;           // {de, fala}: quanto falou no mudo nos últimos 2 s
  }

  // Liga o medidor só enquanto existe voz, e deixa a placa de som dormir quando não há nada tocando.
  refreshActivity() {
    const active = this.peerNodes.size > 0 || !!this.local;
    if (active && !this.timer) this.timer = setInterval(() => this.tick(), 70);
    if (!active && this.timer) { clearInterval(this.timer); this.timer = null; this.tick(); }
    this.sleepWhenIdle();
  }
  sleepWhenIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.ctx?.state === 'running' && !this.peerNodes.size && !this.streamNodes.size && !this.local && !this.holds) this.ctx.suspend().catch(() => {});
    }, 6000);
  }
  hold() { this.holds++; this.ensureContext(); }
  release() { this.holds = Math.max(0, this.holds - 1); this.sleepWhenIdle(); }

  // O som das chamadas está entrando nesta faixa? O navegador tira da captura o que o NiteGR toca,
  // mas programas como FxSound ou Voicemeeter recebem esse som e tocam de novo em nome deles.
  // Toca meio segundo de um tom agudo e bem baixo na mesma saída das vozes e procura por ele.
  async hearsItself(track) {
    this.hold();
    const c = this.ctx, wait = (ms) => new Promise(r => setTimeout(r, ms));
    if (c.state !== 'running') await c.resume().catch(() => {});
    const an = c.createAnalyser(), src = c.createMediaStreamSource(new MediaStream([track]));
    const osc = c.createOscillator(), gain = c.createGain();
    an.fftSize = 4096; an.smoothingTimeConstant = 0;
    osc.frequency.value = 18500; gain.gain.value = 0;
    src.connect(an); osc.connect(gain).connect(c.destination);
    const bins = new Float32Array(an.frequencyBinCount), at = Math.round(18500 * an.fftSize / c.sampleRate);
    const level = async () => {
      const v = [];
      for (let i = 0; i < 6; i++) { await wait(50); an.getFloatFrequencyData(bins); v.push(Math.max(-140, bins[at - 1], bins[at], bins[at + 1])); }
      return v.sort((x, y) => x - y)[3];
    };
    try {
      osc.start();
      await wait(120);
      const before = await level();
      gain.gain.setTargetAtTime(0.015, c.currentTime, 0.02);
      await wait(350); // tempo de o outro programa repetir o som
      const during = await level();
      return during > -95 && during - before > 12;
    } catch { return false; } finally {
      gain.gain.setTargetAtTime(0, c.currentTime, 0.02);
      setTimeout(() => { try { osc.stop(); osc.disconnect(); gain.disconnect(); src.disconnect(); } catch {} this.release(); }, 150);
    }
  }

  setAlerts({ ring, call, volume } = {}) {
    if (ring !== undefined) { this.ringOn = !!ring; safeSet('dgr_som', ring ? '1' : '0'); }
    if (call !== undefined) { this.callOn = !!call; safeSet('dgr_som_call', call ? '1' : '0'); }
    if (volume !== undefined) { this.alertVolume = Math.min(1, Math.max(0, volume)); safeSet('dgr_som_vol', this.alertVolume); }
  }

  ensureContext() {
    if (!this.ctx) {
      // 48 kHz é o formato em que a voz viaja: sem conversão no caminho. No iPhone quem decide é o sistema.
      const Ctx = window.AudioContext || window.webkitAudioContext;
      try { this.ctx = new Ctx(SOM_DIRETO ? undefined : { latencyHint: 'interactive', sampleRate: 48000 }); } catch { this.ctx = new Ctx(); }
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.deafened ? 0 : this.masterVolume;
      const freqs = [60, 230, 910, 3600, 14000];
      this.eqFilters = freqs.map((f, i) => {
        const filter = this.ctx.createBiquadFilter();
        filter.type = i === 0 ? 'lowshelf' : i === freqs.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = f;
        filter.Q.value = 1;
        filter.gain.value = 0;
        return filter;
      });
      for (let i = 0; i < this.eqFilters.length - 1; i++) this.eqFilters[i].connect(this.eqFilters[i + 1]);
      this.eqFilters[this.eqFilters.length - 1].connect(this.masterGain);
      // segura os picos quando muita coisa toca junta: som alto não vira chiado
      const teto = this.ctx.createDynamicsCompressor(), volta = this.ctx.createGain();
      teto.threshold.value = -3; teto.knee.value = 0; teto.ratio.value = 20; teto.attack.value = 0.003; teto.release.value = 0.12;
      volta.gain.value = 0.82; // o navegador compensa a mais; isto devolve o volume de antes
      this.masterGain.connect(teto).connect(volta).connect(this.ctx.destination);
      // ligação chegando e o clique do mudo tocam mesmo com o áudio desativado
      this.avisos = this.ctx.createGain();
      this.avisos.gain.value = this.masterVolume;
      this.avisos.connect(teto);
      // as vozes entram por aqui, cada uma já nivelada
      this.vozes = this.ctx.createGain();
      this.vozes.connect(this.eqFilters[0]);
      this.nivelado = safeGet('dgr_nivelar') !== '0';
      this.ctx.onstatechange = () => this.onStateChange?.();
      this.eqOn = safeGet('dgr_eq_on') === '1';
      if (this.eqOn) {
        const bands = safeArray('dgr_eq', [0, 0, 0, 0, 0]);
        this.eqFilters.forEach((f, i) => { f.gain.value = bands[i] || 0; });
      }
      const speaker = safeGet('dgr_speaker');
      if (speaker && typeof this.ctx.setSinkId === 'function') this.ctx.setSinkId(speaker).catch(() => {});
    }
    // no iPhone existe também "interrupted": outra ligação ou a Siri tomou o som
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    this.sleepWhenIdle();
  }
  // Volta a tocar depois de um bloqueio do navegador, de outra ligação ou de a tela apagar.
  wake() {
    if (!this.ctx || (!this.peerNodes.size && !this.streamNodes.size && !this.local)) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    for (const n of [...this.peerNodes.values(), ...this.streamNodes.values()]) if (n.keep.paused) n.keep.play().catch(() => {});
  }

  async setOutputDevice(deviceId) {
    this.ensureContext();
    if (typeof this.ctx.setSinkId === 'function') await this.ctx.setSinkId(deviceId || '').catch(console.warn);
    for (const el of this.tocando.values()) el.setSinkId?.(deviceId || '').catch(() => {});
  }

  applyMaster() {
    if (this.masterGain) this.masterGain.gain.value = this.deafened ? 0 : this.masterVolume;
    if (this.avisos) this.avisos.gain.value = this.masterVolume;
    for (const [quem, el] of this.tocando) { el.muted = this.deafened; el.volume = this.volumeDoSom(quem); }
    this.updatePanners();
  }
  setMasterVolume(v) { this.masterVolume = v; safeSet('dgr_master_vol', v); this.applyMaster(); }
  setSonsVolume(v) { this.sonsVolume = v; safeSet('dgr_sons_vol', v); this.applyMaster(); }
  // o som da soundboard segue também o volume que dei para a pessoa
  volumeDoSom(quem) { return Math.min(1, this.masterVolume * this.sonsVolume * (quem ? this.peerVolume(quem) : 1)); }
  setDeafened(d) { this.deafened = d; this.applyMaster(); }

  setEqualizer(enabled, bands) {
    this.ensureContext();
    this.eqFilters.forEach((f, i) => { f.gain.value = enabled ? (bands[i] || 0) : 0; });
    this.eqOn = !!enabled;
    this.updatePanners();
  }

  setNivelar(ligado) {
    safeSet('dgr_nivelar', ligado ? '1' : '0');
    this.nivelado = !!ligado;
    for (const n of this.peerNodes.values()) this.nivelar(n);
  }
  // quem fala baixo sobe e quem grita desce, um de cada vez: um grito não abaixa a voz dos outros
  nivelar(n) {
    n.analyser.disconnect(); n.nivelador.disconnect(); n.folga.disconnect();
    if (this.nivelado) n.analyser.connect(n.nivelador).connect(n.folga).connect(n.gain);
    else n.analyser.connect(n.gain);
  }

  setSpatialMode(mode) { this.spatialMode = mode; this.updatePanners(); }
  setRadarPosition(uid, x, y) { this.radarPositions.set(uid, { x, y }); this.updatePanners(); }

  // Workaround do Chromium: o stream WebRTC só "toca" no AudioContext se estiver ligado a um elemento
  keepAlive(stream) {
    const el = new Audio();
    el.playsInline = true;
    el.muted = true;
    el.srcObject = stream;
    el.play().catch(() => {});
    return el;
  }

  attachRemoteStream(socketId, uid, stream) {
    this.ensureContext();
    this.detachVoice(socketId); // o som da transmissão da mesma pessoa continua
    const source = this.ctx.createMediaStreamSource(stream);
    const gain = this.ctx.createGain();
    const volume = this.peerVolume(uid);
    gain.gain.value = volume;
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 2048;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    // o medidor vem antes do volume: baixar alguém não apaga o aviso de que a pessoa está falando
    source.connect(analyser);
    const nivelador = this.ctx.createDynamicsCompressor(), folga = this.ctx.createGain();
    nivelador.threshold.value = -26; nivelador.knee.value = 18; nivelador.ratio.value = 3; nivelador.attack.value = 0.006; nivelador.release.value = 0.22;
    folga.gain.value = 0.55; // o navegador sobe tudo junto; isto evita subir também o chiado de fundo
    if (!this.radarPositions.has(uid)) {
      const a = this.peerNodes.size * 1.2 - 0.6;
      this.radarPositions.set(uid, { x: Math.sin(a) * 0.6, y: -Math.cos(a) * 0.6 });
    }
    const n = { source, gain, analyser, nivelador, folga, panner, uid, keep: this.keepAlive(stream), buf: new Float32Array(2048), muted: false, volume };
    this.peerNodes.set(socketId, n);
    this.nivelar(n);
    this.updatePanners();
    this.refreshActivity();
  }

  // Áudio da transmissão de tela fica num canal separado da voz,
  // com volume próprio (dá para mutar só a transmissão).
  attachStreamAudio(socketId, stream) {
    this.ensureContext();
    this.detachStreamAudio(socketId);
    const source = this.ctx.createMediaStreamSource(stream);
    const gain = this.ctx.createGain();
    const volume = Number(safeGet('dgr_stream_vol') || 0.8);
    const muted = safeGet('dgr_stream_muted') === '1';
    gain.gain.value = muted ? 0 : volume;
    source.connect(gain);
    gain.connect(this.masterGain);
    this.streamNodes.set(socketId, { source, gain, keep: this.keepAlive(stream), volume, muted });
    this.refreshActivity();
  }
  setStreamVolume(socketId, v, guardar = true) {
    const n = this.streamNodes.get(socketId);
    if (n) { n.volume = v; if (!n.muted) n.gain.gain.value = v; }
    if (guardar) safeSet('dgr_stream_vol', v);
  }
  setStreamMuted(socketId, muted) {
    const n = this.streamNodes.get(socketId);
    if (!n) return;
    n.muted = muted;
    n.gain.gain.value = muted ? 0 : (n.volume ?? Number(safeGet('dgr_stream_vol') || 0.8));
  }
  // som personalizado (itens criados no painel ADM)
  // quem: de quem é o som. Cada pessoa toca um por vez, e dá para parar o de uma só.
  playUrl(url, quem = '') {
    if (this.deafened) return;
    this.pararSom(quem);
    const el = new Audio();
    el.crossOrigin = 'anonymous'; // antes do src: depois dele já não vale para este pedido
    el.src = url;
    el.volume = this.volumeDoSom(quem);
    const saida = safeGet('dgr_speaker');
    if (saida && el.setSinkId) el.setSinkId(saida).catch(() => {});
    this.tocando.set(quem, el);
    el.onended = el.onerror = () => { if (this.tocando.get(quem) === el) this.tocando.delete(quem); };
    el.play().catch(() => {});
  }
  pararSom(quem) {
    for (const [k, el] of this.tocando) if (quem === undefined || k === quem) { el.pause(); this.tocando.delete(k); }
  }
  detachStreamAudio(socketId) {
    const n = this.streamNodes.get(socketId);
    if (!n) return;
    try { n.source.disconnect(); n.gain.disconnect(); n.keep.srcObject = null; } catch {}
    this.streamNodes.delete(socketId);
    this.refreshActivity();
  }

  peerVolume(uid) {
    const v = Number(safeGet(`dgr_vol_${uid}`, '1'));
    return v >= 0 && v <= 2 ? v : 1;
  }

  attachLocal(stream, uid) {
    this.ensureContext();
    this.detachLocal();
    // mede uma cópia que nunca vai para ninguém: assim dá para avisar quem fala com o microfone mudo
    const faixa = stream.getAudioTracks()[0], medida = !SOM_DIRETO && faixa?.readyState === 'live' ? faixa.clone() : null;
    if (medida) medida.enabled = true;
    const source = this.ctx.createMediaStreamSource(medida ? new MediaStream([medida]) : stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 2048;
    // O analisador só recebe amostras se fizer parte do grafo que chega ao destino.
    // Este ganho zero mantém ele ativo sem devolver o microfone para a saída (sem eco).
    const silent = this.ctx.createGain();
    silent.gain.value = 0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(this.ctx.destination);
    this.local = { source, analyser, silent, medida, uid, buf: new Float32Array(2048) };
    this.refreshActivity();
  }
  detachLocal() {
    if (this.local) {
      this.local.medida?.stop(); // sem isto o microfone continuaria aberto
      try { this.local.source.disconnect(); this.local.analyser.disconnect(); this.local.silent.disconnect(); } catch {}
      this.local = null;
      this.refreshActivity();
    }
  }

  setPeerVolume(uid, v) {
    safeSet(`dgr_vol_${uid}`, v);
    const som = this.tocando.get(uid);
    if (som) som.volume = this.volumeDoSom(uid);
    for (const n of this.peerNodes.values()) {
      if (n.uid !== uid) continue;
      n.volume = v;
      if (!n.muted) n.gain.gain.value = v;
    }
    this.updatePanners();
  }
  setPeerMuted(uid, muted) {
    for (const n of this.peerNodes.values()) {
      if (n.uid !== uid) continue;
      n.muted = muted;
      n.gain.gain.value = muted ? 0 : n.volume;
    }
    this.updatePanners();
  }

  detachPeer(socketId) {
    this.detachVoice(socketId);
    this.detachStreamAudio(socketId);
  }
  detachVoice(socketId) {
    const n = this.peerNodes.get(socketId);
    if (n) {
      try {
        n.source.disconnect(); n.gain.disconnect(); n.analyser.disconnect();
        n.nivelador.disconnect(); n.folga.disconnect(); n.panner.disconnect(); n.keep.srcObject = null;
      } catch {}
      this.peerNodes.delete(socketId);
      this.refreshActivity();
    }
  }

  updatePanners() {
    for (const n of this.peerNodes.values()) {
      const p = n.panner;
      // o áudio 3D (HRTF) custa processador por pessoa: no estéreo a voz nem passa por ele
      const spatial = this.spatialMode !== 'stereo';
      const direct = SOM_DIRETO && !spatial && !this.eqOn && n.volume === 1 && this.masterVolume === 1;
      if (n.spatial !== spatial || n.direct !== direct) {
        n.spatial = spatial;
        n.direct = direct;
        try { n.gain.disconnect(); p.disconnect(); } catch {}
        if (spatial) { n.gain.connect(p); p.connect(this.vozes); }
        else if (direct) n.gain.connect(this.silence());
        else n.gain.connect(this.vozes);
      }
      const quiet = !direct || n.muted || this.deafened;
      if (n.keep.muted !== quiet) { n.keep.muted = quiet; if (!quiet) n.keep.play().catch(() => {}); }
      if (this.spatialMode === '3d') {
        const pos = this.radarPositions.get(n.uid) || { x: 0, y: -0.5 };
        p.positionX.value = pos.x * 4; p.positionY.value = 0; p.positionZ.value = pos.y * 4;
      }
    }
  }

  // ligado ao destino só para o medidor continuar recebendo som; não toca nada
  silence() {
    if (!this.mudo) { this.mudo = this.ctx.createGain(); this.mudo.gain.value = 0; this.mudo.connect(this.ctx.destination); }
    return this.mudo;
  }

  // Está falando? Compara com o barulho de fundo de cada um e segura 350 ms, para não piscar entre as palavras.
  isTalking(n) {
    const lv = this.level(n.analyser, n.buf), t = Date.now();
    n.floor = Math.min(0.02, lv < (n.floor ?? 0.004) ? (n.floor ?? 0.004) * 0.9 + lv * 0.1 : (n.floor ?? 0.004) * 1.004);
    if (lv > Math.max(0.012, n.floor * 2.5)) n.until = t + 350;
    return t < (n.until || 0);
  }

  level(analyser, buf) {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    return Math.sqrt(sum / buf.length);
  }

  tick() {
    if (!this.ctx) return;
    if (this.spatialMode === '8d') {
      this.orbitAngle += 0.05;
      let off = 0;
      for (const n of this.peerNodes.values()) {
        const a = this.orbitAngle + off;
        n.panner.positionX.value = Math.sin(a) * 3;
        n.panner.positionY.value = Math.sin(a * 0.5) * 0.4;
        n.panner.positionZ.value = -Math.cos(a) * 3;
        off += 1.6;
      }
    }
    // escondido só mede se houver música na chamada, que abaixa quando alguém fala
    if (!this.onSpeakingChange || (document.hidden && !window.niteMusica?.naChamada)) return;
    const speaking = new Set();
    for (const n of this.peerNodes.values()) if (!n.muted && this.isTalking(n)) speaking.add(n.uid);
    const euFalo = !!this.local && this.isTalking(this.local);
    if (euFalo && this.localEnabled !== false) speaking.add(this.local.uid);
    this.conferirMudo(euFalo);
    const key = Array.from(speaking).sort().join(',');
    this.speaking = speaking;
    if (document.hidden) return; // nada para redesenhar
    // de tempo em tempo repete o aviso: a lista pode ter sido redesenhada no meio da fala
    this.ticks = (this.ticks || 0) + 1;
    if (key !== this.lastSpeaking || (key && this.ticks % 6 === 0)) { this.lastSpeaking = key; this.onSpeakingChange(speaking); }
  }

  // cerca de 1 s de fala dentro de 2 s com o microfone mudo: avisa
  conferirMudo(falando) {
    const vale = this.local?.medida && voice.muted && !voice.deafened && !voice.ptt && voice.channelId && !document.hidden, t = Date.now();
    if (!vale) { this.janela = null; return; }
    if (!this.janela || t - this.janela.de > 2000) this.janela = { de: t, fala: 0 };
    if (!falando || (this.janela.fala += 70) < 1000) return;
    this.janela = null;
    this.onFalandoMudo?.();
  }

  // Sons sintetizados (sem arquivos externos)
  playTone(type) {
    const alert = type === 'message' || type === 'mention' || type === 'ligacao', call = ['join', 'leave', 'mute', 'chamando'].includes(type);
    if ((alert && !this.ringOn) || (call && !this.callOn)) return;
    this.ensureContext();
    // o som ainda não foi liberado: um aviso de agora há pouco espera, um velho não toca mais
    if (this.ctx.state !== 'running') {
      const pedido = Date.now();
      this.ctx.resume().then(() => { if (this.ctx.state === 'running' && Date.now() - pedido < 1500) this.playTone(type); }).catch(() => {});
      return;
    }
    const c = this.ctx, now = c.currentTime;
    const env = (g, peak, dur) => { g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(peak, now + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + dur); };
    const osc = (freq, kind = 'sine') => { const o = c.createOscillator(); o.type = kind; o.frequency.setValueAtTime(freq, now); return o; };
    const out = c.createGain();
    if (alert || call) {
      const vol = c.createGain();
      vol.gain.value = this.alertVolume;
      out.connect(vol);
      vol.connect(type === 'ligacao' || type === 'mute' ? this.avisos : this.masterGain);
    } else out.connect(this.masterGain);
    const play = (o, dur) => { o.connect(out); o.start(now); o.stop(now + dur + 0.02); };

    switch (type) {
      case 'join': { const o = osc(520); o.frequency.exponentialRampToValueAtTime(780, now + 0.12); env(out, 0.12, 0.25); play(o, 0.25); break; }
      case 'leave': { const o = osc(620); o.frequency.exponentialRampToValueAtTime(360, now + 0.15); env(out, 0.12, 0.25); play(o, 0.25); break; }
      case 'message': { const o = osc(1046, 'triangle'); env(out, 0.06, 0.12); play(o, 0.12); break; }
      case 'mention': { const a = osc(880, 'triangle'), b = osc(1318, 'triangle'); b.frequency.setValueAtTime(0, now); b.frequency.setValueAtTime(1318, now + 0.09); env(out, 0.09, 0.3); play(a, 0.3); play(b, 0.3); break; }
      case 'mute': { const o = osc(440, 'triangle'); env(out, 0.08, 0.1); play(o, 0.1); break; }
      case 'chamando': { const o = osc(425); env(out, 0.05, 1); play(o, 1); break; }
      case 'ligacao': {
        [0, 0.18, 0.36, 0.8, 0.98, 1.16].forEach((t, i) => {
          const o = c.createOscillator(), g = c.createGain(), em = now + t;
          o.type = 'triangle'; o.frequency.value = [523, 659, 784][i % 3];
          g.gain.setValueAtTime(0.0001, em); g.gain.exponentialRampToValueAtTime(0.16, em + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, em + 0.3);
          o.connect(g); g.connect(out); o.start(em); o.stop(em + 0.32);
        });
        break;
      }
      case 'sininho': { [1046, 1318, 1568].forEach((f, i) => { const o = osc(f, 'sine'); const g = c.createGain(); g.connect(this.masterGain); g.gain.setValueAtTime(0.0001, now + i * 0.07); g.gain.exponentialRampToValueAtTime(0.1, now + i * 0.07 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.07 + 0.6); o.connect(g); o.start(now + i * 0.07); o.stop(now + i * 0.07 + 0.62); }); break; }
    }
  }
}

window.audioEngine = new NiteGRAudioEngine();
