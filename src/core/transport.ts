// ============================================================
// Transport: 全局播放时钟 + 音乐控制器
//  - 视觉时间以 performance.now() 为基准(与 rAF 同时钟), 每帧实时求值
//  - 程序化配乐由 WebAudio 前瞻调度, 音符时间映射到同一节目时间轴
//  - 导入音乐用 AudioBufferSourceNode 播放
//  - 每次拍点跨越记录"帧级对齐过冲"(ms), 用于 < 1 帧 指标监测
// ============================================================
import type { Show, BeatMap } from './types';
import { beatIndexAt } from './beat';
import { db } from './db';

export interface AlignStats {
  lastOverShootMs: number;
  maxOverShootMs: number;
  crossings: number;
  fps: number;
  frameMs: number;
}

type TickListener = (t: number) => void;
interface MusicController { stop: () => void }

// ---------------- 合成器语音工具 ----------------

function makeNoiseBuffer(ctx: BaseAudioContext, seconds = 1): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function kick(ctx: AudioContext, t: number, out: AudioNode, vel = 1): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  g.gain.setValueAtTime(0.9 * vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.32);
}

function hat(ctx: AudioContext, t: number, out: AudioNode, noise: AudioBuffer, vel = 0.25): void {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 7500;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  s.connect(f).connect(g).connect(out);
  s.start(t);
  s.stop(t + 0.06);
}

function snare(ctx: AudioContext, t: number, out: AudioNode, noise: AudioBuffer, vel = 0.5): void {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 1900;
  f.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  s.connect(f).connect(g).connect(out);
  s.start(t);
  s.stop(t + 0.2);
}

function tone(
  ctx: AudioContext, t: number, out: AudioNode,
  freq: number, dur: number, type: OscillatorType, vol: number, cutoff = 1200,
): void {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(f).connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

const PENTA = [0, 3, 5, 7, 10, 12, 15, 19]; // 小调五声音阶(半音)
function noteFreq(root: number, semis: number): number {
  return root * Math.pow(2, semis / 12);
}

// ---------------- 程序化三幕配乐调度器 ----------------

class ProceduralSequencer implements MusicController {
  private timer: number | null = null;
  private next = 0;
  private stopped = false;
  private noise: AudioBuffer;
  private delay: DelayNode;

  constructor(
    private ctx: AudioContext,
    private out: GainNode,
    private show: Show,
    private startPos: number,
    private ctxAnchor: number,
  ) {
    this.noise = makeNoiseBuffer(ctx, 1);
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 0.27;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.25;
    this.delay.connect(fb).connect(this.delay);
    this.delay.connect(wet).connect(out);
    const beats = show.music.beatMap.beats;
    let lo = 0, hi = beats.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (beats[mid] < startPos - 0.02) lo = mid + 1; else hi = mid;
    }
    this.next = lo;
  }

  start(): void {
    this.schedule();
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) window.clearInterval(this.timer);
    const t = this.ctx.currentTime;
    try {
      this.out.gain.cancelScheduledValues(t);
      this.out.gain.setValueAtTime(this.out.gain.value, t);
      this.out.gain.linearRampToValueAtTime(0.0001, t + 0.08);
    } catch { /* noop */ }
    window.setTimeout(() => { try { this.out.disconnect(); } catch { /* noop */ } }, 250);
  }

  private ctxForShow(bt: number): number {
    return this.ctxAnchor + (bt - this.startPos);
  }

  private schedule(): void {
    if (this.stopped) return;
    const { beats } = this.show.music.beatMap;
    const ahead = 0.2;
    while (this.next < beats.length) {
      const bt = beats[this.next];
      const ct = this.ctxForShow(bt);
      if (ct > this.ctx.currentTime + ahead) break;
      if (ct >= this.ctx.currentTime - 0.06) this.scheduleBeat(this.next, bt, ct);
      this.next++;
    }
  }

  private sectionAt(t: number) {
    const secs = this.show.music.sections;
    let s = secs[0];
    for (const x of secs) if (t >= x.start - 1e-6) s = x;
    const spb = 60 / s.bpm;
    const k = Math.max(0, Math.round((t - s.start) / spb));
    return { sec: s, k, bar: Math.floor(k / 4), inBar: k % 4, spb };
  }

  private scheduleBeat(i: number, bt: number, ct: number): void {
    const { sec, bar, inBar, spb } = this.sectionAt(bt);
    const mood = sec.mood;
    const root = sec.rootFreq;
    const strong = mood === 'climax' ? 1 : mood === 'festive' ? 0.9 : 0.6;

    // 鼓组
    if (mood === 'calm') {
      if (inBar === 0 || inBar === 2) kick(this.ctx, ct, this.out, 0.55);
      hat(this.ctx, ct, this.out, this.noise, inBar === 0 ? 0.12 : 0.08);
    } else {
      kick(this.ctx, ct, this.out, strong); // 四踩
      hat(this.ctx, ct, this.out, this.noise, 0.16);
      hat(this.ctx, ct + spb / 2, this.out, this.noise, 0.1); // 反拍八分
      if (inBar === 1 || inBar === 3) snare(this.ctx, ct, this.out, this.noise, mood === 'climax' ? 0.5 : 0.38);
    }

    // 贝斯(每拍, 小调进行)
    const bassDeg = PENTA[(bar * 2 + inBar) % PENTA.length] - 12;
    tone(this.ctx, ct, this.out, noteFreq(root / 2, bassDeg), spb * 0.9, 'sawtooth', 0.12, 320 + (mood === 'climax' ? 500 : 200));

    // 长音铺底(每小节)
    if (inBar === 0) {
      const chordDeg = [0, 3, 7];
      for (const d of chordDeg) {
        tone(this.ctx, ct, this.out, noteFreq(root, d), spb * 4.2, 'triangle', mood === 'calm' ? 0.05 : 0.06, 900);
        tone(this.ctx, ct, this.out, noteFreq(root, d) * 1.005, spb * 4.2, 'sawtooth', 0.02, 700);
      }
    }

    // 琶音/拨弦(八分音符)
    const arpActive = mood !== 'calm' || bar % 2 === 0;
    if (arpActive) {
      const seq = PENTA[(bar * 3 + i) % PENTA.length] + 12;
      const v = mood === 'calm' ? 0.07 : 0.1;
      tone(this.ctx, ct, this.out, noteFreq(root * 2, seq), spb * 0.9, 'triangle', v, 2600);
      tone(this.ctx, ct + spb / 2, this.out, noteFreq(root * 2, PENTA[(bar * 3 + i + 2) % PENTA.length] + 12), spb * 0.7, 'triangle', v * 0.7, 2600);
      // 把拨弦送进延迟做空间感
      this.sendToDelay(ct, noteFreq(root * 2, seq), spb);
    }
  }

  private sendToDelay(t: number, freq: number, dur: number): void {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}

