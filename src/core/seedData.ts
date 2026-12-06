// 测试节目种子数据（纯数据 + 纯函数，不依赖浏览器 API，可单测）
// 一台 15 分钟节目 = 三段各 5 分钟；古镇湖面场地 + 全套设备 + 节拍对齐轨道
import type {
  BeatPoint,
  FountainDevice,
  LightDevice,
  Projector,
  Show,
  ShowSegment,
  Track,
  Venue,
} from '../types';
import { uid } from '../types';
import { hslToHex, rng } from './math';
import { synthBeatPoints, type SynthParams } from './audioSynth';
import { upsertCue } from './timeline';

export const SEGMENT_DURATION = 300; // 5 分钟

export const SEGMENT_SYNTH: SynthParams[] = [
  { bpm: 72, root: 57, scale: [0, 3, 5, 7, 10], seed: 20260101, duration: SEGMENT_DURATION, style: 0 },
  { bpm: 104, root: 60, scale: [0, 2, 3, 5, 7, 9, 10], seed: 20260202, duration: SEGMENT_DURATION, style: 1 },
  { bpm: 128, root: 62, scale: [0, 2, 4, 7, 9], seed: 20260303, duration: SEGMENT_DURATION, style: 2 },
];

export function buildVenue(): Venue {
  // 120m × 80m 不规则湖面，岸线带古建凸凹
  const shoreline = [
    { x: -60, y: -34 },
    { x: -42, y: -40 },
    { x: -18, y: -37 },
    { x: 6, y: -41 },
    { x: 30, y: -36 },
    { x: 52, y: -39 },
    { x: 62, y: -26 },
    { x: 58, y: -6 },
    { x: 63, y: 14 },
    { x: 55, y: 32 },
    { x: 34, y: 38 },
    { x: 10, y: 35 },
    { x: -14, y: 40 },
    { x: -38, y: 36 },
    { x: -58, y: 30 },
    { x: -63, y: 10 },
    { x: -59, y: -12 },
  ];
  return {
    id: 'venue_guzhen',
    name: '古镇景区·映月湖',
    shoreline,
    waterLevel: 0,
    seats: [
      { id: 'seat_a', name: '观众席 A（正面贵宾区）', pos: { x: 0, y: 46 } },
      { id: 'seat_b', name: '观众席 B（东侧看台）', pos: { x: 48, y: 30 } },
      { id: 'seat_c', name: '观众席 C（西侧亲水台）', pos: { x: -48, y: 26 } },
      { id: 'seat_d', name: '观众席 D（北岸画舫）', pos: { x: -20, y: -46 } },
    ],
  };
}

export function buildFountains(): FountainDevice[] {
  const list: FountainDevice[] = [];
  // 8 个直流喷头：湖面中央一字排开
  for (let i = 0; i < 8; i++) {
    list.push({
      id: `f_straight_${i + 1}`,
      name: `直流 ${i + 1}号`,
      type: 'straight',
      pos: { x: -31.5 + i * 9, y: 4 },
      heading: 0,
      maxHeight: 18 + (i % 3) * 3,
      swayAmplitude: 0,
      swayRate: 0,
      width: 0.4,
    });
  }
  // 4 个摇摆喷头：直流阵列两侧
  for (let i = 0; i < 4; i++) {
    list.push({
      id: `f_sway_${i + 1}`,
      name: `摇摆 ${i + 1}号`,
      type: 'sway',
      pos: { x: i < 2 ? -40 : 40, y: i % 2 === 0 ? -8 : 12 },
      heading: i < 2 ? Math.PI / 2 : -Math.PI / 2,
      maxHeight: 14,
      swayAmplitude: 0.5,
      swayRate: 0.5,
      width: 0.5,
    });
  }
  // 2 个雾化喷头：前场烘托
  list.push(
    {
      id: 'f_mist_1',
      name: '雾化 1号',
      type: 'mist',
      pos: { x: -22, y: 22 },
      heading: 0,
      maxHeight: 3,
      swayAmplitude: 0,
      swayRate: 0,
      width: 8,
    },
    {
      id: 'f_mist_2',
      name: '雾化 2号',
      type: 'mist',
      pos: { x: 22, y: 22 },
      heading: 0,
      maxHeight: 3,
      swayAmplitude: 0,
      swayRate: 0,
      width: 8,
    },
  );
  // 2 个水幕喷头：后区左右各一，幕布面向观众（法向 +Y）
  list.push(
    {
      id: 'f_screen_1',
      name: '主水幕（西）',
      type: 'screen',
      pos: { x: -24, y: -22 },
      heading: Math.PI / 2,
      maxHeight: 24,
      swayAmplitude: 0,
      swayRate: 0,
      width: 30,
    },
    {
      id: 'f_screen_2',
      name: '副水幕（东）',
      type: 'screen',
      pos: { x: 24, y: -22 },
      heading: Math.PI / 2,
      maxHeight: 20,
      swayAmplitude: 0,
      swayRate: 0,
      width: 24,
    },
  );
  return list;
}

