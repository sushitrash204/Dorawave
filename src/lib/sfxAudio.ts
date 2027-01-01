import type { SceneAmbience, SceneSfxCue } from '@/types/project';

/**
 * Lightweight procedural Web Audio engine for scene ambience & dramatic one-shot SFX cues.
 * Zero external audio assets required; works in live preview and can connect to any AudioNode destination.
 */
export class SfxEngine {
  private ctx: AudioContext | null = null;
  private ambienceNodes: AudioNode[] = [];
  private activeAmbience: SceneAmbience = 'none';

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  stopAmbience() {
    for (const n of this.ambienceNodes) {
      try {
        if ('stop' in n && typeof (n as AudioBufferSourceNode).stop === 'function') {
          (n as AudioBufferSourceNode).stop();
        }
      } catch {}
      try {
        n.disconnect();
      } catch {}
    }
    this.ambienceNodes = [];
    this.activeAmbience = 'none';
  }

  startAmbience(type: SceneAmbience, volume = 0.08) {
    if (type === this.activeAmbience) return;
    this.stopAmbience();
    if (type === 'none' || volume <= 0) return;

    const ctx = this.ensureContext();
    if (!ctx) return;
    this.activeAmbience = type;

    // Brown/pinkish noise buffer
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
      data[i] = last * 2.4;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    if (type === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 1050;
      filter.Q.value = 0.7;
      gain.gain.value = volume * 0.7;
    } else if (type === 'darkroom') {
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      gain.gain.value = volume * 0.45;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 500;
      gain.gain.value = volume * 0.38;
    }

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();
    this.ambienceNodes.push(noise, filter, gain);

    if (type === 'darkroom') {
      const hum = ctx.createOscillator();
      const hg = ctx.createGain();
      hum.frequency.value = 60;
      hg.gain.value = volume * 0.12;
      hum.connect(hg);
      hg.connect(ctx.destination);
      hum.start();
      this.ambienceNodes.push(hum, hg);
    }
  }

  playCue(type: SceneSfxCue['type'], volume = 0.2) {
    const ctx = this.ensureContext();
    if (!ctx || volume <= 0) return;
    const now = ctx.currentTime;

    if (type === 'bass') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(92, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.55);
      g.gain.setValueAtTime(volume * 0.7, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.62);
    } else if (type === 'knock') {
      [0, 0.24, 0.48].forEach((offset) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(165, now + offset);
        osc.frequency.exponentialRampToValueAtTime(65, now + offset + 0.09);
        g.gain.setValueAtTime(volume * 0.55, now + offset);
        g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.11);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.12);
      });
    } else if (type === 'bell') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1320, now);
      g.gain.setValueAtTime(volume * 0.35, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.95);
    } else if (type === 'buzz') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      g.gain.setValueAtTime(volume * 0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    }
  }

  dispose() {
    this.stopAmbience();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