// ---------------- 文件播放器 ----------------

class FilePlayer implements MusicController {
  private src: AudioBufferSourceNode;
  constructor(ctx: AudioContext, buffer: AudioBuffer, out: GainNode, startPos: number, ctxAnchor: number) {
    this.src = ctx.createBufferSource();
    this.src.buffer = buffer;
    this.src.connect(out);
    const off = Math.min(startPos, Math.max(0, buffer.duration - 0.05));
    this.src.start(ctxAnchor, off);
  }
  stop(): void {
    try { this.src.stop(); } catch { /* noop */ }
    try { this.src.disconnect(); } catch { /* noop */ }
  }
}

// ---------------- Transport 单例 ----------------

const audioBufferCache = new Map<string, AudioBuffer>();

export class Transport {
  time = 0;
  playing = false;
  duration = 900;
  beatMap: BeatMap | null = null;
  show: Show | null = null;
  muted = false;
  volume = 0.45;
  align: AlignStats = { lastOverShootMs: 0, maxOverShootMs: 0, crossings: 0, fps: 60, frameMs: 16.67 };

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private controller: MusicController | null = null;
  private anchorPerf = 0;
  private startPos = 0;
  private ctxAnchor = 0;
  private clockRaf = 0;
  private lastBeatIdx = -2;
  private listeners = new Set<TickListener>();
  private stateListeners = new Set<() => void>();
  onEnded: (() => void) | null = null;

