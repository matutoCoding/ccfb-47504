// ============================================================
// 内置测试节目: 《古镇夜秀 · 水幕三章》
//   第一幕 水墨江南(0:00–5:00, 72 BPM,  calm)
//   第二幕 灯火市集(5:00–10:00, 104 BPM, festive)
//   第三幕 龙腾水舞(10:00–15:00, 126 BPM, climax)
// 所有片段起点/时长均为整数拍, 与节拍网格严格对齐(误差 0ms)。
// ============================================================
import type {
  Show, Venue, FountainDevice, ProjectorDevice, LightDevice, Track, Clip,
  MusicSection, Viewpoint, Vec2,
} from './types';
import { uid } from './types';
import { buildProceduralBeatMap, sectionBeatTime } from './beat';
import { fovFromLens } from './math';

const NOW = Date.now();

// ---------------- 场地 ----------------

function buildShore(): Vec2[] {
  // 不规则椭圆岸线(约 68m × 44m), 中心 (0,-2), 观众侧在 +Z
  const pts: Vec2[] = [];
  const N = 28;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const wob = 1 + 0.06 * Math.sin(a * 3 + 0.7) + 0.04 * Math.sin(a * 7 + 1.9);
    pts.push({
      x: Math.cos(a) * 34 * wob + 1.2 * Math.sin(a * 2),
      z: -2 + Math.sin(a) * 22 * wob + 0.8 * Math.cos(a * 5),
    });
  }
  return pts;
}

/** 恢复内置示例场地(岸线/观众区/机位/水幕线) */
export function defaultVenue(): Venue {
  return buildVenue();
}

function buildVenue(): Venue {
  const viewpoints: Viewpoint[] = [    { id: 'vp_center', name: '中央正席', x: 0, y: 1.7, z: 35, tx: 0, ty: 7.5, tz: -6 },
    { id: 'vp_left', name: '左侧观演席', x: -23, y: 1.7, z: 33, tx: 0, ty: 7, tz: -6 },
    { id: 'vp_right', name: '右侧观演席', x: 23, y: 1.7, z: 33, tx: 0, ty: 7, tz: -6 },
    { id: 'vp_shoreL', name: '左岸亲水席', x: -31, y: 1.1, z: 17, tx: 2, ty: 6.5, tz: -6 },
    { id: 'vp_shoreR', name: '右岸亲水席', x: 31, y: 1.1, z: 17, tx: -2, ty: 6.5, tz: -6 },
    { id: 'vp_elevated', name: '二楼高台', x: 0, y: 6.6, z: 41, tx: 0, ty: 7, tz: -6 },
  ];
  return {
    name: '古镇湖心 · 主秀场',
    shore: buildShore(),
    lakeCenter: { x: 0, z: -2 },
    audienceZones: [
      { id: 'az_center', name: '中央观众区(800座)', polygon: [
        { x: -13, z: 27 }, { x: 13, z: 27 }, { x: 15, z: 42 }, { x: -15, z: 42 },
      ] },
      { id: 'az_left', name: '左岸观众区(300座)', polygon: [
        { x: -36, z: 26 }, { x: -16, z: 26 }, { x: -15, z: 40 }, { x: -34, z: 40 },
      ] },
      { id: 'az_right', name: '右岸观众区(300座)', polygon: [
        { x: 16, z: 26 }, { x: 36, z: 26 }, { x: 34, z: 40 }, { x: 15, z: 40 },
      ] },
    ],
    viewpoints,
    curtainA: { x: -17, z: -6 },
    curtainB: { x: 17, z: -6 },
    curtainTopY: 15,
  };
}

// ---------------- 设备 ----------------

