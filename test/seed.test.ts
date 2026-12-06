import { describe, expect, it } from 'vitest';
import {
  buildFountains,
  buildLights,
  buildProjectors,
  buildShow,
  buildVenue,
  SEGMENT_DURATION,
} from '../src/core/seedData';
import { synthBeatPoints } from '../src/core/audioSynth';

describe('测试节目种子数据', () => {
  const venue = buildVenue();
  const fountains = buildFountains();
  const projectors = buildProjectors(fountains.filter((f) => f.type === 'screen'));
  const lights = buildLights();
  const show = buildShow(fountains, lights, projectors);

  it('场地包含岸线与 4 个观众席', () => {
    expect(venue.shoreline.length).toBeGreaterThanOrEqual(8);
    expect(venue.seats).toHaveLength(4);
  });

  it('四类喷头齐全，含 2 个水幕', () => {
    const types = new Set(fountains.map((f) => f.type));
    expect(types).toEqual(new Set(['straight', 'sway', 'mist', 'screen']));
    expect(fountains.filter((f) => f.type === 'screen')).toHaveLength(2);
  });

  it('每台投影机对准一个存在的水幕', () => {
    const ids = new Set(fountains.map((f) => f.id));
    for (const p of projectors) expect(ids.has(p.targetScreenId)).toBe(true);
  });

  it('节目为三段各 5 分钟，总时长 15 分钟', () => {
    expect(show.segments).toHaveLength(3);
    for (const seg of show.segments) expect(seg.duration).toBe(SEGMENT_DURATION);
    expect(show.duration).toBe(SEGMENT_DURATION * 3);
  });

  it('所有关键帧时刻都精确落在节拍点上（对齐误差 0）', () => {
    const beatSet = new Set<number>();
    for (const seg of show.segments) {
      for (const b of seg.beats) beatSet.add(Math.round((seg.start + b.t) * 1000) / 1000);
    }
    let checked = 0;
    for (const track of show.tracks) {
      for (const cue of track.cues) {
        // 投影机轨道含段末过渡帧，同样来自节拍网格
        expect(beatSet.has(Math.round(cue.t * 1000) / 1000)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('每段节拍点数量与 BPM 一致', () => {
    show.segments.forEach((seg, i) => {
      const expected = Math.floor(SEGMENT_DURATION / (60 / [72, 104, 128][i]));
      expect(seg.beats.length).toBe(expected);
    });
  });

  it('合成节拍点是确定性的（同参数同结果）', () => {
    const params = { bpm: 120, root: 60, scale: [0], seed: 1, duration: 10, style: 2 as const };
    const a = synthBeatPoints(params);
    const b = synthBeatPoints(params);
    expect(a).toEqual(b);
    expect(a[1].t).toBeCloseTo(0.5, 3); // 120 BPM -> 0.5s/拍
  });
});