  addTickListener(fn: TickListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  addStateListener(fn: () => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }
  private emitState(): void {
    this.stateListeners.forEach((f) => f());
  }
  private emitTick(): void {
    const t = this.time;
    this.listeners.forEach((f) => f(t));
  }

  setShow(show: Show): void {
    this.show = show;
    this.duration = show.duration;
    this.beatMap = show.music.beatMap;
    if (!this.playing) this.time = Math.min(this.time, show.duration);
  }

  /** 实时节目时间(每帧调用, 不依赖缓存) */
  now(): number {
    if (!this.playing) return this.time;
    return Math.min(this.duration, this.startPos + (performance.now() - this.anchorPerf) / 1000);
  }

  /** 帧级对齐测量: 播放中拍点跨越时记录相对精确拍时间的过冲; 暂停/拖动只同步基线 */
  trackAlign(t: number): void {
    if (!this.beatMap) return;
    const beats = this.beatMap.beats;
    const idx = beatIndexAt(beats, t);
    if (!this.playing) {
      this.lastBeatIdx = idx;
      return;
    }
    if (idx > this.lastBeatIdx && idx >= 0) {
      const over = Math.max(0, (t - beats[idx]) * 1000);
      this.align.lastOverShootMs = Math.round(over * 10) / 10;
      this.align.maxOverShootMs = Math.max(this.align.maxOverShootMs, over);
      this.align.crossings++;
    }
    this.lastBeatIdx = idx;
  }

  setFps(fps: number): void {
    this.align.fps = Math.round(fps);
    this.align.frameMs = Math.round((1000 / Math.max(1, fps)) * 10) / 10;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }
  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.ctx && !this.muted) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  private async ensureAudio(): Promise<AudioContext> {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 6;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  private playGen = 0;

  async play(from?: number): Promise<void> {
    if (this.playing || !this.show) return;
    const p = Math.max(0, Math.min(this.duration - 0.05, from ?? this.time));
    const gen = ++this.playGen;
    this.stopController();

    // 视觉时钟立即启动(不等待音频, 保证画面/对齐时钟不被 AudioContext 阻塞)
    this.startPos = p;
    this.anchorPerf = performance.now();
    this.time = p;
    this.playing = true;
    this.lastBeatIdx = beatIndexAt(this.beatMap?.beats ?? [], p);
    this.align.maxOverShootMs = 0;
    this.align.lastOverShootMs = 0;
    this.align.crossings = 0;
    this.startClockLoop();
    this.emitState();

    void this.startMusicAt(p, gen);
  }

  /** 启动/重建音乐控制器(音频失败不影响视觉预演) */
  private async startMusicAt(p: number, gen: number): Promise<void> {
    if (!this.show) return;
    let ctx: AudioContext;
    try {
      ctx = await this.ensureAudio();
    } catch (e) {
      console.warn('AudioContext 初始化失败:', e);
      return;
    }
    if (gen !== this.playGen || !this.playing || !this.master) return;
    this.ctxAnchor = ctx.currentTime + 0.02;
    const mg = ctx.createGain();
    mg.gain.value = 1;
    mg.connect(this.master);
    try {
      if (this.show.music.mode === 'procedural') {
        const seq = new ProceduralSequencer(ctx, mg, this.show, p, this.ctxAnchor);
        this.controller = seq;
        seq.start();
      } else {
        const buf = await this.loadFileBuffer(this.show);
        if (gen !== this.playGen || !this.playing) { try { mg.disconnect(); } catch { /* noop */ } return; }
        if (buf) this.controller = new FilePlayer(ctx, buf, mg, p, this.ctxAnchor);
        else this.controller = { stop: () => { try { mg.disconnect(); } catch { /* noop */ } } };
      }
    } catch (e) {
      console.warn('音乐控制器启动失败:', e);
      try { mg.disconnect(); } catch { /* noop */ }
    }
  }

  private startClockLoop(): void {
    cancelAnimationFrame(this.clockRaf);
    const loop = () => {
      if (!this.playing) return;
      this.time = this.now();
      if (this.time >= this.duration - 0.02) {
        this.time = this.duration;
        this.pause();
        this.onEnded?.();
        return;
      }
      this.trackAlign(this.time);
      this.emitTick();
      this.clockRaf = requestAnimationFrame(loop);
    };
    this.clockRaf = requestAnimationFrame(loop);
  }

  pause(): void {
    if (!this.playing) return;
    this.playGen++;
    this.time = this.now();
    this.playing = false;
    cancelAnimationFrame(this.clockRaf);
    this.stopController();
    this.emitState();
  }

  async toggle(): Promise<void> {
    if (this.playing) this.pause();
    else await this.play();
  }

  seek(t: number): void {
    const wasPlaying = this.playing;
    this.time = Math.max(0, Math.min(this.duration, t));
    this.lastBeatIdx = beatIndexAt(this.beatMap?.beats ?? [], this.time);
    if (wasPlaying && this.show) {
      // 以新位置重建时钟锚点与音乐控制器
      const gen = ++this.playGen;
      this.stopController();
      this.startPos = this.time;
      this.anchorPerf = performance.now();
      if (this.ctx) this.ctxAnchor = this.ctx.currentTime + 0.02;
      void this.startMusicAt(this.time, gen);
    }
    this.emitTick();
    this.emitState();
  }

  stop(): void {
    this.pause();
    this.time = 0;
    this.emitTick();
    this.emitState();
  }

  private stopController(): void {
    if (this.controller) {
      try { this.controller.stop(); } catch { /* noop */ }
      this.controller = null;
    }
  }

  /** 导入音频解码缓存(导入时可直接塞入) */
  setAudioBuffer(assetKey: string, buf: AudioBuffer): void {
    audioBufferCache.set(assetKey, buf);
  }

  async loadFileBuffer(show: Show): Promise<AudioBuffer | null> {
    const key = show.music.assetKey;
    if (!key) return null;
    const cached = audioBufferCache.get(key);
    if (cached) return cached;
    try {
      const blob = await db.getAsset(key);
      if (!blob) return null;
      const ctx = await this.ensureAudio();
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      audioBufferCache.set(key, buf);
      return buf;
    } catch (e) {
      console.warn('音频解码失败', e);
      return null;
    }
  }
}

export const transport = new Transport();
