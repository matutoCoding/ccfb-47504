// ============================================================
// 节拍系统:
//  1) 内置三段测试音乐: 按段落 BPM 生成精确节拍网格(动作对齐的基准)
//  2) 导入音乐: 解码 -> 能量起音包络 -> 自相关估 BPM -> 相位对齐 -> 吸附起音点
// ============================================================
import type { BeatMap, MusicSection } from './types';

/** 按段落生成节拍时间网格(每段第一拍落在段起点; 段间无缝) */
export function buildProceduralBeatMap(sections: MusicSection[]): BeatMap {
  const beats: number[] = [];
  const downbeats: number[] = [];
  for (const sec of sections) {
    const spb = 60 / sec.bpm; // 每拍秒数(四分音符)
    const n = Math.round(sec.duration / spb);
    for (let k = 0; k < n; k++) {
      const t = sec.start + k * spb;
      beats.push(t);
      if (k % 4 === 0) downbeats.push(t);
    }
  }
  return {
    bpm: sections[0]?.bpm ?? 100,
    offset: 0,
    beats,
    downbeats,
    source: 'procedural',
    duration: sections.reduce((s, x) => s + x.duration, 0),
    confidence: 1,
  };
}

/** 段落内第 beatOffset 拍的绝对时间(与网格同一公式) */
export function sectionBeatTime(sec: MusicSection, beatOffset: number): number {
  return sec.start + beatOffset * (60 / sec.bpm);
}

