// ============================================================
// 时间轴求值: Show + 时间 -> RuntimeState(渲染器每帧消费)
// 片段为"块+常量参数"; 设备间平滑由渲染器做指数阻尼,
// 动作触发时刻严格等于片段起点(种子节目全部在拍点上)。
// ============================================================
import type {
  Show, RuntimeState, FountainRuntime, LightRuntime, ProjectionRuntime,
  Clip, WindState, LaserPattern,
} from './types';
import { hexToRgb01, clamp } from './types';
import { beatIndexAt, clipsSnapErrorMs } from './beat';
import { breakupFromWind, windDirVector } from './math';

function activeClips(clips: Clip[], kind: Clip['kind'], t: number): Clip[] {
  return clips.filter((c) => c.kind === kind && t >= c.start - 1e-6 && t < c.start + c.duration - 1e-6);
}

function latest<T>(arr: T[], fn: (x: T) => number): T | undefined {
  let best: T | undefined;
  let bv = -Infinity;
  for (const x of arr) {
    const v = fn(x);
    if (v > bv) { bv = v; best = x; }
  }
  return best;
}

function num(p: Record<string, number | string>, key: string, dft: number): number {
  const v = p[key];
  return typeof v === 'number' ? v : dft;
}
function str(p: Record<string, number | string>, key: string, dft: string): string {
  const v = p[key];
  return typeof v === 'string' ? v : dft;
}

/** 激光图案端点(世界坐标, 随时间/拍脉冲运动) */
export function laserEndpoint(
  l: { x: number; y: number; z: number; tx: number; ty: number; tz: number; pattern?: string; speed: number },
  t: number, beatPulse: number,
): { x: number; y: number; z: number } {
  const base = { x: l.tx - l.x, y: l.ty - l.y, z: l.tz - l.z };
  const bl = Math.hypot(base.x, base.y, base.z) || 1;
  // 基础方向(水平方位 + 俯仰)
  const baseYaw = Math.atan2(base.x, base.z);
  const basePitch = Math.atan2(base.y, Math.hypot(base.x, base.z));
  const range = 42;
  const sp = l.speed || 1;
  let yaw = baseYaw;
  let pitch = basePitch + 0.25;
  switch (l.pattern) {
    case 'fan':
      yaw = baseYaw + Math.sin(t * sp * 1.6) * 0.62;
      pitch = basePitch + 0.35 + Math.sin(t * sp * 0.9) * 0.18;
      break;
    case 'scan': {
      const tri = Math.abs(((t * sp * 0.5) % 2) - 1) * 2 - 1; // -1..1
      yaw = baseYaw + tri * 0.8;
      pitch = basePitch + 0.3 + Math.sin(t * sp) * 0.1;
      break;
    }
    case 'wave':
      yaw = baseYaw + Math.sin(t * sp * 1.2) * 0.5;
      pitch = basePitch + 0.45 + Math.sin(t * sp * 2.2) * 0.4;
      break;
    case 'grid': {
      const step = Math.floor(t * sp * 2);
      const gx = (step % 5) - 2;
      const gy = Math.floor(step / 5) % 4;
      yaw = baseYaw + gx * 0.22;
      pitch = basePitch + 0.1 + gy * 0.16;
      break;
    }
    case 'burst': {
      const p = beatPulse;
      yaw = baseYaw + Math.sin(t * sp * 3) * 0.9 * (0.4 + p);
      pitch = basePitch + 0.2 + p * 0.7;
      break;
    }
  }
  const cp = Math.cos(pitch);
  const dx = Math.sin(yaw) * cp;
  const dy = Math.sin(pitch);
  const dz = Math.cos(yaw) * cp;
  void bl;
  return { x: l.x + dx * range, y: Math.max(1.5, l.y + dy * range), z: l.z + dz * range };
}

export interface CameraCue { viewpointId: string; duration: number; start: number }

