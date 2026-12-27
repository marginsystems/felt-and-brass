import { REMIX } from '../remix.config.ts';

/**
 * FELT & BRASS — 100% Pure MIT Procedural WebAudio Parlor Soundscape.
 *
 * Synthesizes physically inspired vintage billiards hall audio with zero external files:
 *  - Phenolic resin ball-on-ball clack (velocity-scaled dual-band resonant impulse!)
 *  - Heavy Cast-Iron metallic thud
 *  - Maple cue tip strike + subtle chalk scratch whisper
 *  - Worsted wool & rubber cushion thump
 *  - Brass pocket jaw rattle + leather pocket drop & wooden return clatter
 *  - Crystal glass shatter bell-chime burst
 *  - Resonant turned-brass bumper gong
 *  - Ascending warm vintage vibraphone/brass combo chords
 *  - Relic selection brass chime & quiet warm parlor room tone
 */
export class ParlorAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private roomGain: GainNode | null = null;
  private roomSource: AudioBufferSourceNode | null = null;
  private muted: boolean = false;
  private disposed: boolean = false;
  private lastClackAt: number = 0;

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.muted || this.disposed) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : REMIX.sound.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.5);
      this.startRoomTone();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : REMIX.sound.volume, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    // An unmute click is a trusted gesture. Restoring a preference at boot isn't.
    if (!this.muted) this.unlock();
    return this.muted;
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private startRoomTone(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 210;
    filter.Q.value = 0.7;

    this.roomGain = this.ctx.createGain();
    this.roomGain.gain.value = REMIX.sound.roomTone;

    src.connect(filter);
    filter.connect(this.roomGain);
    this.roomGain.connect(this.masterGain);
    this.roomSource = src;
    src.start();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.roomSource?.stop();
    } catch {
      // Source may already be stopped.
    }
    try {
      this.roomSource?.disconnect();
      this.roomGain?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      // Ignore disconnect errors during teardown.
    }
    const ctx = this.ctx;
    this.roomSource = null;
    this.roomGain = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }

  /** Maple cue tip impact + chalk whisper + deep break thump. */
  playCueStrike(power: number, heavyBreak: boolean): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const p = Math.max(0.08, Math.min(1.0, power));

    // 1. Leather tip woody knock
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavyBreak ? 210 : 340 + p * 190, now);
    osc.frequency.exponentialRampToValueAtTime(heavyBreak ? 62 : 115, now + 0.055);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.32 * p + 0.06, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);

    // 2. Crisp tip click transient + chalk whisper
    const nsrc = this.ctx.createBufferSource();
    nsrc.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2600 + p * 1200;
    bp.Q.value = 2.4;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.24 * p + 0.03, now + 0.0015);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    nsrc.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    nsrc.start(now);
    nsrc.stop(now + 0.04);
  }

  /** Authentic phenolic resin billiard ball clack (dual-band resonant impulse!). */
  playBallClack(speed: number, ironImpact: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastClackAt < 0.012) return;
    this.lastClackAt = now;

    const v = Math.min(1.0, Math.max(0.04, speed / 4.2));
    const jitter = 0.96 + Math.random() * 0.08;

    // Sharp phenolic click transient (bandpass noise burst @ 4.2 kHz)
    const nsrc = this.ctx.createBufferSource();
    nsrc.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = (ironImpact ? 2400 : 4400) * jitter;
    bp.Q.value = 3.2;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.38 * v, now + 0.0008);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);
    nsrc.connect(bp);
    bp.connect(ng);
    ng.connect(this.masterGain);
    nsrc.start(now);
    nsrc.stop(now + 0.018);

    // Dual phenolic body resonances (~1.9 kHz + 3.6 kHz, or lower forged-iron ring if Cast-Iron 8-Ball!)
    const freqs = ironImpact ? [680 * jitter, 1480 * jitter] : [2050 * jitter, 3780 * jitter];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.88, now + 0.025);
      const g = this.ctx.createGain();
      const peak = (i === 0 ? 0.24 : 0.14) * v;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.0009);
      g.gain.exponentialRampToValueAtTime(0.0001, now + (ironImpact ? 0.055 : 0.024));
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + (ironImpact ? 0.06 : 0.028));
    }
  }

  /** Soft rubber + wool baize cushion thump. */
  playRailThump(speed: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const v = Math.min(1.0, Math.max(0.05, speed / 3.8));

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145 + v * 45, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28 * v, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.10);
  }

  /** Brass pocket rim rattle + leather pocket drop + warm ascending vibraphone combo chord! */
  playPocketPot(chainCount: number, isGolden: boolean, bankCount: number): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Leather drop thud + wooden return rattle
    const thud = this.ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(165, now);
    thud.frequency.exponentialRampToValueAtTime(64, now + 0.12);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.26, now);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    thud.connect(tg);
    tg.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.15);

    // Delayed second wooden tray knock
    const knock = this.ctx.createOscillator();
    knock.type = 'sine';
    knock.frequency.setValueAtTime(240, now + 0.11);
    knock.frequency.exponentialRampToValueAtTime(110, now + 0.18);
    const kg = this.ctx.createGain();
    kg.gain.setValueAtTime(0.0001, now + 0.105);
    kg.gain.linearRampToValueAtTime(0.14, now + 0.112);
    kg.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
    knock.connect(kg);
    kg.connect(this.masterGain);
    knock.start(now + 0.10);
    knock.stop(now + 0.22);

    // 2. Ascending vintage parlor vibraphone chime scaled by combo chain & banks!
    const scale = REMIX.sound.chime; // Cmaj9 jazz parlor chord
    const baseIdx = Math.min(scale.length - 3, Math.max(0, chainCount - 1 + bankCount));
    const notes = isGolden
      ? [scale[baseIdx], scale[baseIdx + 1], scale[baseIdx + 2], scale[baseIdx + 2] * 1.5]
      : [scale[baseIdx], scale[baseIdx + 2]];

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + 0.03 + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(isGolden ? 0.16 : 0.13, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.68);
    });
  }

  /** Crystalline glass-ball shatter cascade! */
  playGlassShatter(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Sparkling high noise crackle
    const nsrc = this.ctx.createBufferSource();
    nsrc.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3800;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    nsrc.connect(hp);
    hp.connect(ng);
    ng.connect(this.masterGain);
    nsrc.start(now);
    nsrc.stop(now + 0.26);

    // 5 crystalline bell partials
    const bells = [1568, 2217, 2794, 3520, 4698];
    bells.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + i * 0.018;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f * (0.97 + Math.random() * 0.06), t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.11, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
  }

  /** Resonant turned-brass bumper pin bell ping! */
  playBumperPing(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [f, amp, dur] of [
      [523.25, 0.20, 0.42],
      [1046.5, 0.14, 0.34],
      [1567.98, 0.09, 0.24],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
  }

  /** Mercury split / Velvet draw shimmer. */
  playRelicProc(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.22);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.34);
  }

  /** Low parlor brass frown on scratch / cursed obsidian. */
  playScratch(insured: boolean): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = insured ? [329.63, 392.0, 523.25] : [220, 185];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + idx * 0.09;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.30);
    });
  }

  /** Rich brass & vibraphone fanfare on clearing an Ante! */
  playAnteClear(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const chord = [261.63, 329.63, 392.0, 523.25, 659.25];
    chord.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + i * 0.065;
      const osc = this.ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.16, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.95);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 1.0);
    });
  }

  /** Crisp brass relic pick chime. */
  playRelicSelect(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    [523.25, 783.99, 1046.5].forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + i * 0.05;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.15, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.48);
    });
  }
}
