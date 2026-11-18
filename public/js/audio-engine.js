// Motor de áudio do DiscordGR: volume por pessoa, equalizador, áudio 3D/8D,
// detecção de fala, áudio separado para transmissões de tela e sons sintetizados.
class DiscordGRAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.eqFilters = [];
    this.masterVolume = Number(localStorage.getItem('dgr_master_vol') || 1);
    this.deafened = false;
    this.spatialMode = 'stereo';
    this.peerNodes = new Map();   // socketId -> nó de voz
    this.streamNodes = new Map(); // socketId -> nó de áudio da transmissão de tela
    this.radarPositions = new Map();
    this.local = null;            // analisador do próprio microfone
    this.orbitAngle = 0;
    this.onSpeakingChange = null;
    this.lastSpeaking = '';
    setInterval(() => this.tick(), 70);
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
      if (localStorage.getItem('dgr_eq_on') === '1') {
        const bands = JSON.parse(localStorage.getItem('dgr_eq') || '[0,0,0,0,0]');
        this.eqFilters.forEach((f, i) => { f.gain.value = bands[i] || 0; });
      }
      const speaker = localStorage.getItem('dgr_speaker');
      if (speaker && typeof this.ctx.setSinkId === 'function') this.ctx.setSinkId(speaker).catch(() => {});
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  async setOutputDevice(deviceId) {
    this.ensureContext();
    if (typeof this.ctx.setSinkId === 'function') await this.ctx.setSinkId(deviceId || '').catch(console.warn);
  }

  applyMaster() {
    if (this.masterGain) this.masterGain.gain.value = this.deafened ? 0 : this.masterVolume;
  }
  setMasterVolume(v) { this.masterVolume = v; localStorage.setItem('dgr_master_vol', v); this.applyMaster(); }
  setDeafened(d) { this.deafened = d; this.applyMaster(); }

  setEqualizer(enabled, bands) {
    this.ensureContext();
    this.eqFilters.forEach((f, i) => { f.gain.value = enabled ? (bands[i] || 0) : 0; });
  }

  setSpatialMode(mode) { this.spatialMode = mode; this.updatePanners(); }
  setRadarPosition(uid, x, y) { this.radarPositions.set(uid, { x, y }); this.updatePanners(); }

  // Workaround do Chromium: o stream WebRTC só "toca" no AudioContext se estiver ligado a um elemento
  keepAlive(stream) {
    const el = new Audio();
    el.srcObject = stream;
    el.muted = true;
    el.play().catch(() => {});
    return el;
  }

  attachRemoteStream(socketId, uid, stream) {
    this.ensureContext();
    this.detachPeer(socketId);
    const source = this.ctx.createMediaStreamSource(stream);
    const gain = this.ctx.createGain();
    gain.gain.value = Number(localStorage.getItem(`dgr_vol_${uid}`) ?? 1);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 512;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    source.connect(gain);
    gain.connect(analyser);
    analyser.connect(panner);
    panner.connect(this.eqFilters[0]);
    if (!this.radarPositions.has(uid)) {
      const a = this.peerNodes.size * 1.2 - 0.6;
      this.radarPositions.set(uid, { x: Math.sin(a) * 0.6, y: -Math.cos(a) * 0.6 });
    }
    this.peerNodes.set(socketId, { source, gain, analyser, panner, uid, keep: this.keepAlive(stream), buf: new Float32Array(512), muted: false });
    this.updatePanners();
  }

  // Áudio da transmissão de tela fica num canal separado da voz,
  // com volume próprio (dá para mutar só a transmissão).
  attachStreamAudio(socketId, stream) {
    this.ensureContext();
    this.detachStreamAudio(socketId);
    const source = this.ctx.createMediaStreamSource(stream);
    const gain = this.ctx.createGain();
    gain.gain.value = Number(localStorage.getItem('dgr_stream_vol') ?? 0.8);
    source.connect(gain);
    gain.connect(this.masterGain);
    this.streamNodes.set(socketId, { source, gain, keep: this.keepAlive(stream), volume: gain.gain.value, muted: false });
  }
  setStreamVolume(socketId, v) {
    const n = this.streamNodes.get(socketId);
    if (n) { n.volume = v; if (!n.muted) n.gain.gain.value = v; }
    localStorage.setItem('dgr_stream_vol', v);
  }
  setStreamMuted(socketId, muted) {
    const n = this.streamNodes.get(socketId);
    if (!n) return;
    n.muted = muted;
    n.gain.gain.value = muted ? 0 : (n.volume ?? Number(localStorage.getItem('dgr_stream_vol') ?? 0.8));
  }
  // som personalizado (itens criados no painel ADM)
  playUrl(url) {
    this.ensureContext();
    const el = new Audio(url);
    el.crossOrigin = 'anonymous';
    el.volume = Math.min(1, this.masterVolume * 0.8);
    if (this.deafened) return;
    el.play().catch(() => {});
  }
  detachStreamAudio(socketId) {
    const n = this.streamNodes.get(socketId);
    if (!n) return;
    try { n.source.disconnect(); n.gain.disconnect(); n.keep.srcObject = null; } catch {}
    this.streamNodes.delete(socketId);
  }

  attachLocal(stream, uid) {
    this.ensureContext();
    this.detachLocal();
    const source = this.ctx.createMediaStreamSource(stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser); // não vai para a saída: você não se escuta
    this.local = { source, analyser, uid, buf: new Float32Array(512) };
  }
  detachLocal() {
    if (this.local) { try { this.local.source.disconnect(); } catch {} this.local = null; }
  }

  setPeerVolume(uid, v) {
    localStorage.setItem(`dgr_vol_${uid}`, v);
    for (const n of this.peerNodes.values()) if (n.uid === uid && !n.muted) n.gain.gain.value = v;
  }
  setPeerMuted(uid, muted) {
    for (const n of this.peerNodes.values()) {
      if (n.uid !== uid) continue;
      n.muted = muted;
      n.gain.gain.value = muted ? 0 : Number(localStorage.getItem(`dgr_vol_${uid}`) ?? 1);
    }
  }

  detachPeer(socketId) {
    const n = this.peerNodes.get(socketId);
    if (n) {
      try { n.source.disconnect(); n.panner.disconnect(); n.keep.srcObject = null; } catch {}
      this.peerNodes.delete(socketId);
    }
    this.detachStreamAudio(socketId);
  }

  updatePanners() {
    for (const n of this.peerNodes.values()) {
      const p = n.panner;
      if (this.spatialMode === 'stereo') { p.positionX.value = 0; p.positionY.value = 0; p.positionZ.value = -0.1; }
      else if (this.spatialMode === '3d') {
        const pos = this.radarPositions.get(n.uid) || { x: 0, y: -0.5 };
        p.positionX.value = pos.x * 4; p.positionY.value = 0; p.positionZ.value = pos.y * 4;
      }
    }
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
    if (!this.onSpeakingChange) return;
    const speaking = new Set();
    for (const n of this.peerNodes.values()) if (!n.muted && this.level(n.analyser, n.buf) > 0.02) speaking.add(n.uid);
    if (this.local && this.localEnabled !== false && this.level(this.local.analyser, this.local.buf) > 0.02) speaking.add(this.local.uid);
    const key = Array.from(speaking).sort().join(',');
    if (key !== this.lastSpeaking) { this.lastSpeaking = key; this.onSpeakingChange(speaking); }
  }

  // Sons sintetizados (sem arquivos externos)
  playTone(type) {
    this.ensureContext();
    const c = this.ctx, now = c.currentTime;
    const env = (g, peak, dur) => { g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(peak, now + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + dur); };
    const osc = (freq, kind = 'sine') => { const o = c.createOscillator(); o.type = kind; o.frequency.setValueAtTime(freq, now); return o; };
    const out = c.createGain();
    out.connect(this.masterGain);
    const play = (o, dur) => { o.connect(out); o.start(now); o.stop(now + dur + 0.02); };

    switch (type) {
      case 'join': { const o = osc(520); o.frequency.exponentialRampToValueAtTime(780, now + 0.12); env(out, 0.12, 0.25); play(o, 0.25); break; }
      case 'leave': { const o = osc(620); o.frequency.exponentialRampToValueAtTime(360, now + 0.15); env(out, 0.12, 0.25); play(o, 0.25); break; }
      case 'message': { const o = osc(1046, 'triangle'); env(out, 0.06, 0.12); play(o, 0.12); break; }
      case 'mention': { const a = osc(880, 'triangle'), b = osc(1318, 'triangle'); b.frequency.setValueAtTime(0, now); b.frequency.setValueAtTime(1318, now + 0.09); env(out, 0.09, 0.3); play(a, 0.3); play(b, 0.3); break; }
      case 'mute': { const o = osc(440, 'triangle'); env(out, 0.08, 0.1); play(o, 0.1); break; }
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
      default: { const o = osc(360, 'sawtooth'); o.frequency.setValueAtTime(365, now + 0.1); env(out, 0.16, 0.42); play(o, 0.42); }
    }
  }
}

window.audioEngine = new DiscordGRAudioEngine();
