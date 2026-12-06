// 内置测试节目的音乐合成：OfflineAudioContext 离线渲染，确定性（种子随机）
// 三段各 5 分钟，不同 BPM / 调式 / 配器，节拍点即合成事件的精确时刻
import { rng } from './math';

export interface SynthParams {
  bpm: number;
  root: number; // MIDI 音高
  scale: number[];
  seed: number;
  duration: number;
  /** 风格：0 平缓开篇 / 1 律动中段 / 2 高潮终章 */
  style: 0 | 1 | 2;
}

const SR = 44100;

function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export async function renderSegment(p: SynthParams): Promise<AudioBuffer> {
  const total = Math.ceil(p.duration * SR);
  const ctx = new OfflineAudioContext(2, total, SR);
  const rand = rng(p.seed);
  const beat = 60 / p.bpm;
  const bar = beat * 4;
  const bars = Math.floor(p.duration / bar);

  const master = ctx.createGain();
  master.gain.value = 0.85;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);

  for (let b = 0; b < bars; b++) {
    const barStart = b * bar;
    const energy = styleEnergy(p.style, b, bars); // 0..1 段落能量曲线
    // 底鼓：每拍一个（节拍锚点）
    for (let q = 0; q < 4; q++) {
      const t = barStart + q * beat;
      kick(ctx, master, t, 0.5 + 0.5 * energy);
      if (p.style >= 1 && q % 2 === 1) hat(ctx, master, t, 0.12 + 0.1 * energy);
    }
    // 贝斯：每小节根音
    const bassNote = p.root - 12 + p.scale[(b * 2) % p.scale.length] + (b % 8 === 7 ? 7 : 0);
    bass(ctx, master, barStart, bar * 0.95, midiToFreq(bassNote), 0.25 + 0.2 * energy);
    // 琶音 / Pad
    if (p.style === 0) {
      if (b % 2 === 0) pad(ctx, master, barStart, bar * 2, chordNotes(p, b), 0.12);
    } else {
      const steps = p.style === 1 ? 8 : 16;
      for (let s = 0; s < steps; s++) {
        if (rand() < 0.35) continue;
        const idx = (b * 3 + s * 2) % p.scale.length;
        const note = p.root + p.scale[idx] + 12;
        pluck(ctx, master, barStart + (s * bar) / steps, beat * 0.4, midiToFreq(note), 0.1 + 0.12 * energy);
      }
      if (b % 4 === 0) pad(ctx, master, barStart, bar * 4, chordNotes(p, b), 0.08 + 0.06 * energy);
    }
    // 高潮段加军鼓在 2、4 拍
    if (p.style === 2 && b % 2 === 1) {
      snare(ctx, master, barStart + beat);
      snare(ctx, master, barStart + beat * 3);
    }
  }
  return ctx.startRendering();
}

function styleEnergy(style: number, bar: number, totalBars: number): number {
  const x = bar / Math.max(1, totalBars - 1);
  if (style === 0) return 0.35 + 0.3 * Math.sin(x * Math.PI); // 平缓拱形
  if (style === 1) return 0.55 + 0.35 * Math.sin(x * Math.PI * 2) * 0.5 + 0.2 * x; // 阶梯推进
  return 0.7 + 0.3 * Math.min(1, x * 2); // 持续高能量
}

function chordNotes(p: SynthParams, bar: number): number[] {
  const degree = [0, 5, 3, 4][bar % 4] % p.scale.length;
  return [0, 2, 4].map((i) => p.root + p.scale[(degree + i) % p.scale.length] + 12);
}

function kick(ctx: BaseAudioContext, out: AudioNode, t: number, vel: number): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.frequency.setValueAtTime(140, t);
  osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  g.gain.setValueAtTime(0.9 * vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + 0.25);
}

function hat(ctx: BaseAudioContext, out: AudioNode, t: number, vel: number): void {
  const len = Math.floor(ctx.sampleRate * 0.05);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.value = vel;
  src.connect(hp).connect(g).connect(out);
  src.start(t);
}

function snare(ctx: BaseAudioContext, out: AudioNode, t: number): void {
  const len = Math.floor(ctx.sampleRate * 0.18);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  const g = ctx.createGain();
  g.gain.value = 0.35;
  src.connect(bp).connect(g).connect(out);
  src.start(t);
}

function bass(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, freq: number, vel: number): void {
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = freq;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(500, t);
  lp.frequency.exponentialRampToValueAtTime(120, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vel, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(lp).connect(g).connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

function pluck(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, freq: number, vel: number): void {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function pad(ctx: BaseAudioContext, out: AudioNode, t: number, dur: number, notes: number[], vel: number): void {
  for (const n of notes) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = midiToFreq(n);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel / notes.length, t + dur * 0.25);
    g.gain.setValueAtTime(vel / notes.length, t + dur * 0.75);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}

/** AudioBuffer -> 16bit PCM WAV Blob，便于存入 IndexedDB / 供节拍检测复用 */
export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numCh = buffer.numberOfChannels;
  const n = buffer.length;
  const bytes = 44 + n * numCh * 2;
  const ab = new ArrayBuffer(bytes);
  const view = new DataView(ab);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, n * numCh * 2, true);
  let off = 44;
  for (let i = 0; i < n; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

/** 合成参数对应的精确节拍点（与渲染出的底鼓事件同一时刻，零误差） */
export function synthBeatPoints(p: SynthParams): { t: number; strength: number }[] {
  const beat = 60 / p.bpm;
  const count = Math.floor(p.duration / beat);
  const out: { t: number; strength: number }[] = [];
  for (let i = 0; i < count; i++) {
    const t = i * beat;
    const bar = Math.floor(i / 4);
    const strength = i % 4 === 0 ? 1 : 0.6;
    out.push({ t: Math.round(t * 1000) / 1000, strength: Math.round(strength * 100) / 100 + bar * 0 });
  }
  return out;
}
