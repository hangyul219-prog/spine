// Dopesheet waveforms: slice peaks over all channels, and where a sound's loud part starts.
import { describe, expect, it } from 'vitest';
import { onset, peakBetween, peaks } from '../src/model/waveform';

describe('waveform peaks', () => {
  const rate = 8000;
  // 0.1 s of silence, then a 0.05 s burst at 0.8 in the right channel only, then a quiet tail at 0.05.
  const left = new Float32Array(rate * 0.3), right = new Float32Array(rate * 0.3);
  for (let i = 0; i < rate * 0.05; i++) right[rate * 0.1 + i] = (i % 2 ? -0.8 : 0.8);
  for (let i = rate * 0.15; i < rate * 0.3; i++) left[i] = 0.05;
  const p = peaks({ sampleRate: rate, channels: [left, right] }, 200);

  it('keeps length and the loudest sample of each slice from any channel', () => {
    expect(p.duration).toBeCloseTo(0.3, 6);
    expect(p.step).toBeCloseTo(1 / 200, 6);
    expect(p.peak.length).toBe(60);
    expect(peakBetween(p, 0, 0.099)).toBe(0);
    expect(peakBetween(p, 0.1, 0.15)).toBeCloseTo(0.8, 6);
    expect(peakBetween(p, 0.2, 0.3)).toBeCloseTo(0.05, 6);
    expect(peakBetween(p, 0.31, 0.5)).toBe(0); // past the end
  });

  it('finds the start of the loud part, so a key can be pulled forward by the quiet lead-in', () => {
    expect(onset(p)).toBeCloseTo(0.1, 6);
    expect(onset(p, 0.9)).toBe(0); // never that loud: nothing to move
  });
});