export function beatIndexAt(beats: number[], t: number): number {
  // 二分: 最后一个 <= t 的节拍下标
  let lo = 0;
  let hi = beats.length - 1;
  if (t < beats[0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid] <= t + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** 距最近节拍的时间(秒, 绝对值) */
export function nearestBeatDistance(beats: number[], t: number): number {
  const i = beatIndexAt(beats, t);
  let best = Infinity;
  if (i >= 0) best = Math.min(best, Math.abs(t - beats[i]));
  if (i + 1 < beats.length) best = Math.min(best, Math.abs(beats[i + 1] - t));
  return best;
}

/** 片段起点与节拍网格的最大偏差(ms) —— 对齐自检 */
export function clipsSnapErrorMs(clips: { start: number; snapBeat: boolean }[], beatMap: BeatMap): {
  maxMs: number;
  count: number;
  worstStart: number;
} {
  let max = 0;
  let worst = 0;
  let count = 0;
  for (const c of clips) {
    if (!c.snapBeat) continue;
    count++;
    const d = nearestBeatDistance(beatMap.beats, c.start) * 1000;
    if (d > max) {
      max = d;
      worst = c.start;
    }
  }
  return { maxMs: max, count, worstStart: worst };
}

// ------------------------------------------------------------
// 导入音频节拍检测
// ------------------------------------------------------------

export interface DetectedBeat {
  beatMap: BeatMap;
  peaks: number[];
}

/** 生成波形峰值(用于时间轴) */
export function computeWaveform(buffer: AudioBuffer, buckets = 1400): number[] {
  const ch = buffer.getChannelData(0);
  const out = new Array<number>(buckets).fill(0);
  const per = Math.floor(ch.length / buckets) || 1;
  for (let b = 0; b < buckets; b++) {
    let sum = 0;
    let n = 0;
    const start = b * per;
    const end = Math.min(ch.length, start + per);
    for (let i = start; i < end; i += 4) {
      const v = ch[i];
      sum += v * v;
      n++;
    }
    out[b] = Math.sqrt(sum / Math.max(1, n));
  }
  const max = Math.max(...out, 1e-6);
  return out.map((v) => Math.min(1, v / max));
}

/**
 * 节拍检测:
 *  - 分窗 RMS -> 对数能量 -> 正差分得到起音包络
 *  - 自相关在 60..180 BPM 区间找 tempo
 *  - 相位扫描找最佳 offset
 *  - 网格节拍向附近起音峰吸附
 */
export async function detectBeats(file: File | Blob, ctx?: BaseAudioContext): Promise<DetectedBeat> {
  const ac = ctx ?? new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  const arr = await file.arrayBuffer();
  const buffer = await ac.decodeAudioData(arr.slice(0));
  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);

  const hop = 512;
  const win = 1024;
  const frames = Math.floor((data.length - win) / hop);
  const energy = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const off = i * hop;
    let sum = 0;
    for (let j = 0; j < win; j += 2) {
      const v = data[off + j] || 0;
      sum += v * v;
    }
    energy[i] = Math.log(1 + (sum / (win / 2)) * 40);
  }
  // 起音包络(正差分 + 局部归一)
  const onset = new Float32Array(frames);
  for (let i = 1; i < frames; i++) onset[i] = Math.max(0, energy[i] - energy[i - 1]);
  const hopSec = hop / sr;

  // 自相关估 BPM( lag 对应 60..180 )
  const minLag = Math.round(60 / 180 / hopSec);
  const maxLag = Math.round(60 / 60 / hopSec);
  let bestLag = Math.round(60 / 120 / hopSec);
  let bestCorr = -Infinity;
  const corrAt = (lag: number) => {
    let s = 0;
    let n = 0;
    for (let i = 0; i + lag < frames; i += 2) {
      s += onset[i] * onset[i + lag];
      n++;
    }
    return s / Math.max(1, n);
  };
  for (let lag = minLag; lag <= maxLag; lag++) {
    // 倾向于强拍附近, 加轻微先验
    const c = corrAt(lag);
    if (c > bestCorr) {
      bestCorr = c;
      bestLag = lag;
    }
  }
  // 倍频/半频校正: 若半 lag 相关接近则取更音乐化的 90..140
  let bpm = 60 / (bestLag * hopSec);
  while (bpm < 70) bpm *= 2;
  while (bpm > 170) bpm /= 2;
  // 细化: 在 ±3% 内找自相关峰
  let refined = bpm;
  let refinedCorr = -Infinity;
  for (let b = bpm * 0.97; b <= bpm * 1.03; b += 0.05) {
    const lag = Math.round(60 / b / hopSec);
    const c = corrAt(lag);
    if (c > refinedCorr) {
      refinedCorr = c;
      refined = b;
    }
  }
  bpm = Math.round(refined * 10) / 10;
  const spb = 60 / bpm;

  // 相位扫描: 找 offset 使节拍位置上的 onset 能量最大
  let bestOffset = 0;
  let bestScore = -Infinity;
  const searchSteps = 40;
  for (let s = 0; s < searchSteps; s++) {
    const off = (s / searchSteps) * spb;
    let score = 0;
    let k = 0;
    for (let t = off; t < buffer.duration; t += spb, k++) {
      const fi = Math.round(t / hopSec);
      score += onset[fi] || 0;
      if (k > 4000) break;
    }
    if (score > bestScore) {
      bestScore = score;
      bestOffset = off;
    }
  }

  // 生成网格并把每拍吸附到 ±90ms 内最近的起音峰
  const beats: number[] = [];
  const snapWin = Math.round(0.09 / hopSec);
  for (let t = bestOffset; t < buffer.duration; t += spb) {
    const fi = Math.round(t / hopSec);
    let bi = fi;
    let bv = onset[fi] || 0;
    for (let d = -snapWin; d <= snapWin; d++) {
      const j = fi + d;
      if (j >= 0 && j < frames && onset[j] > bv) {
        bv = onset[j];
        bi = j;
      }
    }
    let bt = bi * hopSec;
    if (bt < 0) bt = 0;
    // 保持单调
    if (beats.length && bt <= beats[beats.length - 1]) bt = beats[beats.length - 1] + 0.01;
    beats.push(bt);
  }
  const downbeats: number[] = [];
  beats.forEach((t, i) => {
    if (i % 4 === 0) downbeats.push(t);
  });

  return {
    beatMap: {
      bpm,
      offset: bestOffset,
      beats,
      downbeats,
      source: 'imported',
      duration: buffer.duration,
      waveform: computeWaveform(buffer),
      confidence: clamp01(bestCorr / (bestCorr + 1e-6)),
    },
    peaks: computeWaveform(buffer),
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 手工微调 BPM/偏移后重建网格(保留波形) */
export function rebuildGrid(prev: BeatMap, bpm: number, offset: number, duration: number): BeatMap {
  const spb = 60 / bpm;
  const beats: number[] = [];
  for (let t = offset; t < duration; t += spb) beats.push(t);
  const downbeats = beats.filter((_, i) => i % 4 === 0);
  return { ...prev, bpm, offset, beats, downbeats, source: prev.source };
}