function buildFountains(): FountainDevice[] {
  const list: FountainDevice[] = [];
  let n = 0;
  const mk = (d: Partial<FountainDevice> & Pick<FountainDevice, 'type' | 'x' | 'z' | 'groupId'>): FountainDevice => ({
    id: `f_${String(++n).padStart(2, '0')}`,
    name: d.name ?? `${d.type}-${n}`,
    y: d.y ?? 0.25,
    yaw: d.yaw ?? 0,
    maxHeight: d.maxHeight ?? 8,
    reach: d.reach ?? 2,
    swingAmp: d.swingAmp ?? 0.5,
    swingFreq: d.swingFreq ?? 0.3,
    phase: d.phase ?? Math.random() * Math.PI * 2,
    flow: d.flow ?? 0.9,
    color: d.color ?? '#bfe9ff',
    ...d,
  });

  // 水幕喷头 ×12(沿水幕线顶管)
  for (let i = 0; i < 12; i++) {
    const x = -15.4 + (i / 11) * 30.8;
    list.push(mk({
      type: 'curtain', x, z: -6, y: 14.6, groupId: 'fg_curtain',
      name: `水幕喷头 ${i + 1}`, maxHeight: 15, flow: 1, color: '#dff6ff',
    }));
  }
  // 直流喷头 ×12(中央矩阵)
  const directPos: [number, number, number][] = [
    [-12, 2, 9], [-7.2, 2, 11], [-2.4, 2, 13.5], [2.4, 2, 13.5], [7.2, 2, 11], [12, 2, 9],
    [-8, -3, 12], [-2.7, -3, 14], [2.7, -3, 14], [8, -3, 12],
    [-5, -9, 10.5], [5, -9, 10.5],
  ];
  directPos.forEach(([x, z, h], i) => list.push(mk({
    type: 'direct', x, z, groupId: 'fg_direct', name: `直流主喷 ${i + 1}`,
    maxHeight: h, flow: 0.95, color: i % 3 === 0 ? '#7fd4ff' : '#bfe9ff',
  })));
  // 摇摆喷头 ×8(左右两弧, 朝向湖心)
  const swingPos: [number, number][] = [
    [-25, 7], [-21, 8.5], [-17, 9], [-13, 8],
    [25, 7], [21, 8.5], [17, 9], [13, 8],
  ];
  swingPos.forEach(([x, z], i) => {
    const yaw = Math.atan2(0 - x, -6 - z); // 朝向水幕中心
    list.push(mk({
      type: 'swing', x, z, groupId: 'fg_swing', name: `摇摆喷头 ${i + 1}`,
      yaw, maxHeight: 8.5 + (i % 3) * 0.8, reach: 6,
      swingAmp: 0.55 + (i % 2) * 0.25, swingFreq: 0.22 + (i % 4) * 0.07,
      color: i % 2 ? '#9fc4ff' : '#cfe6ff',
    }));
  });
  // 雾化喷头 ×6(前场与水幕两端)
  const mistPos: [number, number][] = [[-11, 12], [11, 12], [-22, 11], [22, 11], [-16.5, -6], [16.5, -6]];
  mistPos.forEach(([x, z], i) => list.push(mk({
    type: 'mist', x, z, groupId: 'fg_mist', name: `雾化喷头 ${i + 1}`,
    maxHeight: 2.6, flow: 1, color: '#e8fbff',
    swingAmp: 0.2, swingFreq: 0.1,
  })));
  return list;
}

function buildProjectors(): ProjectorDevice[] {
  const mk = (p: Omit<ProjectorDevice, 'fovDeg'>): ProjectorDevice => ({
    ...p,
    fovDeg: Math.round(fovFromLens(p.lensMm) * 10) / 10,
  });
  return [
    mk({
      id: 'pj_main', name: '主投影机 · 工程激光 32000lm',
      x: 0, y: 7.6, z: 17.5, tx: 0, ty: 7.6, tz: -6,
      lumens: 32000, lensMm: 16, brightness: 0.95,
      resolution: '1920×1080', primary: true,
    }),
    mk({
      id: 'pj_side', name: '侧投影机 · 24000lm(融合备份)',
      x: -20, y: 6.2, z: 15, tx: 2, ty: 7, tz: -6,
      lumens: 24000, lensMm: 24, brightness: 0.8,
      resolution: '1920×1080', primary: false,
    }),
  ];
}

function buildLights(): LightDevice[] {
  const list: LightDevice[] = [];
  // LED 染色洗墙 ×8(观众侧岸线, 打向喷泉)
  for (let i = 0; i < 8; i++) {
    const x = -24 + i * (48 / 7);
    list.push({
      id: `lt_wash_${i + 1}`, name: `LED 染色灯 ${i + 1}`, kind: 'wash',
      x, y: 0.6, z: 14.5, tx: x * 0.4, ty: 4.5, tz: -2,
      color: '#5aa9ff', intensity: 0.5, beamAngle: 45, groupId: 'lg_wash',
    });
  }
  // 光束灯 ×4(前场平台)
  const beamPos: [number, number][] = [[-13, 16.5], [-4.5, 17], [4.5, 17], [13, 16.5]];
  beamPos.forEach(([x, z], i) => list.push({
    id: `lt_beam_${i + 1}`, name: `光束灯 ${i + 1}`, kind: 'beam',
    x, y: 1.4, z, tx: x * 0.2, ty: 13, tz: -8,
    color: i % 2 ? '#ff7ad9' : '#bfe9ff', intensity: 0.4, beamAngle: 10, groupId: 'lg_beam',
  }));
  // 激光 ×6(后场高塔阵列)
  const laserColors = ['#00ff9d', '#ff3b6b', '#4da6ff', '#ffe14d', '#00ff9d', '#ff3b6b'];
  for (let i = 0; i < 6; i++) {
    const x = -20 + i * 8;
    list.push({
      id: `lz_${i + 1}`, name: `激光发射器 ${i + 1}`, kind: 'laser',
      x, y: 2.6, z: 19, tx: x * 0.35, ty: 12, tz: -6,
      color: laserColors[i], intensity: 0, beamAngle: 4, groupId: 'lg_laser',
      pattern: 'fan', speed: 1,
    });
  }
  return list;
}

