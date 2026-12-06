// 时间轴求值引擎：关键帧采样，结果按设备/参数索引，供渲染器在每帧任意时刻求值
import type { Cue, ParamName, ParamValue, Track } from '../types';
import { clamp, smoothstep } from './math';

export type SampleState = Map<string, ParamValue>; // key = `${deviceId}:${param}`

export function cueKey(deviceId: string, param: ParamName): string {
  return `${deviceId}:${param}`;
}

function easeAlpha(ease: Cue['ease'], raw: number): number {
  switch (ease) {
    case 'step':
      return 0;
    case 'linear':
      return raw;
    case 'smooth':
      return smoothstep(clamp(raw, 0, 1));
  }
}

function lerpValue(a: ParamValue, b: ParamValue, alpha: number): ParamValue {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * alpha;
  // 颜色 / 字符串：线性段取前值，到点切换
  return alpha >= 1 ? b : a;
}

/**
 * 在任意时刻 t（秒，浮点）采样整条时间轴。
 * 纯函数、零分配热路径之外只做一次 Map 构建；渲染循环每帧调用。
 */
export function sampleTimeline(tracks: Track[], t: number, out: SampleState): SampleState {
  out.clear();
  for (const track of tracks) {
    const cues = track.cues;
    if (cues.length === 0) continue;
    let value: ParamValue;
    if (t <= cues[0].t) {
      value = cues[0].value;
    } else if (t >= cues[cues.length - 1].t) {
      value = cues[cues.length - 1].value;
    } else {
      // 二分定位 t 所在的关键帧区间
      let lo = 0;
      let hi = cues.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cues[mid].t <= t) lo = mid;
        else hi = mid;
      }
      const a = cues[lo];
      const b = cues[hi];
      const span = b.t - a.t;
      const raw = span > 0 ? (t - a.t) / span : 1;
      value = lerpValue(a.value, b.value, easeAlpha(a.ease, raw));
    }
    out.set(cueKey(track.deviceId, track.param), value);
  }
  return out;
}

export function numParam(state: SampleState, deviceId: string, param: ParamName, fallback = 0): number {
  const v = state.get(cueKey(deviceId, param));
  return typeof v === 'number' ? v : fallback;
}

export function strParam(state: SampleState, deviceId: string, param: ParamName, fallback = ''): string {
  const v = state.get(cueKey(deviceId, param));
  return typeof v === 'string' ? v : fallback;
}

/** 往轨道上插入/覆盖同一时刻（容差 1ms）的关键帧 */
export function upsertCue(track: Track, t: number, value: ParamValue, ease: Cue['ease'] = 'smooth'): void {
  const eps = 0.001;
  const existing = track.cues.find((c) => Math.abs(c.t - t) < eps);
  if (existing) {
    existing.value = value;
    existing.ease = ease;
  } else {
    track.cues.push({ id: `cue_${Math.random().toString(36).slice(2, 10)}`, t, value, ease });
    track.cues.sort((a, b) => a.t - b.t);
  }
}

/**
 * 节拍对齐量化：把给定时间吸附到最近节拍点。
 * 返回的时间直接用于 upsertCue，保证动作点与节拍点的时间差为 0（小于一帧）。
 */
export function quantizeToBeat(t: number, beats: { t: number }[], maxSnapSec = 0.12): number {
  let best = t;
  let bestDist = maxSnapSec;
  for (const b of beats) {
    const d = Math.abs(b.t - t);
    if (d < bestDist) {
      bestDist = d;
      best = b.t;
    }
  }
  return best;
}
