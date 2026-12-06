import { describe, expect, it } from 'vitest';
import { quantizeToBeat, sampleTimeline, upsertCue, cueKey } from '../src/core/timeline';
import type { Track } from '../src/types';

function makeTrack(id: string): Track {
  return { id, deviceId: 'dev1', deviceKind: 'fountain', param: 'height', cues: [] };
}

describe('时间轴求值', () => {
  it('关键帧区间二分采样 + 缓动', () => {
    const tr = makeTrack('t1');
    upsertCue(tr, 0, 0, 'linear');
    upsertCue(tr, 1, 10, 'linear');
    const out = new Map();
    sampleTimeline([tr], 0.5, out);
    expect(out.get(cueKey('dev1', 'height'))).toBe(5);
    sampleTimeline([tr], 0, out);
    expect(out.get(cueKey('dev1', 'height'))).toBe(0);
    sampleTimeline([tr], 2, out);
    expect(out.get(cueKey('dev1', 'height'))).toBe(10);
  });

  it('step 缓动在区间内保持前值', () => {
    const tr = makeTrack('t2');
    upsertCue(tr, 0, 1, 'step');
    upsertCue(tr, 1, 5, 'step');
    const out = new Map();
    sampleTimeline([tr], 0.99, out);
    expect(out.get(cueKey('dev1', 'height'))).toBe(1);
    sampleTimeline([tr], 1, out);
    expect(out.get(cueKey('dev1', 'height'))).toBe(5);
  });

  it('smooth 缓动在中点为 0.5', () => {
    const tr = makeTrack('t3');
    upsertCue(tr, 0, 0, 'smooth');
    upsertCue(tr, 2, 100, 'smooth');
    const out = new Map();
    sampleTimeline([tr], 1, out);
    // smoothstep(0.5) = 0.5
    expect(out.get(cueKey('dev1', 'height'))).toBe(50);
  });

  it('同刻关键帧 upsert 覆盖而非重复', () => {
    const tr = makeTrack('t4');
    upsertCue(tr, 1, 3, 'linear');
    upsertCue(tr, 1.0005, 9, 'linear');
    expect(tr.cues).toHaveLength(1);
    expect(tr.cues[0].value).toBe(9);
  });
});

describe('节拍量化吸附', () => {
  const beats = [0, 0.5, 1, 1.5, 2].map((t) => ({ t }));

  it('容差内吸附到最近节拍，误差归零', () => {
    const snapped = quantizeToBeat(1.02, beats);
    expect(snapped).toBe(1);
    expect(Math.abs(snapped - 1)).toBe(0);
  });

  it('超出容差保持原时间', () => {
    const snapped = quantizeToBeat(1.3, beats, 0.1);
    expect(snapped).toBe(1.3);
  });

  it('吸附后关键帧与节拍时刻完全一致（< 1 帧，60fps 帧长 16.7ms）', () => {
    const tr = makeTrack('t5');
    // 模拟鼠标点击时刻 1.013s（距离 1.0 节拍 13ms，小于一帧）
    const t = quantizeToBeat(1.013, beats, 0.12);
    upsertCue(tr, t, 8, 'step');
    const cue = tr.cues[0];
    const frameSec = 1 / 60;
    expect(Math.abs(cue.t - 1)).toBeLessThan(frameSec);
    expect(cue.t).toBe(1);
  });
});