// ---------------- 轨道 ----------------

function buildTracks(): Track[] {
  return [
    { id: 'tr_proj', name: '投影画面(水幕)', kind: 'projection', targetId: 'curtain', color: '#b48bff', muted: false, lane: 58 },
    { id: 'tr_f_curtain', name: '喷泉 · 水幕组', kind: 'fountain', targetId: 'fg_curtain', color: '#39e0c8', muted: false, lane: 52 },
    { id: 'tr_f_direct', name: '喷泉 · 直流主喷', kind: 'fountain', targetId: 'fg_direct', color: '#56c8ff', muted: false, lane: 52 },
    { id: 'tr_f_swing', name: '喷泉 · 摇摆组', kind: 'fountain', targetId: 'fg_swing', color: '#7aa2ff', muted: false, lane: 52 },
    { id: 'tr_f_mist', name: '喷泉 · 雾化组', kind: 'fountain', targetId: 'fg_mist', color: '#9fe8ff', muted: false, lane: 46 },
    { id: 'tr_l_wash', name: '灯光 · LED 染色', kind: 'light', targetId: 'lg_wash', color: '#ffb84d', muted: false, lane: 46 },
    { id: 'tr_l_beam', name: '灯光 · 光束', kind: 'light', targetId: 'lg_beam', color: '#ff7ad9', muted: false, lane: 46 },
    { id: 'tr_laser', name: '激光阵列', kind: 'laser', targetId: 'lg_laser', color: '#39ff9d', muted: false, lane: 46 },
    { id: 'tr_cam', name: '观众席机位', kind: 'camera', targetId: 'camera', color: '#8affc1', muted: false, lane: 40 },
    { id: 'tr_wind', name: '风场 / 破碎', kind: 'wind', targetId: 'wind', color: '#9aa7ff', muted: false, lane: 40 },
  ];
}

// ---------------- 片段编排(节拍 DSL) ----------------

interface ActCfg { sec: MusicSection; index: number }