export function activeCameraCue(show: Show, t: number): CameraCue | null {
  const muted = new Set(show.tracks.filter((tr) => tr.muted).map((tr) => tr.id));
  const cs = activeClips(show.clips.filter((c) => !muted.has(c.trackId)), 'camera', t);
  const c = latest(cs, (x) => x.start);
  if (!c) return null;
  return {
    viewpointId: str(c.params, 'viewpoint', show.venue.viewpoints[0]?.id ?? ''),
    duration: num(c.params, 'duration', 2.5),
    start: c.start,
  };
}

export function evaluateRuntime(show: Show, t: number, alignMs = 0): RuntimeState {
  const beatMap = show.music.beatMap;
  // 被静音轨道上的片段不参与求值
  const mutedTracks = new Set(show.tracks.filter((tr) => tr.muted).map((tr) => tr.id));
  const clips = show.clips.filter((c) => !mutedTracks.has(c.trackId));
  const bi = beatIndexAt(beatMap.beats, t);
  const lastBeat = bi >= 0 ? beatMap.beats[bi] : 0;
  const beatPulse = bi >= 0 ? Math.exp(-Math.max(0, t - lastBeat) / 0.16) : 0;

  let sectionIndex = 0;
  for (let i = 0; i < show.music.sections.length; i++) {
    if (t >= show.music.sections[i].start) sectionIndex = i;
  }

  // ---- 风场: wind 片段覆盖全局风 ----
  let wind: WindState = { ...show.wind };
  const windClips = activeClips(clips, 'wind', t);
  const wc = latest(windClips, (c) => c.start);
  if (wc) {
    wind = {
      enabled: true,
      speed: num(wc.params, 'speed', wind.speed),
      dirDeg: num(wc.params, 'dirDeg', wind.dirDeg),
      gust: num(wc.params, 'gust', wind.gust),
    };
  }
  // 阵风随时间起伏
  const gustEff = clamp(wind.gust * (0.65 + 0.35 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 1.3)), 0, 1);
  const wv = windDirVector(wind.dirDeg);
  const breakup = breakupFromWind(wind.speed, gustEff, wind.enabled);

  // ---- 喷泉 ----
  const fClips = activeClips(clips, 'fountain', t);
  const fountains: FountainRuntime[] = show.fountains.map((d) => {
    // 设备专属片段优先, 否则编组片段
    const own = fClips.filter((c) => c.targetId === d.id);
    const group = fClips.filter((c) => c.targetId === d.groupId);
    const pick = latest(own.length ? own : group, (c) => c.start);
    const baseColor = hexToRgb01(d.color);
    let heightScale = d.type === 'curtain' ? 0.85 : 0.42 * d.flow + 0.12;
    let flow = d.flow;
    let swingMul = 1;
    let color = baseColor;
    let active = 1;
    if (pick) {
      heightScale = num(pick.params, 'height', heightScale);
      flow = num(pick.params, 'flow', flow);
      swingMul = num(pick.params, 'swing', 1);
      const col = str(pick.params, 'color', d.color);
      color = hexToRgb01(col);
      active = clamp(0.25 + heightScale * 0.75 + flow * 0.2, 0, 1);
    }
    // 拍点微脉冲(让水柱随节拍"呼吸", 与音乐对齐)
    const pulse = 1 + beatPulse * 0.06 * (d.type === 'direct' ? 1 : 0.5);
    return {
      id: d.id, type: d.type, x: d.x, y: d.y, z: d.z, yaw: d.yaw,
      maxHeight: d.maxHeight * heightScale * pulse,
      reach: d.reach,
      swingAmp: d.swingAmp * swingMul,
      swingFreq: d.swingFreq,
      phase: d.phase + t * 0.0, // 相位由 shader 用 time 驱动
      flow, heightScale, active,
      color,
      windFactor: d.type === 'mist' ? 1.6 : d.type === 'curtain' ? 1.15 : 0.8,
    };
  });

  // ---- 灯光 / 激光 ----
  const lClips = activeClips(clips, 'light', t);
  const zClips = activeClips(clips, 'laser', t);
  const lights: LightRuntime[] = show.lights.map((d) => {
    const pool = d.kind === 'laser' ? zClips : lClips;
    const own = pool.filter((c) => c.targetId === d.id);
    const group = pool.filter((c) => c.targetId === d.groupId);
    const pick = latest(own.length ? own : group, (c) => c.start);
    let intensity = d.intensity;
    let color = hexToRgb01(d.color);
    let pattern = d.pattern ?? 'fan';
    let speed = d.speed ?? 1;
    let active = d.kind === 'laser' ? 0 : 1;
    if (pick) {
      intensity = num(pick.params, 'intensity', intensity);
      color = hexToRgb01(str(pick.params, 'color', d.color));
      pattern = str(pick.params, 'pattern', pattern) as LaserPattern;
      speed = num(pick.params, 'speed', speed);
      active = intensity > 0.02 ? 1 : 0;
    }
    const ep = laserEndpoint({ ...d, pattern, speed }, t, beatPulse);
    return {
      id: d.id, kind: d.kind, x: d.x, y: d.y, z: d.z,
      tx: d.tx, ty: d.ty, tz: d.tz,
      color, intensity: intensity * (0.85 + beatPulse * 0.15),
      beamAngle: d.beamAngle, pattern, speed,
      endX: ep.x, endY: ep.y, endZ: ep.z, active,
    };
  });

  // ---- 投影 ----
  const pClips = activeClips(clips, 'projection', t);
  const primary = show.projectors.find((p) => p.primary) ?? show.projectors[0];
  // 优先目标为主投影机/ curtain 的最新片段; 其次任意投影片段
  let pClip = latest(pClips.filter((c) => c.targetId === 'curtain' || c.targetId === primary?.id), (c) => c.start)
    ?? latest(pClips, (c) => c.start);
  const actDefaultScene = ['ink', 'lantern', 'dragon'][sectionIndex] ?? 'ink';
  let scene = pClip ? str(pClip.params, 'scene', actDefaultScene) : actDefaultScene;
  let intensity = pClip ? num(pClip.params, 'intensity', 1) : 0.95;
  let hue = pClip ? num(pClip.params, 'hue', 0) : 0;
  let zoom = pClip ? num(pClip.params, 'zoom', 1) : 1;
  // 若片段指定了某台投影机, 用它做映射
  let pj = primary;
  if (pClip && pClip.targetId.startsWith('pj_')) {
    const found = show.projectors.find((p) => p.id === pClip!.targetId);
    if (found) pj = found;
  } else if (pClip && pClip.targetId !== 'curtain') {
    const found = show.projectors.find((p) => p.id === pClip!.targetId);
    if (found) pj = found;
  }
  const projection: ProjectionRuntime = {
    scene, intensity, hue, zoom,
    projectorId: pj?.id ?? 'none',
    brightness: (pj?.brightness ?? 0.9) * (0.75 + intensity * 0.35),
    fovDeg: pj?.fovDeg ?? 40,
    px: pj?.x ?? 0, py: pj?.y ?? 8, pz: pj?.z ?? 18,
    tx: pj?.tx ?? 0, ty: pj?.ty ?? 7, tz: pj?.tz ?? -6,
  };

  return {
    time: t,
    beatIndex: bi,
    beatPulse,
    sectionIndex,
    fountains,
    lights,
    projection,
    wind: { ...wind, gust: gustEff, breakup, dirX: wv.x, dirZ: wv.z },
    alignMs,
  };
}

/** 统计片段对节拍网格的对齐情况(供 UI 自检面板) */
export function alignmentReport(show: Show) {
  const r = clipsSnapErrorMs(show.clips, show.music.beatMap);
  const frameMs = 1000 / 60; // 一帧(60Hz)
  return {
    ...r,
    frameMs,
    pass: r.maxMs < frameMs,
    beatCount: show.music.beatMap.beats.length,
  };
}
