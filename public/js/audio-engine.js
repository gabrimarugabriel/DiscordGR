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
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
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
      this.masterGain.connect(this.ctx.destination);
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
  }

  applyMaster() {
    if (this.masterGain) this.masterGain.gain.value = this.deafened ? 0 : this.masterVolume;
    this.updatePanners();
  }
  setMasterVolume(v) { this.masterVolume = v; safeSet('dgr_master_vol', v); this.applyMaster(); }
  setDeafened(d) { this.deafened = d; this.applyMaster(); }

  setEqualizer(enabled, bands) {
    this.ensureContext();
    this.eqFilters.forEach((f, i) => { f.gain.value = enabled ? (bands[i] || 0) : 0; });
    this.eqOn = !!enabled;
    this.updatePanners();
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
    analyser.connect(gain);
    if (!this.radarPositions.has(uid)) {
      const a = this.peerNodes.size * 1.2 - 0.6;
      this.radarPositions.set(uid, { x: Math.sin(a) * 0.6, y: -Math.cos(a) * 0.6 });
    }
    this.peerNodes.set(socketId, { source, gain, analyser, panner, uid, keep: this.keepAlive(stream), buf: new Float32Array(2048), muted: false, volume });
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
  setStreamVolume(socketId, v) {
    const n = this.streamNodes.get(socketId);
    if (n) { n.volume = v; if (!n.muted) n.gain.gain.value = v; }
    safeSet('dgr_stream_vol', v);
  }
  setStreamMuted(socketId, muted) {
    const n = this.streamNodes.get(socketId);
    if (!n) return;
    n.muted = muted;
    n.gain.gain.value = muted ? 0 : (n.volume ?? Number(safeGet('dgr_stream_vol') || 0.8));
  }
  // som personalizado (itens criados no painel ADM)
  playUrl(url) {
    if (this.deafened) return;
    const el = new Audio();
    el.crossOrigin = 'anonymous'; // antes do src: depois dele já não vale para este pedido
    el.src = url;
    el.volume = Math.min(1, this.masterVolume * 0.8);
    el.play().catch(() => {});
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
    const source = this.ctx.createMediaStreamSource(stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 2048;
    // O analisador só recebe amostras se fizer parte do grafo que chega ao destino.
    // Este ganho zero mantém ele ativo sem devolver o microfone para a saída (sem eco).
    const silent = this.ctx.createGain();
    silent.gain.value = 0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(this.ctx.destination);
    this.local = { source, analyser, silent, uid, buf: new Float32Array(2048) };
    this.refreshActivity();
  }
  detachLocal() {
    if (this.local) {
      try { this.local.source.disconnect(); this.local.analyser.disconnect(); this.local.silent.disconnect(); } catch {}
      this.local = null;
      this.refreshActivity();
    }
  }

  setPeerVolume(uid, v) {
    safeSet(`dgr_vol_${uid}`, v);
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
        n.panner.disconnect(); n.keep.srcObject = null;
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
        if (spatial) { n.gain.connect(p); p.connect(this.eqFilters[0]); }
        else if (direct) n.gain.connect(this.silence());
        else n.gain.connect(this.eqFilters[0]);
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
    if (!this.onSpeakingChange || document.hidden) return;
    const speaking = new Set();
    for (const n of this.peerNodes.values()) if (!n.muted && this.isTalking(n)) speaking.add(n.uid);
    if (this.local && this.localEnabled !== false && this.isTalking(this.local)) speaking.add(this.local.uid);
    const key = Array.from(speaking).sort().join(',');
    this.speaking = speaking;
    // de tempo em tempo repete o aviso: a lista pode ter sido redesenhada no meio da fala
    this.ticks = (this.ticks || 0) + 1;
    if (key !== this.lastSpeaking || (key && this.ticks % 6 === 0)) { this.lastSpeaking = key; this.onSpeakingChange(speaking); }
  }

  // Sons sintetizados (sem arquivos externos)
  playTone(type) {
    const alert = type === 'message' || type === 'mention' || type === 'ligacao', call = ['join', 'leave', 'mute', 'chamando'].includes(type);
    if ((alert && !this.ringOn) || (call && !this.callOn)) return;
    this.ensureContext();
    const c = this.ctx, now = c.currentTime;
    const env = (g, peak, dur) => { g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(peak, now + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + dur); };
    const osc = (freq, kind = 'sine') => { const o = c.createOscillator(); o.type = kind; o.frequency.setValueAtTime(freq, now); return o; };
    const out = c.createGain();
    if (alert || call) {
      const vol = c.createGain();
      vol.gain.value = this.alertVolume;
      out.connect(vol);
      vol.connect(this.masterGain);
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
      case 'sound-laser': { const o = osc(1400, 'sawtooth'); o.frequency.exponentialRampToValueAtTime(120, now + 0.35); env(out, 0.18, 0.38); play(o, 0.38); break; }
      case 'sound-alarm': { const o = osc(750, 'square'); o.frequency.setValueAtTime(980, now + 0.15); o.frequency.setValueAtTime(750, now + 0.3); o.frequency.setValueAtTime(980, now + 0.45); env(out, 0.1, 0.6); play(o, 0.6); break; }
      case 'sound-laugh': { const o = osc(500, 'triangle'); [500, 420, 480, 380, 440, 360].forEach((f, i) => o.frequency.setValueAtTime(f, now + i * 0.08)); env(out, 0.2, 0.5); play(o, 0.5); break; }
      case 'sound-drum': {
        [0, 0.16, 0.32].forEach((t, i) => {
          const g = c.createGain(); g.connect(this.masterGain);
          if (i < 2) { const o = c.createOscillator(); o.frequency.setValueAtTime(i ? 180 : 110, now + t); o.frequency.exponentialRampToValueAtTime(50, now + t + 0.12); g.gain.setValueAtTime(0.3, now + t); g.gain.exponentialRampToValueAtTime(0.001, now + t + 0.15); o.connect(g); o.start(now + t); o.stop(now + t + 0.16); }
          else { const len = c.sampleRate * 0.4, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0); for (let k = 0; k < len; k++) d[k] = (Math.random() * 2 - 1) * (1 - k / len); const s = c.createBufferSource(); s.buffer = buf; const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6000; s.connect(hp); hp.connect(g); g.gain.setValueAtTime(0.25, now + t); s.start(now + t); }
        });
        break;
      }
      case 'sound-chime': { [1046, 1318, 1568].forEach((f, i) => { const o = osc(f, 'sine'); const g = c.createGain(); g.connect(this.masterGain); g.gain.setValueAtTime(0.0001, now + i * 0.07); g.gain.exponentialRampToValueAtTime(0.1, now + i * 0.07 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.07 + 0.6); o.connect(g); o.start(now + i * 0.07); o.stop(now + i * 0.07 + 0.62); }); break; }
      case 'sound-coin': { const o = osc(988, 'square'); o.frequency.setValueAtTime(1319, now + 0.08); env(out, 0.09, 0.38); play(o, 0.38); break; }
      case 'sound-boing': { const o = osc(180, 'sine'); o.frequency.exponentialRampToValueAtTime(620, now + 0.12); o.frequency.exponentialRampToValueAtTime(240, now + 0.5); const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 22; lg.gain.value = 40; lfo.connect(lg); lg.connect(o.frequency); lfo.start(now); lfo.stop(now + 0.6); env(out, 0.22, 0.58); play(o, 0.58); break; }
      case 'sound-whoosh': {
        const len = c.sampleRate * 0.6, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
        for (let k = 0; k < len; k++) d[k] = Math.random() * 2 - 1;
        const src = c.createBufferSource(); src.buffer = buf;
        const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2; bp.frequency.setValueAtTime(300, now); bp.frequency.exponentialRampToValueAtTime(3500, now + 0.3); bp.frequency.exponentialRampToValueAtTime(600, now + 0.58);
        const g = c.createGain(); g.connect(this.masterGain); g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(0.35, now + 0.25); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
        src.connect(bp); bp.connect(g); src.start(now); src.stop(now + 0.6);
        break;
      }
      case 'sound-tada': {
        [[523, 0], [659, 0.09], [784, 0.18], [1046, 0.27]].forEach(([f, t], i) => {
          const o = c.createOscillator(); o.type = i === 3 ? 'sawtooth' : 'triangle'; o.frequency.value = f;
          const g = c.createGain(); g.connect(this.masterGain);
          const dur = i === 3 ? 0.9 : 0.16;
          g.gain.setValueAtTime(0.0001, now + t); g.gain.exponentialRampToValueAtTime(0.12, now + t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, now + t + dur);
          o.connect(g); o.start(now + t); o.stop(now + t + dur + 0.02);
        });
        break;
      }
      case 'sound-fail': {
        [[392, 0, 0.32], [370, 0.36, 0.32], [349, 0.72, 0.32], [330, 1.08, 0.9]].forEach(([f, t, dur], i) => {
          const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f, now + t);
          if (i === 3) { const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 6; lg.gain.value = 9; lfo.connect(lg); lg.connect(o.frequency); lfo.start(now + t); lfo.stop(now + t + dur); }
          const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(500, now + t); lp.frequency.linearRampToValueAtTime(1500, now + t + 0.08); lp.frequency.linearRampToValueAtTime(600, now + t + dur);
          const g = c.createGain(); g.connect(this.masterGain);
          g.gain.setValueAtTime(0.0001, now + t); g.gain.exponentialRampToValueAtTime(0.14, now + t + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, now + t + dur);
          o.connect(lp); lp.connect(g); o.start(now + t); o.stop(now + t + dur + 0.02);
        });
        break;
      }
      case 'sound-powerup': { const o = osc(262, 'square'); [262, 330, 392, 523, 659, 784, 1046].forEach((f, i) => o.frequency.setValueAtTime(f, now + i * 0.06)); env(out, 0.08, 0.5); play(o, 0.5); break; }
      case 'sound-applause': {
        for (let i = 0; i < 26; i++) {
          const t = now + Math.random() * 1.1;
          const len = Math.floor(c.sampleRate * 0.03), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
          for (let k = 0; k < len; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / len, 3);
          const src = c.createBufferSource(); src.buffer = buf;
          const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1200 + Math.random() * 1800; bp.Q.value = 0.8;
          const g = c.createGain(); g.gain.value = 0.25 + Math.random() * 0.2; g.connect(this.masterGain);
          src.connect(bp); bp.connect(g); src.start(t);
        }
        break;
      }
      case 'sound-gong': {
        [[110, 0.22], [164, 0.12], [233, 0.08], [311, 0.05], [420, 0.03]].forEach(([f, peak]) => {
          const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f * 1.02, now); o.frequency.exponentialRampToValueAtTime(f, now + 0.4);
          const g = c.createGain(); g.connect(this.masterGain);
          g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(peak, now + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
          o.connect(g); o.start(now); o.stop(now + 2.7);
        });
        break;
      }
      default: { const o = osc(360, 'sawtooth'); o.frequency.setValueAtTime(365, now + 0.1); env(out, 0.16, 0.42); play(o, 0.42); }
    }
  }
}

window.audioEngine = new NiteGRAudioEngine();
