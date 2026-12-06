// 全局领域模型 —— 所有页面、IndexedDB、渲染器共享的数据结构

export interface Vec2 {
  x: number;
  y: number;
}

export type FountainType = 'straight' | 'sway' | 'mist' | 'screen';

export interface FountainDevice {
  id: string;
  name: string;
  type: FountainType;
  /** 湖面平面坐标，单位米 */
  pos: Vec2;
  /** 朝向（弧度，0 = +X 方向），水幕喷头用于决定幕布法向 */
  heading: number;
  /** 标称最大喷高（米） */
  maxHeight: number;
  /** 摇摆喷头左右摆幅（弧度），仅 sway 使用 */
  swayAmplitude: number;
  /** 摇摆速度（赫兹，每秒来回次数），仅 sway 使用 */
  swayRate: number;
  /** 水幕宽 / 雾盘半径（米），screen / mist 使用 */
  width: number;
}

export interface Projector {
  id: string;
  name: string;
  pos: Vec2;
  /** 标称亮度（流明） */
  lumens: number;
  /** 镜头焦距（毫米） */
  lensMm: number;
  /** 投射倾角（度，0 = 水平，正值向上） */
  pitchDeg: number;
  /** 水平转角（度） */
  yawDeg: number;
  /** 目标水幕喷头 id（决定投射落点） */
  targetScreenId: string;
  /** 投影画面，存入 IndexedDB（含内置默认贴图 key） */
  imageId: string;
  /** 0..1 亮度倍率，供轨道关键帧之外的手动调节 */
  brightness: number;
}

export type LightType = 'movingHead' | 'laser';

export interface LightDevice {
  id: string;
  name: string;
  type: LightType;
  pos: Vec2;
  /** 灯杆高度（米） */
  height: number;
  /** 光束颜色 */
  color: string;
  /** 初始水平 / 俯仰角（度） */
  panDeg: number;
  tiltDeg: number;
  /** 激光：有效功率（毫瓦）；摇头灯：0..1 亮度 */
  power: number;
}

export interface AudienceSeat {
  id: string;
  name: string;
  pos: Vec2;
}

export interface Venue {
  id: string;
  name: string;
  /** 岸线多边形（米，首尾不闭合） */
  shoreline: Vec2[];
  seats: AudienceSeat[];
  /** 湖面水位（米，世界坐标 y=0 即水面） */
  waterLevel: number;
}

export type ParamName =
  // 喷泉
  | 'flow'
  | 'height'
  | 'swayAngle'
  // 灯 / 激光
  | 'pan'
  | 'tilt'
  | 'intensity'
  | 'color'
  // 投影机
  | 'projectorBrightness';

export type ParamValue = number | string;

export interface Cue {
  id: string;
  /** 相对节目单开头的时间（秒） */
  t: number;
  value: ParamValue;
  /** 过渡到下一关键帧的缓动 */
  ease: 'step' | 'linear' | 'smooth';
}

export interface Track {
  id: string;
  /** 设备 id（喷泉 / 灯 / 投影机） */
  deviceId: string;
  deviceKind: 'fountain' | 'light' | 'projector';
  param: ParamName;
  cues: Cue[];
}

export interface BeatPoint {
  /** 相对节目单开头的时间（秒） */
  t: number;
  strength: number;
}

export interface ShowSegment {
  id: string;
  name: string;
  /** 相对节目单开头（秒） */
  start: number;
  duration: number;
  /** 合成音乐参数（内置节目）；导入音乐时为 null */
  synth: {
    bpm: number;
    root: number; // MIDI 根音
    scale: number[]; // 半音偏移
    seed: number;
  } | null;
  /** 导入音乐在 IndexedDB 中的音频资源 id */
  audioId: string | null;
  beats: BeatPoint[];
}

export interface Show {
  id: string;
  name: string;
  duration: number;
  segments: ShowSegment[];
  tracks: Track[];
  updatedAt: number;
}

export interface ImageAsset {
  id: string;
  name: string;
  /** dataURL，直接贴 ImageBitmap/Image 元素 */
  dataUrl: string;
  width: number;
  height: number;
  builtin?: boolean;
}

export interface AudioAsset {
  id: string;
  name: string;
  blob: Blob;
  sampleRate: number;
  duration: number;
}

/** 实时预览的全局风场 */
export interface WindState {
  /** 米/秒，0 = 无风 */
  speed: number;
  /** 弧度，风的去向方向 */
  direction: number;
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}
