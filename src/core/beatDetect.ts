// 节拍检测：离线解码 -> 频谱通量 onset 检测 -> 自相关估计 BPM -> 节拍格点回贴
import type { BeatPoint } from '../types';

export interface BeatDetectOptions {
  /** 期望 BPM 搜索区间（水幕秀常用 70~160） */
  bpmMin?: number;
  bpmMax?: number;
}

/**
 * 对任意音频文件做节拍点检测，返回相对开头的秒级时间点。
 * 全程离线分析，不依赖播放状态。
 */
export async function detectBeats(blob: Blob, opts: BeatDetectOptions = {}): Promise<{
  beats: BeatPoint[];
  duration: number;
  sampleRate: number;
}> {
  const arrayBuf = await blob.arrayBuffer();
  const AC: typeof OfflineAudioContext =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  // 先按文件自带采样率解码
  const probe = new AC(1, 1, 44100);
  const decoded = await probe.decodeAudioData(arrayBuf.slice(0));
  const duration = decoded.duration;
  const sampleRate = decoded.sampleRate;

  const mono = toMono(decoded);
  const fftSize = 1024;
  const hop = 512;
  const frames = Math.floor((mono.length - fftSize) / hop);
  if (frames < 8) {
    return { beats: [], duration, sampleRate };
  }

  // 1) 每帧幅度谱（Han 窗 + 简易 DFT 能量带，避免引入 FFT 依赖，24 个 Bark 风格频带）
  const bands = 24;
  const flux = new Float32Array(frames);
  const prevBand = new Float32Array(bands);
  const hannWin = makeHann(fftSize);
  for (let f = 0; f < frames; f++) {
    const band = spectralBands(mono, f * hop, fftSize, hannWin, bands, sampleRate);
    let d = 0;
    for (let b = 0; b < bands; b++) {
      const diff = band[b] - prevBand[b];
      if (diff > 0) d += diff; // 只取正向能量变化（spectral flux）
    }
    flux[f] = d;
    prevBand.set(band);
  }

  // 2) 自适应阈值（局部均值 + 峰值因子）得到 onset 峰
  const frameRate = sampleRate / hop;
  const onsets = peakPick(flux, frameRate);

  // 3) onset 间隔直方图 + 自相关估计 BPM
  const bpmMin = opts.bpmMin ?? 60;
  const bpmMax = opts.bpmMax ?? 180;
  const bpm = estimateBpm(onsets, flux, frameRate, bpmMin, bpmMax);

  // 4) 以最强 onset 为锚，按 BPM 格点回贴，输出节拍点
  const beats = buildBeatGrid(onsets, flux, frameRate, bpm, duration);
  return { beats, duration, sampleRate };
}

function toMono(buf: AudioBuffer): Float32Array {
  const n = buf.length;
  const out = new Float32Array(n);
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) out[i] += data[i] / buf.numberOfChannels;
  }
  return out;
}

function makeHann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  return w;
}

/** 24 个对数频带的能量，用 Goertzel 风格的单频点采样（每带取代表频率） */
function spectralBands(
  signal: Float32Array,
  start: number,
  fftSize: number,
  win: Float32Array,
  bands: number,
  sampleRate: number,
): Float32Array {
  const out = new Float32Array(bands);
  const nyquist = sampleRate / 2;
  for (let b = 0; b < bands; b++) {
    const f = 30 * Math.pow(nyquist / 30, (b + 0.5) / bands); // 对数分布 30Hz..Nyquist
    const k = Math.round((f * fftSize) / sampleRate);
    if (k <= 0 || k >= fftSize / 2) continue;
    let re = 0;
    let im = 0;
    const w = (2 * Math.PI * k) / fftSize;
    const maxN = Math.min(fftSize, signal.length - start);
    for (let n = 0; n < maxN; n++) {
      const s = signal[start + n] * win[n];
      re += s * Math.cos(w * n);
      im -= s * Math.sin(w * n);
    }
    out[b] = Math.log(1 + Math.hypot(re, im) / fftSize);
  }
  return out;
}

/** 局部中值阈值 + 3 帧最小间距的峰值拾取 */
function peakPick(flux: Float32Array, frameRate: number): number[] {
  const frames = flux.length;
  const win = Math.max(3, Math.round(frameRate * 0.18)); // 180ms 局部窗
  const peaks: number[] = [];
  const minGap = Math.max(2, Math.round(frameRate * 0.12));
  for (let i = 1; i < frames - 1; i++) {
    let sum = 0;
    const lo = Math.max(0, i - win);
    const hi = Math.min(frames, i + win + 1);
    for (let j = lo; j < hi; j++) sum += flux[j];
    const mean = sum / (hi - lo);
    if (flux[i] > mean * 1.35 && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1]) {
      if (peaks.length === 0 || i - peaks[peaks.length - 1] >= minGap) peaks.push(i);
    }
  }
  return peaks;
}

function estimateBpm(
  onsets: number[],
  flux: Float32Array,
  frameRate: number,
  bpmMin: number,
  bpmMax: number,
): number {
  if (onsets.length < 4) return 120;
  // 间隔直方图
  const hist = new Map<number, number>();
  for (let i = 0; i < onsets.length; i++) {
    for (let j = i + 1; j < Math.min(onsets.length, i + 8); j++) {
      const intervalSec = (onsets[j] - onsets[i]) / frameRate;
      let bpm = 60 / intervalSec;
      while (bpm < bpmMin) bpm *= 2;
      while (bpm > bpmMax) bpm /= 2;
      if (bpm < bpmMin || bpm > bpmMax) continue;
      const key = Math.round(bpm);
      // 权重 = 两端 onset 强度
      const w = flux[onsets[i]] + flux[onsets[j]];
      hist.set(key, (hist.get(key) ?? 0) + w);
    }
  }
  let bestBpm = 120;
  let bestScore = -1;
  for (const [bpm, score] of hist) {
    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }
  return bestBpm;
}

function buildBeatGrid(
  onsets: number[],
  flux: Float32Array,
  frameRate: number,
  bpm: number,
  duration: number,
): BeatPoint[] {
  if (onsets.length === 0) return [];
  // 找最强 onset 作为相位锚
  let anchor = onsets[0];
  let anchorStrength = -1;
  for (const o of onsets) {
    if (flux[o] > anchorStrength) {
      anchorStrength = flux[o];
      anchor = o;
    }
  }
  const period = 60 / bpm; // 秒
  const anchorT = anchor / frameRate;
  const beats: BeatPoint[] = [];
  const total = Math.ceil(duration / period) + 1;
  for (let i = -total; i <= total; i++) {
    const t = anchorT + i * period;
    if (t < 0 || t > duration) continue;
    // 格点附近是否有真实 onset 支撑，决定强度
    const frame = Math.round(t * frameRate);
    let support = 0.3;
    for (let d = -2; d <= 2; d++) {
      const idx = frame + d;
      if (idx >= 0 && idx < flux.length) support = Math.max(support, Math.min(1, flux[idx] / (anchorStrength || 1)));
    }
    beats.push({ t: round3(t), strength: round3(support) });
  }
  beats.sort((a, b) => a.t - b.t);
  return beats;
}

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}
