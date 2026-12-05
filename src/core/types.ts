// ============================================================
// 水幕光影编排工作室 —— 全局数据模型
// 坐标约定: 场地平面 X=东(米), Z=南(米, 观众席一侧为 +Z), Y=高度(米)
// 所有时间单位均为秒(节目时间, 0..duration)
// ============================================================

export interface Vec2 { x: number; z: number }
export interface Vec3 { x: number; y: number; z: number }

/** 喷头类型: 直流 / 摇摆 / 雾化 / 水幕 */
export type FountainType = 'direct' | 'swing' | 'mist' | 'curtain';

export interface FountainDevice {
  id: string;
  name: string;
  type: FountainType;
  /** 平面位置(米) */
  x: number;
  z: number;
  /** 安装高度(米) */
  y: number;
  /** 朝向(弧度, 绕 Y; 喷射主水平方向) */
  yaw: number;
  /** 最大水柱高度(米) */
  maxHeight: number;
  /** 水平射程(米) */
  reach: number;
  /** 摇摆幅度(弧度) */
  swingAmp: number;
  /** 摇摆频率(Hz) */
  swingFreq: number;
  /** 摇摆相位 */
  phase: number;
  /** 基础流量 0..1 */
  flow: number;
  /** 编组 id(时间轴轨道目标) */
  groupId: string;
  /** 灯光染色(水柱受光颜色) */
  color: string;
}

export interface ProjectorDevice {
  id: string;
  name: string;
  /** 机位 */
  x: number; y: number; z: number;
  /** 投射目标点(通常为水幕中心) */
  tx: number; ty: number; tz: number;
  /** 亮度(流明) */
  lumens: number;
  /** 镜头焦距(mm) */
  lensMm: number;
  /** 镜头垂直视场(度, 由焦距/传感器换算并可手工修正) */
  fovDeg: number;
  /** 输出亮度系数 0..1 */
  brightness: number;
  /** 分辨率描述 */
  resolution: string;
  /** 是否为主投影机(驱动水幕映射) */
  primary: boolean;
}

export type LightKind = 'wash' | 'beam' | 'laser';
export type LaserPattern = 'fan' | 'scan' | 'wave' | 'grid' | 'burst';

export interface LightDevice {
  id: string;
  name: string;
  kind: LightKind;
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  color: string;
  /** 强度 0..1 */
  intensity: number;
  /** 光束角度(度) */
  beamAngle: number;
  groupId: string;
  /** 激光专用 */
  pattern?: LaserPattern;
  speed?: number;
}

export interface Viewpoint {
  id: string;
  name: string;
  x: number; y: number; z: number;
  /** 注视点(默认水幕中心) */
  tx: number; ty: number; tz: number;
}

export interface AudienceZone {
  id: string;
  name: string;
  polygon: Vec2[];
}

export interface Venue {
  name: string;
  /** 岸线多边形(米, 顺时针) */
  shore: Vec2[];
  lakeCenter: Vec2;
  /** 观众席区域 */
  audienceZones: AudienceZone[];
  /** 观众席不同位置视角(预演机位) */
  viewpoints: Viewpoint[];
  /** 水幕喷头排列线 */
  curtainA: Vec2;
  curtainB: Vec2;
  /** 水幕顶高(米) */
  curtainTopY: number;
}

export type ClipKind = 'fountain' | 'light' | 'laser' | 'projection' | 'camera' | 'wind';

/** 时间轴片段: 在 [start, start+duration) 内对 targetId 设备/编组施加 params */
export interface Clip {
  id: string;
  trackId: string;
  kind: ClipKind;
  /** 目标: 设备 id / 编组 id / 'curtain' / 'projector:<id>' */
  targetId: string;
  start: number;
  duration: number;
  label: string;
  /** 归一化参数 0..1 或枚举值; 键名见 PARAM_SCHEMA */
  params: Record<string, number | string>;
  /** 是否吸附节拍(种子节目全部为 true, 保证对齐) */
  snapBeat: boolean;
}

export interface Track {
  id: string;
  name: string;
  kind: ClipKind;
  /** 该轨道默认目标 */
  targetId: string;
  color: string;
  muted: boolean;
  /** 轨道高度 px */
  lane: number;
}