function buildClips(sections: MusicSection[], viewpoints: Viewpoint[]): Clip[] {
  const clips: Clip[] = [];
  let ci = 0;
  const act = (i: number): ActCfg => ({ sec: sections[i], index: i });
  /** 绝对时间: 第 ai 幕内第 beat 拍 */
  const bt = (ai: number, beat: number): number => sectionBeatTime(sections[ai], beat);
  /** 拍数 -> 秒 */
  const bs = (ai: number, beats: number): number => beats * (60 / sections[ai].bpm);
  const add = (
    trackId: string, kind: Clip['kind'], targetId: string,
    ai: number, startBeat: number, lenBeats: number,
    label: string, params: Clip['params'],
  ) => {
    clips.push({
      id: `cl_${String(++ci).padStart(4, '0')}`,
      trackId, kind, targetId,
      start: Math.round(bt(ai, startBeat) * 1000) / 1000,
      duration: Math.round(bs(ai, lenBeats) * 1000) / 1000,
      label, params, snapBeat: true,
    });
  };
  const VP = (name: string) => viewpoints.find((v) => v.name === name)!.id;

  // ============ 第一幕 · 水墨江南 (72bpm, 360 拍) ============
  const A = 0;
  // 投影: 标题 -> 水墨
  add('tr_proj', 'projection', 'curtain', A, 0, 24, '序幕标题《水幕三章》', { scene: 'title', intensity: 1.0, hue: 0, zoom: 1.0 });
  add('tr_proj', 'projection', 'curtain', A, 24, 96, '水墨 · 远山新月', { scene: 'ink', intensity: 0.75, hue: -8, zoom: 1.0 });
  add('tr_proj', 'projection', 'curtain', A, 120, 96, '水墨 · 桥影烟雨', { scene: 'ink', intensity: 0.95, hue: 0, zoom: 1.05 });
  add('tr_proj', 'projection', 'curtain', A, 216, 84, '水墨 · 孤舟渡江', { scene: 'ink', intensity: 1.05, hue: 6, zoom: 1.1 });
  add('tr_proj', 'projection', 'curtain', A, 300, 60, '水墨 · 月满湖面', { scene: 'ink', intensity: 0.85, hue: -12, zoom: 1.0 });
  // 水幕组
  add('tr_f_curtain', 'fountain', 'fg_curtain', A, 0, 96, '水幕初启 · 薄帘', { height: 0.55, flow: 0.8, color: '#dff6ff' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', A, 96, 120, '水幕渐丰', { height: 0.75, flow: 0.95, color: '#bfe9ff' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', A, 216, 84, '水幕高潮 · 满帘', { height: 0.95, flow: 1, color: '#7fd4ff' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', A, 300, 60, '水幕回落', { height: 0.6, flow: 0.85, color: '#dff6ff' });
  // 直流主喷弧线
  add('tr_f_direct', 'fountain', 'fg_direct', A, 0, 64, '主喷低吟', { height: 0.32, flow: 0.7, color: '#bfe9ff' });
  add('tr_f_direct', 'fountain', 'fg_direct', A, 64, 96, '主喷渐起', { height: 0.5, flow: 0.85, color: '#7fd4ff' });
  add('tr_f_direct', 'fountain', 'fg_direct', A, 160, 80, '主喷齐升', { height: 0.72, flow: 0.95, color: '#bfe9ff' });
  add('tr_f_direct', 'fountain', 'fg_direct', A, 240, 64, '主喷峰值', { height: 0.88, flow: 1, color: '#eaf7ff' });
  add('tr_f_direct', 'fountain', 'fg_direct', A, 304, 56, '主喷收束', { height: 0.45, flow: 0.8, color: '#9fc4ff' });
  // 摇摆
  add('tr_f_swing', 'fountain', 'fg_swing', A, 0, 128, '摇摆 · 缓摆', { height: 0.4, flow: 0.8, swing: 0.45, color: '#cfe6ff' });
  add('tr_f_swing', 'fountain', 'fg_swing', A, 128, 112, '摇摆 · 舒展', { height: 0.62, flow: 0.9, swing: 0.8, color: '#9fc4ff' });
  add('tr_f_swing', 'fountain', 'fg_swing', A, 240, 120, '摇摆 · 交织', { height: 0.78, flow: 1, swing: 1.0, color: '#bfe9ff' });
  // 雾化
  add('tr_f_mist', 'fountain', 'fg_mist', A, 0, 360, '雾化 · 烟雨弥漫', { height: 0.85, flow: 1, color: '#e8fbff' });
  // 染色灯(冷色)
  add('tr_l_wash', 'light', 'lg_wash', A, 0, 120, '洗墙 · 湖蓝', { intensity: 0.35, color: '#5aa9ff' });
  add('tr_l_wash', 'light', 'lg_wash', A, 120, 120, '洗墙 · 月光青', { intensity: 0.6, color: '#7fd4ff' });
  add('tr_l_wash', 'light', 'lg_wash', A, 240, 120, '洗墙 · 淡紫', { intensity: 0.55, color: '#b06bff' });
  // 光束
  add('tr_l_beam', 'light', 'lg_beam', A, 0, 200, '光束待机', { intensity: 0.05, color: '#bfe9ff' });
  add('tr_l_beam', 'light', 'lg_beam', A, 200, 160, '光束 · 月影', { intensity: 0.4, color: '#bfe9ff' });
  // 激光(第一幕末尾零星)
  add('tr_laser', 'laser', 'lg_laser', A, 0, 240, '激光待命', { intensity: 0, pattern: 'wave', speed: 0.6, color: '#4da6ff' });
  add('tr_laser', 'laser', 'lg_laser', A, 240, 120, '激光 · 一线星河', { intensity: 0.35, pattern: 'wave', speed: 0.7, color: '#4da6ff' });
  // 机位
  add('tr_cam', 'camera', 'camera', A, 0, 96, '机位 · 中央正席', { viewpoint: VP('中央正席'), duration: 2.5 });
  add('tr_cam', 'camera', 'camera', A, 96, 96, '机位 · 左岸亲水席', { viewpoint: VP('左岸亲水席'), duration: 3 });
  add('tr_cam', 'camera', 'camera', A, 192, 96, '机位 · 右侧观演席', { viewpoint: VP('右侧观演席'), duration: 3 });
  add('tr_cam', 'camera', 'camera', A, 288, 72, '机位 · 二楼高台', { viewpoint: VP('二楼高台'), duration: 3.5 });
  // 风
  add('tr_wind', 'wind', 'wind', A, 0, 200, '风 · 微风', { speed: 2.2, dirDeg: 205, gust: 0.15 });
  add('tr_wind', 'wind', 'wind', A, 200, 60, '风 · 一阵湖风(破碎演示)', { speed: 5.2, dirDeg: 220, gust: 0.55 });
  add('tr_wind', 'wind', 'wind', A, 260, 100, '风 · 恢复微风', { speed: 2.8, dirDeg: 190, gust: 0.2 });

  // ============ 第二幕 · 灯火市集 (104bpm, 520 拍) ============
  const B = 1;
  add('tr_proj', 'projection', 'curtain', B, 0, 16, '幕二标题《灯火市集》', { scene: 'title', intensity: 1.1, hue: 0, zoom: 1.0 });
  add('tr_proj', 'projection', 'curtain', B, 16, 120, '灯火 · 千灯映水', { scene: 'lantern', intensity: 0.9, hue: -6, zoom: 1.0 });
  add('tr_proj', 'projection', 'curtain', B, 136, 120, '灯火 · 烟花初绽', { scene: 'lantern', intensity: 1.1, hue: 8, zoom: 1.06 });
  add('tr_proj', 'projection', 'curtain', B, 256, 120, '灯火 · 游龙灯市', { scene: 'lantern', intensity: 1.15, hue: 0, zoom: 1.1 });
  add('tr_proj', 'projection', 'curtain', B, 376, 144, '灯火 · 漫天 fireworks', { scene: 'lantern', intensity: 1.3, hue: 12, zoom: 1.04 });
  // 水幕组(节奏起伏)
  add('tr_f_curtain', 'fountain', 'fg_curtain', B, 0, 64, '水幕 · 华灯初上', { height: 0.8, flow: 1, color: '#ffd27a' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', B, 64, 128, '水幕 · 金红交织', { height: 0.95, flow: 1, color: '#ff6b6b' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', B, 192, 160, '水幕 · 流光', { height: 0.85, flow: 1, color: '#ffd27a' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', B, 352, 168, '水幕 · 幕二高潮', { height: 1.0, flow: 1, color: '#ff9d5c' });
  // 直流: 每 16 拍强弱交替(节拍对齐的脉冲编排)
  const directPattern: [number, number][] = [
    [0, 0.62], [16, 0.9], [32, 0.7], [48, 0.95], [64, 0.66], [80, 0.92],
    [96, 0.72], [112, 1.0], [128, 0.7], [144, 0.95], [160, 0.75], [176, 0.98],
    [192, 0.7], [208, 0.92], [224, 0.78], [240, 1.0], [256, 0.72], [272, 0.95],
    [288, 0.8], [304, 1.0], [320, 0.74], [336, 0.96], [352, 0.82], [368, 1.0],
    [384, 0.78], [400, 0.98], [416, 0.85], [432, 1.0], [448, 0.8], [464, 0.96],
    [480, 0.88], [496, 1.0],
  ];
  directPattern.forEach(([sb, h], i) => {
    add('tr_f_direct', 'fountain', 'fg_direct', B, sb, 16, `直流节拍脉冲 ${i + 1}`, {
      height: h, flow: 0.95, color: i % 2 ? '#ffd27a' : '#bfe9ff',
    });
  });
  // 摇摆组
  add('tr_f_swing', 'fountain', 'fg_swing', B, 0, 130, '摇摆 · 迎宾舞', { height: 0.6, flow: 0.9, swing: 0.7, color: '#ffd27a' });
  add('tr_f_swing', 'fountain', 'fg_swing', B, 130, 190, '摇摆 · 对舞', { height: 0.8, flow: 1, swing: 1.0, color: '#ff6b6b' });
  add('tr_f_swing', 'fountain', 'fg_swing', B, 320, 200, '摇摆 · 满幅', { height: 0.92, flow: 1, swing: 1.1, color: '#ff9d5c' });
  // 雾化(暖色薄雾)
  add('tr_f_mist', 'fountain', 'fg_mist', B, 0, 260, '雾化 · 暖雾', { height: 0.7, flow: 0.9, color: '#ffe3b0' });
  add('tr_f_mist', 'fountain', 'fg_mist', B, 260, 260, '雾化 · 金烟', { height: 0.95, flow: 1, color: '#ffd27a' });
  // 染色灯
  add('tr_l_wash', 'light', 'lg_wash', B, 0, 130, '洗墙 · 暖金', { intensity: 0.7, color: '#ffd27a' });
  add('tr_l_wash', 'light', 'lg_wash', B, 130, 130, '洗墙 · 中国红', { intensity: 0.85, color: '#ff5a5a' });
  add('tr_l_wash', 'light', 'lg_wash', B, 260, 130, '洗墙 · 橙金', { intensity: 0.9, color: '#ff9d5c' });
  add('tr_l_wash', 'light', 'lg_wash', B, 390, 130, '洗墙 · 红金齐放', { intensity: 1.0, color: '#ffb84d' });
  // 光束
  add('tr_l_beam', 'light', 'lg_beam', B, 0, 130, '光束 · 金', { intensity: 0.55, color: '#ffd27a' });
  add('tr_l_beam', 'light', 'lg_beam', B, 130, 190, '光束 · 品红扫场', { intensity: 0.8, color: '#ff7ad9' });
  add('tr_l_beam', 'light', 'lg_beam', B, 320, 200, '光束 · 暖白', { intensity: 0.95, color: '#fff2d8' });
  // 激光(图案轮换, 均在拍点切换)
  add('tr_laser', 'laser', 'lg_laser', B, 0, 64, '激光 · 扇形开幕', { intensity: 0.7, pattern: 'fan', speed: 1.0, color: '#00ff9d' });
  add('tr_laser', 'laser', 'lg_laser', B, 64, 128, '激光 · 扫描', { intensity: 0.85, pattern: 'scan', speed: 1.4, color: '#4da6ff' });
  add('tr_laser', 'laser', 'lg_laser', B, 192, 128, '激光 · 波浪', { intensity: 0.8, pattern: 'wave', speed: 1.1, color: '#ff3b6b' });
  add('tr_laser', 'laser', 'lg_laser', B, 320, 104, '激光 · 网格', { intensity: 0.95, pattern: 'grid', speed: 1.6, color: '#ffe14d' });
  add('tr_laser', 'laser', 'lg_laser', B, 424, 96, '激光 · 迸发', { intensity: 1.0, pattern: 'burst', speed: 2.0, color: '#00ff9d' });
  // 机位
  add('tr_cam', 'camera', 'camera', B, 0, 128, '机位 · 中央正席', { viewpoint: VP('中央正席'), duration: 2 });
  add('tr_cam', 'camera', 'camera', B, 128, 132, '机位 · 右侧观演席', { viewpoint: VP('右侧观演席'), duration: 2.5 });
  add('tr_cam', 'camera', 'camera', B, 260, 140, '机位 · 左岸亲水席', { viewpoint: VP('左岸亲水席'), duration: 2.5 });
  add('tr_cam', 'camera', 'camera', B, 400, 120, '机位 · 二楼高台', { viewpoint: VP('二楼高台'), duration: 3 });
  // 风(中段大风, 破碎明显)
  add('tr_wind', 'wind', 'wind', B, 0, 200, '风 · 和熙', { speed: 3.4, dirDeg: 120, gust: 0.3 });
  add('tr_wind', 'wind', 'wind', B, 200, 96, '风 · 阵风突袭(强破碎)', { speed: 8.5, dirDeg: 135, gust: 0.75 });
  add('tr_wind', 'wind', 'wind', B, 296, 224, '风 · 渐弱', { speed: 4.2, dirDeg: 105, gust: 0.35 });

  // ============ 第三幕 · 龙腾水舞 (126bpm, 630 拍) ============
  const C = 2;
  add('tr_proj', 'projection', 'curtain', C, 0, 32, '幕三标题《龙腾水舞》', { scene: 'title', intensity: 1.2, hue: 0, zoom: 1.0 });
  add('tr_proj', 'projection', 'curtain', C, 32, 180, '龙腾 · 巨龙出水', { scene: 'dragon', intensity: 1.1, hue: -10, zoom: 1.02 });
  add('tr_proj', 'projection', 'curtain', C, 212, 168, '龙腾 · 穿梭云海', { scene: 'dragon', intensity: 1.2, hue: 10, zoom: 1.1 });
  add('tr_proj', 'projection', 'curtain', C, 380, 120, '星河 · 万点流光', { scene: 'stars', intensity: 1.15, hue: 0, zoom: 1.0 });
  add('tr_proj', 'projection', 'curtain', C, 500, 130, '终章 · 盛世大典', { scene: 'finale', intensity: 1.4, hue: 0, zoom: 1.06 });
  // 水幕组全程满幅 + 终章脉冲
  add('tr_f_curtain', 'fountain', 'fg_curtain', C, 0, 250, '水幕 · 龙脊', { height: 0.95, flow: 1, color: '#7fd4ff' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', C, 250, 250, '水幕 · 龙腾', { height: 1.0, flow: 1, color: '#c79bff' });
  add('tr_f_curtain', 'fountain', 'fg_curtain', C, 500, 130, '水幕 · 终章满屏', { height: 1.0, flow: 1, color: '#ffffff' });
  // 直流: 高密度节拍脉冲(每 8 拍)
  for (let sb = 0; sb < 630; sb += 8) {
    const finale = sb >= 500;
    const h = finale ? (sb % 16 === 0 ? 1.0 : 0.92) : 0.72 + 0.28 * Math.abs(Math.sin(sb * 0.35));
    add('tr_f_direct', 'fountain', 'fg_direct', C, sb, 8, `终幕直流脉冲 ${sb / 8 + 1}`, {
      height: Math.round(h * 100) / 100, flow: 1,
      color: finale ? '#ffffff' : sb % 16 === 0 ? '#c79bff' : '#7fd4ff',
    });
  }
  // 摇摆全程满摆
  add('tr_f_swing', 'fountain', 'fg_swing', C, 0, 300, '摇摆 · 龙舞', { height: 0.9, flow: 1, swing: 1.1, color: '#9fc4ff' });
  add('tr_f_swing', 'fountain', 'fg_swing', C, 300, 330, '摇摆 · 狂舞', { height: 1.0, flow: 1, swing: 1.2, color: '#c79bff' });
  // 雾化
  add('tr_f_mist', 'fountain', 'fg_mist', C, 0, 630, '雾化 · 云海', { height: 1, flow: 1, color: '#e8fbff' });
  // 染色灯彩虹
  const washSeq: [number, number, string][] = [
    [0, 105, '#4da6ff'], [105, 105, '#b06bff'], [210, 105, '#ff3b6b'],
    [315, 105, '#ffb84d'], [420, 80, '#39ff9d'], [500, 130, '#ffffff'],
  ];
  washSeq.forEach(([sb, lb, col], i) => add('tr_l_wash', 'light', 'lg_wash', C, sb, lb, `洗墙 · 彩虹 ${i + 1}`, { intensity: i === 5 ? 1 : 0.9, color: col }));
  // 光束
  add('tr_l_beam', 'light', 'lg_beam', C, 0, 210, '光束 · 冰蓝', { intensity: 0.8, color: '#4da6ff' });
  add('tr_l_beam', 'light', 'lg_beam', C, 210, 290, '光束 · 品红', { intensity: 1.0, color: '#ff7ad9' });
  add('tr_l_beam', 'light', 'lg_beam', C, 500, 130, '光束 · 终章白光', { intensity: 1.0, color: '#ffffff' });
  // 激光图案序列
  const laserSeq: [number, number, string, string, number][] = [
    [0, 90, 'fan', '#4da6ff', 1.2],
    [90, 120, 'wave', '#00ff9d', 1.3],
    [210, 120, 'grid', '#ffe14d', 1.6],
    [330, 100, 'scan', '#ff3b6b', 1.8],
    [430, 70, 'burst', '#00ff9d', 2.2],
    [500, 130, 'grid', '#ffffff', 2.4],
  ];
  laserSeq.forEach(([sb, lb, pat, col, sp], i) => add('tr_laser', 'laser', 'lg_laser', C, sb, lb, `激光 · ${pat} ${i + 1}`, { intensity: 1, pattern: pat, speed: sp, color: col }));
  // 机位(终章回到中央)
  add('tr_cam', 'camera', 'camera', C, 0, 126, '机位 · 中央正席', { viewpoint: VP('中央正席'), duration: 2 });
  add('tr_cam', 'camera', 'camera', C, 126, 126, '机位 · 左岸亲水席', { viewpoint: VP('左岸亲水席'), duration: 2.5 });
  add('tr_cam', 'camera', 'camera', C, 252, 126, '机位 · 右岸亲水席', { viewpoint: VP('右岸亲水席'), duration: 2.5 });
  add('tr_cam', 'camera', 'camera', C, 378, 122, '机位 · 二楼高台', { viewpoint: VP('二楼高台'), duration: 3 });
  add('tr_cam', 'camera', 'camera', C, 500, 130, '机位 · 中央终章', { viewpoint: VP('中央正席'), duration: 3 });
  // 风(强风 + 终章阵风, 最大化破碎展示)
  add('tr_wind', 'wind', 'wind', C, 0, 300, '风 · 湖风', { speed: 5.5, dirDeg: 300, gust: 0.45 });
  add('tr_wind', 'wind', 'wind', C, 300, 200, '风 · 偏强', { speed: 7, dirDeg: 285, gust: 0.6 });
  add('tr_wind', 'wind', 'wind', C, 500, 130, '风 · 终章狂风(画面撕裂)', { speed: 10.5, dirDeg: 315, gust: 0.85 });

  return clips.sort((a, b) => a.start - b.start);
}

// ---------------- 节目装配 ----------------

export function createSeedShow(): Show {
  const sections: MusicSection[] = [
    { id: 'act1', name: '第一幕 · 水墨江南', start: 0, duration: 300, bpm: 72, mood: 'calm', rootFreq: 220.0 },
    { id: 'act2', name: '第二幕 · 灯火市集', start: 300, duration: 300, bpm: 104, mood: 'festive', rootFreq: 261.63 },
    { id: 'act3', name: '第三幕 · 龙腾水舞', start: 600, duration: 300, bpm: 126, mood: 'climax', rootFreq: 196.0 },
  ];
  const venue = buildVenue();
  const beatMap = buildProceduralBeatMap(sections);
  const show: Show = {
    id: 'show_seed_gucheng',
    title: '古镇夜秀 · 水幕三章(测试节目)',
    description: '自建测试节目: 三段各五分钟(水墨江南 / 灯火市集 / 龙腾水舞), 38 个喷泉喷头、2 台投影机、14 台灯光激光, 全部动作吸附节拍网格, 可直接预演与编辑。',
    builtin: true,
    createdAt: NOW - 86400000,
    updatedAt: NOW,
    duration: 900,
    venue,
    fountains: buildFountains(),
    projectors: buildProjectors(),
    lights: buildLights(),
    tracks: buildTracks(),
    clips: [],
    music: {
      id: 'music_seed',
      name: '内置配乐 · 三幕合成音轨(72/104/126 BPM)',
      mode: 'procedural',
      sections,
      beatMap,
    },
    wind: { speed: 3.2, dirDeg: 210, gust: 0.25, enabled: true },
    quality: { particleCount: 200000, renderScale: 1, projWidth: 1280, projHeight: 720 },
  };
  show.clips = buildClips(sections, venue.viewpoints);
  return show;
}

/** 创建空白节目(节目单页"新建") */
export function createBlankShow(title: string): Show {
  const sections: MusicSection[] = [
    { id: 'act1', name: '第一段', start: 0, duration: 300, bpm: 100, mood: 'calm', rootFreq: 220 },
    { id: 'act2', name: '第二段', start: 300, duration: 300, bpm: 110, mood: 'festive', rootFreq: 261.63 },
    { id: 'act3', name: '第三段', start: 600, duration: 300, bpm: 120, mood: 'climax', rootFreq: 196 },
  ];
  const venue = buildVenue();
  const now = Date.now();
  return {
    id: uid('show'),
    title,
    description: '空白节目 —— 从场地与设备开始编排。',
    createdAt: now,
    updatedAt: now,
    duration: 900,
    venue,
    fountains: [],
    projectors: [
      {
        id: uid('pj'), name: '主投影机', x: 0, y: 7.6, z: 17.5, tx: 0, ty: 7.6, tz: -6,
        lumens: 20000, lensMm: 20, fovDeg: Math.round(fovFromLens(20) * 10) / 10,
        brightness: 0.9, resolution: '1920×1080', primary: true,
      },
    ],
    lights: [],
    tracks: buildTracks(),
    clips: [],
    music: {
      id: uid('mu'), name: '内置节拍网格(待导入音乐)', mode: 'procedural',
      sections, beatMap: buildProceduralBeatMap(sections),
    },
    wind: { speed: 3, dirDeg: 200, gust: 0.2, enabled: true },
    quality: { particleCount: 200000, renderScale: 1, projWidth: 1280, projHeight: 720 },
  };
}