export function buildProjectors(screens: FountainDevice[]): Projector[] {
  return screens.map((s, i) => ({
    id: `proj_${i + 1}`,
    name: i === 0 ? '主投影机 20000lm' : '副投影机 15000lm',
    pos: { x: s.pos.x, y: s.pos.y + 42 },
    lumens: i === 0 ? 20000 : 15000,
    // 40mm 中长焦：43m 处画面约 39m，与 30/24m 水幕宽度匹配（比值 1.3~1.6）
    lensMm: 40,
    pitchDeg: 18,
    yawDeg: i === 0 ? -8 : 8,
    targetScreenId: s.id,
    imageId: i === 0 ? 'img_ink' : 'img_koi',
    brightness: 1,
  }));
}

export function buildLights(): LightDevice[] {
  const list: LightDevice[] = [];
  const colors = ['#ff4d6d', '#ffd166', '#4cc9f0', '#9d4edd', '#06d6a0'];
  // 8 台摇头灯：沿南岸
  for (let i = 0; i < 8; i++) {
    list.push({
      id: `light_mh_${i + 1}`,
      name: `摇头灯 ${i + 1}号`,
      type: 'movingHead',
      pos: { x: -42 + i * 12, y: 30 + (i % 2) * 3 },
      height: 4,
      color: colors[i % colors.length],
      panDeg: (i - 3.5) * 12,
      tiltDeg: 35,
      power: 0.85,
    });
  }
  // 4 台激光：水幕两侧
  const laserPos = [
    { x: -44, y: -18 },
    { x: -8, y: -26 },
    { x: 8, y: -26 },
    { x: 44, y: -18 },
  ];
  laserPos.forEach((p, i) => {
    list.push({
      id: `light_laser_${i + 1}`,
      name: `激光 ${i + 1}号`,
      type: 'laser',
      pos: p,
      height: 3,
      color: ['#00e5ff', '#ff00e5', '#39ff14', '#ff3131'][i],
      panDeg: (i - 1.5) * 20,
      tiltDeg: 25,
      power: 800,
    });
  });
  return list;
}

function buildSegments(): { segments: ShowSegment[]; beatsBySeg: BeatPoint[][] } {
  const beatsBySeg: BeatPoint[][] = [];
  const segments: ShowSegment[] = SEGMENT_SYNTH.map((synth, i) => {
    const beats = synthBeatPoints(synth);
    beatsBySeg.push(beats);
    return {
      id: `seg_${i + 1}`,
      name: ['第一段 · 水墨开篇', '第二段 · 锦鲤律动', '第三段 · 焰火终章'][i],
      start: i * SEGMENT_DURATION,
      duration: SEGMENT_DURATION,
      synth: { bpm: synth.bpm, root: synth.root, scale: synth.scale, seed: synth.seed },
      audioId: `audio_seg_${i + 1}`,
      beats,
    };
  });
  return { segments, beatsBySeg };
}

/**
 * 生成完整时间轴。所有关键帧时刻均取自节拍点（bar 边界 = 每 4 拍），
 * 因此动作与音乐的时间差在数据层即为 0，播放时仅受单帧量化影响（< 1 帧）。
 */