export interface MusicSection {
  id: string;
  name: string;
  start: number;
  duration: number; // 固定 300s(五分钟)
  bpm: number;
  mood: 'calm' | 'festive' | 'climax';
  rootFreq: number;
}

export interface BeatMap {
  bpm: number;
  /** 第一拍偏移(秒) */
  offset: number;
  /** 全部节拍时间(秒, 节目时间轴) */
  beats: number[];
  /** 小节首拍 */
  downbeats: number[];
  source: 'procedural' | 'imported';
  fileName?: string;
  duration: number;
  /** 波形峰值(0..1, 用于时间轴绘制) */
  waveform?: number[];
  /** 检测置信度 0..1 */
  confidence?: number;
}

export interface MusicTrack {
  id: string;
  name: string;
  mode: 'procedural' | 'file';
  sections: MusicSection[];
  beatMap: BeatMap;
  /** 导入音频在 IndexedDB assets 中的 key */
  assetKey?: string;
  /** 导入音频时长(秒) */
  fileDuration?: number;
}

export interface WindState {
  /** 风速 m/s */
  speed: number;
  /** 风向(度, 风去向; 0=+Z 向南, 90=+X 向东) */
  dirDeg: number;
  /** 阵风系数 0..1 */
  gust: number;
  enabled: boolean;
}

export interface Show {
  id: string;
  title: string;
  description: string;
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
  /** 节目总时长(秒): 三段 × 300 = 900 */
  duration: number;
  venue: Venue;
  fountains: FountainDevice[];
  projectors: ProjectorDevice[];
  lights: LightDevice[];
  tracks: Track[];
  clips: Clip[];
  music: MusicTrack;
  wind: WindState;
  /** 渲染设置 */
  quality: {
    /** 水滴粒子数(需求基准 200000) */
    particleCount: number;
    /** 渲染分辨率缩放 */
    renderScale: number;
    /** 投影源分辨率 */
    projWidth: number;
    projHeight: number;
  };
}

/** 运行时每帧求值后的设备状态(渲染器消费) */
export interface FountainRuntime {
  id: string;
  type: FountainType;
  x: number; y: number; z: number;
  yaw: number;
  maxHeight: number;
  reach: number;
  swingAmp: number;
  swingFreq: number;
  phase: number;
  flow: number;          // 含时间轴包络
  heightScale: number;   // 0..1 水柱高度包络
  active: number;         // 0/1 平滑
  color: [number, number, number];
  windFactor: number;
}

export interface LightRuntime {
  id: string;
  kind: LightKind;
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  color: [number, number, number];
  intensity: number;
  beamAngle: number;
  pattern?: LaserPattern;
  speed: number;
  /** 激光当前端点(每帧由 pattern 计算) */
  endX: number; endY: number; endZ: number;
  active: number;
}

export interface ProjectionRuntime {
  scene: string;         // ink | lantern | dragon | stars | finale | title
  intensity: number;
  hue: number;           // 色相偏移
  zoom: number;
  projectorId: string;
  brightness: number;
  fovDeg: number;
  px: number; py: number; pz: number;
  tx: number; ty: number; tz: number;
}

export interface RuntimeState {
  time: number;
  beatIndex: number;
  beatPulse: number;     // 距上一拍的脉冲 1→0
  sectionIndex: number;
  fountains: FountainRuntime[];
  lights: LightRuntime[];
  projection: ProjectionRuntime;
  wind: WindState & { breakup: number; dirX: number; dirZ: number };
  /** 本帧触发的对齐误差监测(由 transport 填充) */
  alignMs: number;
}

// ---------------- 常量与参数 schema ----------------

export const FOUNTAIN_TYPE_LABEL: Record<FountainType, string> = {
  direct: '直流喷头',
  swing: '摇摆喷头',
  mist: '雾化喷头',
  curtain: '水幕喷头',
};

export const CLIP_KIND_LABEL: Record<ClipKind, string> = {
  fountain: '喷泉',
  light: '灯光',
  laser: '激光',
  projection: '投影',
  camera: '机位',
  wind: '风场',
};

