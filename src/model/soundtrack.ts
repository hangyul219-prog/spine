// The sound of an animation's events, mixed into one stereo track for video export, like Spine's video export
// keeps the audio of audio events. Volume and balance follow Spine (key value over the event's), and balance pans
// the way the editor plays it (Web Audio's equal-power StereoPanner), so the file sounds like the preview.

import type { AnimationData, SpineDoc } from './doc';

export interface Cue { time: number; audio: string; volume: number; balance: number }
export interface Pcm { sampleRate: number; channels: Float32Array[] }

/** Every event with a sound in the animation, repeated for each loop of `duration` seconds. */
export function soundCues(doc: SpineDoc, anim: AnimationData | undefined, duration: number, loops = 1): Cue[] {
  const out: Cue[] = [];
  for (let l = 0; l < Math.max(1, loops); l++) for (const k of (anim?.events ?? []) as any[]) {
    const ev = (doc.events as Record<string, any> | undefined)?.[k.name];
    if (!ev?.audio) continue;
    const t = (k.time ?? 0) + l * duration;
    out.push({ time: t, audio: ev.audio, volume: k.volume ?? ev.volume ?? 1, balance: k.balance ?? ev.balance ?? 0 });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Equal-power panning of one sample frame, as Web Audio's StereoPanner does it. */
export function pan(l: number, r: number | null, balance: number): [number, number] {
  const p = Math.max(-1, Math.min(1, balance));
  if (r === null) { const x = (p + 1) / 2; return [l * Math.cos(x * Math.PI / 2), l * Math.sin(x * Math.PI / 2)]; }
  if (p <= 0) { const x = p + 1; return [l + r * Math.cos(x * Math.PI / 2), r * Math.sin(x * Math.PI / 2)]; }
  return [l * Math.cos(p * Math.PI / 2), r + l * Math.sin(p * Math.PI / 2)];
}

/** Mixes the cues into stereo at `rate`, `seconds` long. Sounds are looked up by file name, case ignored. */
export function mixSoundtrack(cues: Cue[], sounds: Map<string, Pcm>, rate: number, seconds: number): { left: Float32Array; right: Float32Array; missing: string[] } {
  const n = Math.max(0, Math.round(seconds * rate)), left = new Float32Array(n), right = new Float32Array(n);
  const find = (p: string) => sounds.get(p.replace(/\\/g, '/').split('/').pop()!.toLowerCase());
  const missing = new Set<string>();
  for (const c of cues) {
    const s = find(c.audio);
    if (!s) { missing.add(c.audio); continue; }
    const a = s.channels[0], b = s.channels.length > 1 ? s.channels[1] : null, step = s.sampleRate / rate;
    const start = Math.round(c.time * rate), len = Math.floor((a.length - 1) / step) + 1, v = Math.max(0, c.volume);
    for (let i = 0; i < len && start + i < n; i++) {
      if (start + i < 0) continue;
      // Linear resampling when the sound's rate differs.
      const at = i * step, i0 = Math.floor(at), f = at - i0, i1 = Math.min(a.length - 1, i0 + 1);
      const l = (a[i0] * (1 - f) + a[i1] * f) * v, r = b ? (b[i0] * (1 - f) + b[i1] * f) * v : null;
      const [pl, pr] = pan(l, r, c.balance);
      left[start + i] += pl; right[start + i] += pr;
    }
  }
  return { left, right, missing: [...missing] };
}

/** Interleaved signed 16-bit samples, little-endian, clipped at full scale. */
export function pcm16(left: Float32Array, right: Float32Array): Uint8Array {
  const out = new Uint8Array(left.length * 4), v = new DataView(out.buffer);
  const s = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < left.length; i++) { v.setInt16(i * 4, s(left[i]), true); v.setInt16(i * 4 + 2, s(right[i]), true); }
  return out;
}

/** A 16-bit stereo WAV file. */
export function wav(left: Float32Array, right: Float32Array, rate: number): Uint8Array {
  const data = pcm16(left, right), out = new Uint8Array(44 + data.length), v = new DataView(out.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + data.length, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, data.length, true);
  out.set(data, 44);
  return out;
}