export function buildShow(
  fountains: FountainDevice[],
  lights: LightDevice[],
  projectors: Projector[],
): Show {
  const { segments, beatsBySeg } = buildSegments();
  const tracks: Track[] = [];

  segments.forEach((seg, si) => {
    const beats = beatsBySeg[si];
    const barCount = Math.floor(beats.length / 4);
    // 直接返回节目绝对时间（段起点 + 段内节拍），统一取整到毫秒，杜绝浮点漂移
    const barT = (bar: number, beatInBar = 0): number | undefined => {
      const b = beats[bar * 4 + beatInBar];
      return b ? Math.round((seg.start + b.t) * 1000) / 1000 : undefined;
    };
    const rand = rng(SEGMENT_SYNTH[si].seed + 77);
    const style = SEGMENT_SYNTH[si].style;

    // ---- 喷泉轨道 ----
    for (const f of fountains) {
      const heightTrack = newTrack(f.id, 'fountain', 'height');
      const flowTrack = newTrack(f.id, 'fountain', 'flow');
      for (let bar = 0; bar < barCount; bar++) {
        const t = barT(bar);
        if (t === undefined) break;
        let h: number, flow: number;
        if (f.type === 'screen') {
          h = f.maxHeight * (style === 0 ? 0.8 : style === 1 ? 0.9 : 1);
          flow = 0.9;
        } else if (f.type === 'mist') {
          h = f.maxHeight * (0.6 + 0.4 * Math.sin(bar / 2));
          flow = 0.5 + 0.4 * ((bar + si) % 3 === 0 ? 1 : 0.4);
        } else {
          // 风格化高度曲线：缓起 / 波浪 / 满高爆发
          const wave = style === 0 ? 0.45 + 0.25 * Math.sin(bar * 0.5)
            : style === 1 ? 0.5 + 0.35 * Math.sin(bar * 1.3 + (f.pos.x))
            : 0.75 + 0.25 * ((bar % 4 === 0) ? 1 : 0.5 + rand() * 0.3);
          h = f.maxHeight * Math.max(0.15, wave);
          flow = f.type === 'sway' ? 0.7 + 0.3 * (bar % 2) : 0.6 + 0.4 * rand();
        }
        upsertCue(heightTrack, t, Math.round(h * 100) / 100, 'smooth');
        upsertCue(flowTrack, t, Math.round(flow * 100) / 100, 'linear');
      }
      tracks.push(heightTrack, flowTrack);

      if (f.type === 'sway') {
        const swayTrack = newTrack(f.id, 'fountain', 'swayAngle');
        for (let bar = 0; bar < barCount; bar++) {
          for (let q = 0; q < 4; q++) {
            const t = barT(bar, q);
            if (t === undefined) break;
            // 每拍左右换向，step 保证到点即转
            const ang = f.swayAmplitude * (q % 2 === 0 ? 1 : -1) * (style === 2 ? 1.2 : 1);
            upsertCue(swayTrack, t, Math.round(ang * 1000) / 1000, 'step');
          }
        }
        tracks.push(swayTrack);
      }
    }

    // ---- 灯光 / 激光轨道 ----
    for (const l of lights) {
      const panTrack = newTrack(l.id, 'light', 'pan');
      const tiltTrack = newTrack(l.id, 'light', 'tilt');
      const intTrack = newTrack(l.id, 'light', 'intensity');
      const colorTrack = newTrack(l.id, 'light', 'color');
      for (let bar = 0; bar < barCount; bar++) {
        const t = barT(bar);
        if (t === undefined) break;
        const sweep = style === 0 ? 0.25 : style === 1 ? 0.6 : 1;
        const pan = l.panDeg + Math.sin(bar * (0.5 + si * 0.25) + l.pos.x) * 45 * sweep;
        const tilt = 20 + 25 * Math.abs(Math.cos(bar * 0.7 + l.pos.y * 0.1));
        const intensity = l.type === 'laser'
          ? (style === 2 ? (bar % 2 === 0 ? 1 : 0.7) : style === 1 ? 0.65 : 0.3)
          : 0.4 + 0.5 * Math.abs(Math.sin(bar * 0.8 + si));
        const hue = (bar * (style === 2 ? 0.12 : 0.05) + si * 0.33 + (l.pos.x + 60) / 120) % 1;
        upsertCue(panTrack, t, Math.round(pan * 10) / 10, 'smooth');
        upsertCue(tiltTrack, t, Math.round(tilt * 10) / 10, 'smooth');
        upsertCue(intTrack, t, Math.round(intensity * 100) / 100, 'step');
        upsertCue(colorTrack, t, hslToHex(hue, 0.85, 0.6), 'step');
      }
      tracks.push(panTrack, tiltTrack, intTrack, colorTrack);
    }

    // ---- 投影机亮度（段落情绪） ----
    for (const p of projectors) {
      const bTrack = newTrack(p.id, 'projector', 'projectorBrightness');
      const base = style === 0 ? 0.7 : style === 1 ? 0.85 : 1;
      upsertCue(bTrack, seg.start, base, 'smooth');
      // 段末 4 小节（16 拍）渐强过渡，时刻取节拍网格上的点，保证零对齐误差
      if (si < 2 && beats.length > 16) {
        const fadeBar = barCount - 4;
        const fadeT = barT(fadeBar);
        if (fadeT !== undefined) upsertCue(bTrack, fadeT, 1, 'smooth');
      }
      tracks.push(bTrack);
    }
  });

  return {
    id: 'show_guzhen_night',
    name: '古镇夜影·水幕大典（测试节目 3×5min）',
    duration: SEGMENT_DURATION * 3,
    segments,
    tracks,
    updatedAt: 0,
  };
}

function newTrack(deviceId: string, deviceKind: Track['deviceKind'], param: Track['param']): Track {
  return { id: uid('trk'), deviceId, deviceKind, param, cues: [] };
}
