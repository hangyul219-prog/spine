// Event sounds: audio files the project knows about, played when an event with that audio fires during playback,
// at the event's volume and balance (left -1 .. right 1), like Spine's editor does.

import type { EventData, EventKey } from '../model/doc';
import type { Pcm } from '../model/soundtrack';
import { peaks, type Peaks } from '../model/waveform';

const sounds = new Map<string, Uint8Array>();
const decoded = new Map<string, AudioBuffer>();
let ctx: AudioContext | null = null;
export let muted = false;
export function setMuted(v: boolean) { muted = v; }

export const AUDIO_RE = /\.(wav|ogg|mp3|m4a|aac|flac)$/i;
const key = (p: string) => p.replace(/\\/g, '/').split('/').pop()!.toLowerCase();

export function addSound(path: string, bytes: Uint8Array) { sounds.set(key(path), bytes); decoded.delete(key(path)); waves.delete(key(path)); }
export function soundNames() { return [...sounds.keys()]; }
export function soundBytes(name: string) { return sounds.get(key(name)); }
export function hasSound(path: string) { return sounds.has(key(path)); }

export async function playSound(path: string, volume = 1, balance = 0) {
  if (muted) return;
  const k = key(path), bytes = sounds.get(k);
  if (!bytes) return;
  try {
    ctx ??= new AudioContext();
    let buf = decoded.get(k);
    if (!buf) { buf = await ctx.decodeAudioData(bytes.slice().buffer); decoded.set(k, buf); }
    const src = ctx.createBufferSource(), gain = ctx.createGain(), pan = ctx.createStereoPanner();
    src.buffer = buf; gain.gain.value = Math.max(0, volume); pan.pan.value = Math.max(-1, Math.min(1, balance));
    src.connect(gain).connect(pan).connect(ctx.destination);
    src.start();
  } catch { /* a file the browser cannot decode stays silent */ }
}

/** Plays the sound of an event key, with the key's own volume and balance where set. */
export function playEvent(data: EventData | undefined, k: Partial<EventKey> & { volume?: number; balance?: number }) {
  if (!data?.audio) return;
  void playSound(data.audio, k.volume ?? data.volume ?? 1, k.balance ?? data.balance ?? 0);
}

/** Event keys passed when time moves from `from` to `to` (wrapping round once when looping). */
export function eventsBetween(keys: EventKey[] | undefined, from: number, to: number, duration: number): EventKey[] {
  if (!keys?.length) return [];
  const t = (k: EventKey) => k.time ?? 0;
  if (to >= from) return keys.filter((k) => t(k) > from && t(k) <= to);
  return keys.filter((k) => t(k) > from && t(k) <= duration).concat(keys.filter((k) => t(k) >= 0 && t(k) <= to));
}

/** Every loaded sound decoded at `rate`, keyed by file name in lower case. A file the browser cannot decode is left out. */
export async function decodeSounds(rate = 48000): Promise<Map<string, Pcm>> {
  const out = new Map<string, Pcm>();
  if (typeof OfflineAudioContext === 'undefined') return out;
  const c = new OfflineAudioContext(2, 1, rate);
  for (const [k, bytes] of sounds) {
    try {
      const b = await c.decodeAudioData(bytes.slice().buffer);
      out.set(k, { sampleRate: b.sampleRate, channels: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)) });
    } catch { /* stays silent, as in playback */ }
  }
  return out;
}

const waves = new Map<string, Peaks | null>();
/** The waveform of a sound for the dopesheet. Undefined while it is being read; `ready` runs once it is there. */
export function soundPeaks(path: string, ready: () => void): Peaks | undefined {
  const k = key(path);
  const have = waves.get(k);
  if (have !== undefined) return have ?? undefined;
  const bytes = sounds.get(k);
  if (!bytes || typeof OfflineAudioContext === 'undefined') return undefined;
  waves.set(k, null);
  const c = new OfflineAudioContext(1, 1, 44100);
  c.decodeAudioData(bytes.slice().buffer).then((b) => {
    waves.set(k, peaks({ sampleRate: b.sampleRate, channels: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)) }));
    ready();
  }, () => { /* a file the browser cannot read gets no waveform */ });
  return undefined;
}
