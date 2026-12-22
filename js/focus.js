/* =========================================================
   روزبان — Focus / Pomodoro Timer & Ambient Sound Generator
   Pure Web Audio synthesis (rain, brown noise, gentle tick) — offline ready!
   ========================================================= */

import { playChime } from './notifications.js';

export class AmbientSoundEngine {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.gain = null;
    this.tickTimer = null;
    this.current = 'off';
  }

  ensureCtx() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) this.ctx = new Ctx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  stop() {
    if (this.node) {
      try {
        this.node.stop();
        this.node.disconnect();
      } catch {
        // ignore
      }
      this.node = null;
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.current = 'off';
  }

  setMode(mode) {
    this.stop();
    this.current = mode;
    if (mode === 'off') return;

    const ctx = this.ensureCtx();
    if (!ctx) return;

    if (mode === 'tick') {
      this.tickTimer = setInterval(() => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1100, ctx.currentTime);
        g.gain.setValueAtTime(0.025, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.04);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.045);
      }, 1000);
      return;
    }

    // Generate 2-second noise buffer
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    if (mode === 'brown') {
      let lastOut = 0.0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 2.4;
      }
    } else if (mode === 'rain') {
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.65;
      }
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = mode === 'rain' ? 1150 : 380;

    const gain = ctx.createGain();
    gain.gain.value = mode === 'rain' ? 0.07 : 0.14;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();

    this.node = source;
    this.gain = gain;
  }
}

export class FocusTimer {
  constructor({ onTick, onComplete }) {
    this.onTick = onTick;
    this.onComplete = onComplete;
    this.mode = 'focus'; // 'focus' | 'short' | 'deep' | 'break'
    this.durationSec = 25 * 60;
    this.remainingSec = 25 * 60;
    this.running = false;
    this.intervalId = null;
    this.ambient = new AmbientSoundEngine();
    this.ambientMode = 'off';
    this.elapsedFocusSec = 0;
  }

  setMode(mode, minutes) {
    this.pause();
    this.mode = mode;
    this.durationSec = Math.max(1, Number(minutes) || 25) * 60;
    this.remainingSec = this.durationSec;
    this.elapsedFocusSec = 0;
    this.emit();
  }

  setAmbient(ambientMode) {
    this.ambientMode = ambientMode;
    if (this.running) {
      this.ambient.setMode(ambientMode);
    }
  }

  start() {
    if (this.running) return;
    if (this.remainingSec <= 0) this.remainingSec = this.durationSec;
    this.running = true;
    this.ambient.setMode(this.ambientMode);
    this.emit();

    this.intervalId = setInterval(() => {
      this.remainingSec -= 1;
      if (this.mode !== 'break') {
        this.elapsedFocusSec += 1;
      }
      if (this.remainingSec <= 0) {
        this.remainingSec = 0;
        const finishedMode = this.mode;
        const loggedMin = Math.max(1, Math.round(this.elapsedFocusSec / 60));
        this.elapsedFocusSec = 0;
        this.pause();
        playChime('focus');
        this.onComplete?.({ mode: finishedMode, loggedMinutes: loggedMin });
      }
      this.emit();
    }, 1000);
  }

  pause() {
    this.running = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.ambient.stop();
    this.emit();
  }

  reset() {
    this.pause();
    this.remainingSec = this.durationSec;
    this.elapsedFocusSec = 0;
    this.emit();
  }

  emit() {
    this.onTick?.({
      mode: this.mode,
      running: this.running,
      remainingSec: this.remainingSec,
      durationSec: this.durationSec,
      progress: 1 - this.remainingSec / Math.max(1, this.durationSec)
    });
  }
}
