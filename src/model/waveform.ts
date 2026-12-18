// Waveforms for the dopesheet, like Spine shows under event keys that play audio: the loudest point of each short
// slice of the sound, so the shape reads at any zoom without touching every sample while drawing.
import type { Pcm } from './soundtrack';

export interface Peaks {
  /** Seconds per slice. */
  step: number;
  /** Loudest absolute sample of each slice over all channels, 0..1. */
  peak: Float32Array;
  /** Seconds of sound. */
  duration: number;
}

export function peaks(pcm: Pcm, slicesPerSecond = 200): Peaks {
  const len = pcm.channels[0]?.length ?? 0, per = Math.max(1, Math.round(pcm.sampleRate / slicesPerSecond));
  const n = Math.ceil(len / per), peak = new Float32Array(n);
  for (const ch of pcm.channels) for (let i = 0; i < n; i++) {
    let m = peak[i];
    for (let j = i * per, end = Math.min(len, j + per); j < end; j++) { const v = Math.abs(ch[j]); if (v > m) m = v; }
    peak[i] = Math.min(1, m);
  }
  return { step: per / pcm.sampleRate, peak, duration: len / pcm.sampleRate };
}

/** The loudest slice between two times in seconds from the start of the sound (0 outside it). */
export function peakBetween(p: Peaks, t0: number, t1: number): number {
  const a = Math.max(0, Math.floor(t0 / p.step)), b = Math.min(p.peak.length, Math.max(a + 1, Math.ceil(t1 / p.step)));
  let m = 0;
  for (let i = a; i < b; i++) if (p.peak[i] > m) m = p.peak[i];
  return m;
}

/** When the sound's first loud part starts (above `level`), in seconds: where a footstep or a hit actually lands. */
export function onset(p: Peaks, level = 0.1): number {
  const i = p.peak.findIndex((v) => v >= level);
  return i < 0 ? 0 : i * p.step;
}
