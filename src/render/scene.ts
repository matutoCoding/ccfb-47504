// 静态场景几何：湖面网格 + 岸线拉伸体 + 设备底座，全部程序化生成
import type { FountainDevice, LightDevice, Projector, Venue } from '../types';

export interface Geometry {
  vertices: Float32Array;
  indices: Uint32Array;
}

/** 湖面：80×60 的 12m 网格平面（y=0），覆盖设备活动区 */
export function lakeGeometry(): Geometry {
  const nx = 40;
  const nz = 30;
  const w = 160;
  const d = 120;
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let ix = 0; ix <= nx; ix++) {
      vertices.push((ix / nx - 0.5) * w, 0, (iz / nz - 0.5) * d);
    }
  }
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * (nx + 1) + ix;
      const b = a + 1;
      const c = a + nx + 1;
      const dd = c + 1;
      indices.push(a, c, b, b, c, dd);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

/**
 * 岸线：沿多边形每边做向外挤出的矮墙（顶面 y=0.6，底面 y=-2，外扩 14m），
 * 形成古镇湖岸的围挡地形。法线按边方向向外。
 */
export function shoreGeometry(venue: Venue): Geometry {
  const pts = venue.shoreline;
  const n = pts.length;
  const ext = 14;
  const top = 0.6;
  const bottom = -2;
  const vertices: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    // 边方向与外法线（多边形逆时针时外法线在右侧）
    const ex = b.x - a.x;
    const ez = b.y - a.y;
    const len = Math.hypot(ex, ez) || 1;
    const nx = ez / len;
    const nz = -ex / len;
    const base = vertices.length / 3;
    // 4 个底点 + 4 个顶点：内底/内顶/外底/外顶，每端一组
    const corners = [
      [a.x, bottom, a.y],
      [a.x, top, a.y],
      [a.x + nx * ext, bottom, a.y + nz * ext],
      [a.x + nx * ext, top, a.y + nz * ext],
      [b.x, bottom, b.y],
      [b.x, top, b.y],
      [b.x + nx * ext, bottom, b.y + nz * ext],
      [b.x + nx * ext, top, b.y + nz * ext],
    ];
    corners.forEach((c) => vertices.push(...c));
    // 顶面（内顶-外顶）
    indices.push(base + 1, base + 5, base + 7, base + 1, base + 7, base + 3);
    // 外侧立面
    indices.push(base + 2, base + 6, base + 7, base + 2, base + 7, base + 3);
    // 内侧立面（朝向湖面）
    indices.push(base + 0, base + 1, base + 5, base + 0, base + 5, base + 4);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

/** 设备底座标记点（小立方体顶点 + 索引），按设备类型变色由实例 offset 决定 */
export function markerGeometry(): Geometry {
  // 单位立方体，渲染时按实例缩放/平移
  const s = 0.8;
  const vertices = new Float32Array([
    -s, 0, -s, s, 0, -s, s, 0, s, -s, 0, s,
    -s, 2, -s, s, 2, -s, s, 2, s, -s, 2, s,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, // 底
    4, 5, 6, 4, 6, 7, // 顶
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]);
  return { vertices, indices };
}

export interface DeviceMarker {
  pos: [number, number, number];
  color: [number, number, number];
  scale: number;
}

export function collectMarkers(
  fountains: FountainDevice[],
  projectors: Projector[],
  lights: LightDevice[],
): DeviceMarker[] {
  const out: DeviceMarker[] = [];
  const typeColor: Record<FountainDevice['type'], [number, number, number]> = {
    straight: [0.3, 0.7, 1],
    sway: [0.3, 1, 0.8],
    mist: [0.8, 0.9, 1],
    screen: [0.4, 0.6, 1],
  };
  for (const f of fountains) {
    out.push({ pos: [f.pos.x, 0, f.pos.y], color: typeColor[f.type], scale: f.type === 'screen' ? 2 : 1 });
  }
  for (const p of projectors) out.push({ pos: [p.pos.x, 0, p.pos.y], color: [1, 0.75, 0.2], scale: 1.4 });
  for (const l of lights) out.push({ pos: [l.pos.x, 0, l.pos.y], color: [1, 0.4, 0.5], scale: 0.8 });
  return out;
}
