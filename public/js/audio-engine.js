class DiscordGRAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.eqFilters = [];
    this.eqEnabled = false;
    this.masterVolume = 1.0; // 0 a 2.0 (200%)
    this.spatialMode = 'stereo'; // 'stereo' | '3d' | '8d'
    this.peerNodes = new Map(); // socketId -> { source, gain, panner, analyser, username, angle, dist }
    this.radarPositions = new Map(); // username -> { x, y } (-1 a 1)
    this.orbitAngle = 0;
    this.onSpeakingChange = null;
    this.startLoops();
  }

  ensureContext() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      // Equalizador Gráfico de 5 bandas: 60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz
      const freqs = [60, 230, 910, 3600, 14000];
      this.eqFilters = freqs.map((f, idx) => {
        const filter = this.ctx.createBiquadFilter();
        filter.type = idx === 0 ? 'lowshelf' : (idx === freqs.length - 1 ? 'highshelf' : 'peaking');
        filter.frequency.value = f;
        filter.Q.value = 1.0;
        filter.gain.value = 0;
        return filter;
      });

      // Encadeia filtros -> masterGain -> saída
      for (let i = 0; i < this.eqFilters.length - 1; i++) {
        this.eqFilters[i].connect(this.eqFilters[i + 1]);
      }
      this.eqFilters[this.eqFilters.length - 1].connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      const savedSpeaker = localStorage.getItem('dgr_speaker');
      if (savedSpeaker && typeof this.ctx.setSinkId === 'function') {
        this.ctx.setSinkId(savedSpeaker).catch(() => {});
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  async setOutputDevice(deviceId) {
    this.ensureContext();
    if (typeof this.ctx.setSinkId === 'function' && deviceId) {
      await this.ctx.setSinkId(deviceId).catch(console.warn);
    }
  }

  setMasterVolume(val0to2) {
    this.masterVolume = val0to2;
    if (this.masterGain) this.masterGain.gain.value = val0to2;
  }

  setEqualizer(enabled, bandsDb) {
    this.eqEnabled = enabled;
    this.eqFilters.forEach((f, i) => {
      f.gain.value = enabled ? (bandsDb[i] || 0) : 0;
    });
  }

  setSpatialMode(mode) {
    this.spatialMode = mode;
    this.updateAllPanners();
  }

  setRadarPosition(username, normX, normY) {
    this.radarPositions.set(username, { x: normX, y: normY });
    this.updateAllPanners();
  }

  attachRemoteStream(socketId, username, stream) {
    this.ensureContext();
    this.detachPeer(socketId);

    // Workaround do Chromium para puxar áudio de stream WebRTC no AudioContext
    const dummy = document.createElement('audio');
    dummy.srcObject = stream;
    dummy.muted = true;
    dummy.play().catch(() => {});

    const source = this.ctx.createMediaStreamSource(stream);
    const gain = this.ctx.createGain();
    const savedVol = Number(localStorage.getItem(`dgr_vol_${username}`) ?? 1);
    gain.gain.value = savedVol;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 20;

    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 256;

    source.connect(gain);
    gain.connect(analyser);
    analyser.connect(panner);
    panner.connect(this.eqFilters[0]);

    const idx = this.peerNodes.size;
    if (!this.radarPositions.has(username)) {
      const angle = (idx * 1.2) - 0.6;
      this.radarPositions.set(username, { x: Math.sin(angle) * 0.6, y: -Math.cos(angle) * 0.6 });
    }

    this.peerNodes.set(socketId, { source, gain, panner, analyser, dummy, username, dataArray: new Uint8Array(128) });
    this.updateAllPanners();
  }

  setPeerVolume(username, vol0to2) {
    localStorage.setItem(`dgr_vol_${username}`, vol0to2);
    for (const node of this.peerNodes.values()) {
      if (node.username === username) node.gain.gain.value = vol0to2;
    }
  }

  setDeafened(deaf) {
    if (this.masterGain) this.masterGain.gain.value = deaf ? 0 : this.masterVolume;
  }

  detachPeer(socketId) {
    const node = this.peerNodes.get(socketId);
    if (!node) return;
    try { node.source.disconnect(); node.panner.disconnect(); node.dummy.srcObject = null; } catch {}
    this.peerNodes.delete(socketId);
  }

  updateAllPanners() {
    for (const node of this.peerNodes.values()) {
      if (this.spatialMode === 'stereo') {
        node.panner.positionX.value = 0;
        node.panner.positionY.value = 0;
        node.panner.positionZ.value = -0.1;
      } else if (this.spatialMode === '3d') {
        const pos = this.radarPositions.get(node.username) || { x: 0, y: -0.5 };
        node.panner.positionX.value = pos.x * 4;
        node.panner.positionY.value = 0;
        node.panner.positionZ.value = pos.y * 4;
      }
    }
  }

  // Loop de órbita 8D + detecção de fala
  startLoops() {
    setInterval(() => {
      if (this.spatialMode === '8d' && this.ctx) {
        this.orbitAngle += 0.06;
        let offset = 0;
        for (const node of this.peerNodes.values()) {
          const a = this.orbitAngle + offset;
          node.panner.positionX.value = Math.sin(a) * 3.0;
          node.panner.positionY.value = Math.sin(a * 0.5) * 0.5;
          node.panner.positionZ.value = -Math.cos(a) * 3.0;
          offset += 1.5;
        }
      }
      if (this.onSpeakingChange) {
        const speaking = new Set();
        for (const node of this.peerNodes.values()) {
          node.analyser.getByteFrequencyData(node.dataArray);
          const avg = node.dataArray.reduce((a, b) => a + b, 0) / node.dataArray.length;
          if (avg > 14) speaking.add(node.username);
        }
        this.onSpeakingChange(speaking);
      }
    }, 60);
  }

  // Efeitos de feedback e Soundboard sintetizados via Web Audio
  playTone(type) {
    this.ensureContext();
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.connect(g);
    g.connect(this.masterGain);
    const now = this.ctx.currentTime;

    if (type === 'join') {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.14);
      g.gain.setValueAtTime(0.12, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now); osc.stop(now + 0.23);
    } else if (type === 'leave') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(300, now + 0.16);
      g.gain.setValueAtTime(0.12, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now); osc.stop(now + 0.23);
    } else if (type === 'notify') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, now);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now); osc.stop(now + 0.16);
    } else if (type === 'sound-laser') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1200, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.35);
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.start(now); osc.stop(now + 0.37);
    } else if (type === 'sound-alarm') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(750, now);
      osc.frequency.setValueAtTime(980, now + 0.15);
      osc.frequency.setValueAtTime(750, now + 0.3);
      g.gain.setValueAtTime(0.15, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.start(now); osc.stop(now + 0.52);
    } else if (type === 'sound-laugh') {
      osc.type = 'triangle';
      [500, 420, 480, 380, 440].forEach((f, i) => osc.frequency.setValueAtTime(f, now + i * 0.08));
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.start(now); osc.stop(now + 0.46);
    } else { // Som padrão grátis (Airhorn / Pop)
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.setValueAtTime(365, now + 0.1);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.start(now); osc.stop(now + 0.42);
    }
  }
}

window.audioEngine = new DiscordGRAudioEngine();