export const SCENE_LABEL: Record<string, string> = {
  ink: '水墨江南',
  lantern: '灯火市集',
  dragon: '龙腾水舞',
  stars: '星河',
  finale: '盛世终章',
  title: '标题字卡',
};

/** 片段参数定义(供时间轴编辑面板生成控件) */
export interface ParamSpec {
  key: string;
  label: string;
  min: number; max: number; step: number;
  unit?: string;
  /** number | enum */
  enum?: { value: string; label: string }[];
}

export const CLIP_PARAMS: Record<ClipKind, ParamSpec[]> = {
  fountain: [
    { key: 'height', label: '水柱高度', min: 0, max: 1, step: 0.01 },
    { key: 'flow', label: '流量', min: 0, max: 1, step: 0.01 },
    { key: 'swing', label: '摇摆幅度', min: 0, max: 1, step: 0.01 },
    { key: 'color', label: '染色', min: 0, max: 0, step: 0, enum: [
      { value: '#bfe9ff', label: '月光蓝' },
      { value: '#7fd4ff', label: '湖蓝' },
      { value: '#ffd27a', label: '暖金' },
      { value: '#ff6b6b', label: '中国红' },
      { value: '#c79bff', label: '紫云' },
      { value: '#8affc1', label: '翡翠' },
    ] },
  ],
  light: [
    { key: 'intensity', label: '亮度', min: 0, max: 1, step: 0.01 },
    { key: 'color', label: '颜色', min: 0, max: 0, step: 0, enum: [
      { value: '#ffffff', label: '白光' },
      { value: '#ffd27a', label: '暖金' },
      { value: '#ff5a5a', label: '红' },
      { value: '#5aa9ff', label: '蓝' },
      { value: '#b06bff', label: '紫' },
      { value: '#5affc8', label: '青' },
    ] },
  ],
  laser: [
    { key: 'intensity', label: '功率', min: 0, max: 1, step: 0.01 },
    { key: 'speed', label: '扫描速度', min: 0.1, max: 4, step: 0.1 },
    { key: 'pattern', label: '图案', min: 0, max: 0, step: 0, enum: [
      { value: 'fan', label: '扇形' },
      { value: 'scan', label: '扫描' },
      { value: 'wave', label: '波浪' },
      { value: 'grid', label: '网格' },
      { value: 'burst', label: '迸发' },
    ] },
    { key: 'color', label: '颜色', min: 0, max: 0, step: 0, enum: [
      { value: '#00ff9d', label: '翠绿' },
      { value: '#ff3b6b', label: '品红' },
      { value: '#4da6ff', label: '冰蓝' },
      { value: '#ffe14d', label: '金黄' },
    ] },
  ],
  projection: [
    { key: 'scene', label: '投影画面', min: 0, max: 0, step: 0, enum: [
      { value: 'title', label: '标题字卡' },
      { value: 'ink', label: '水墨江南' },
      { value: 'lantern', label: '灯火市集' },
      { value: 'dragon', label: '龙腾水舞' },
      { value: 'stars', label: '星河' },
      { value: 'finale', label: '盛世终章' },
    ] },
    { key: 'intensity', label: '投影强度', min: 0.2, max: 1.4, step: 0.01 },
    { key: 'hue', label: '色相偏移', min: -180, max: 180, step: 1, unit: '°' },
    { key: 'zoom', label: '画面缩放', min: 0.8, max: 1.25, step: 0.01 },
  ],
  camera: [
    { key: 'viewpoint', label: '观众席机位', min: 0, max: 0, step: 0 },
    { key: 'duration', label: '过渡时长', min: 0.2, max: 6, step: 0.1, unit: 's' },
  ],
  wind: [
    { key: 'speed', label: '风速', min: 0, max: 16, step: 0.1, unit: 'm/s' },
    { key: 'dirDeg', label: '风向', min: 0, max: 360, step: 1, unit: '°' },
    { key: 'gust', label: '阵风', min: 0, max: 1, step: 0.01 },
  ],
};

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** #rrggbb -> [r,g,b] 0..1 */
export function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function formatTime(t: number): string {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const cs = Math.floor((t * 100) % 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatClock(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
