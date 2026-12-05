// ============================================================
// 极简 4x4 矩阵 / 向量工具(列主序, 与 WebGPU/WGSL 一致)
// ============================================================
import type { Vec3 } from './types';

export type Mat4 = Float32Array; // 16, column-major

export function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function mat4Perspective(fovYRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovYRad / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}
export function vec3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}
export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
export function vec3Len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}
export function vec3Normalize(a: Vec3): Vec3 {
  const l = vec3Len(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

/** lookAt 视图矩阵(列主序) */
export function mat4LookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const z = vec3Normalize(vec3Sub(eye, target));
  const x = vec3Normalize(vec3Cross(up, z));
  const y = vec3Cross(z, x);
  const m = new Float32Array(16);
  m[0] = x.x; m[1] = y.x; m[2] = z.x; m[3] = 0;
  m[4] = x.y; m[5] = y.y; m[6] = z.y; m[7] = 0;
  m[8] = x.z; m[9] = y.z; m[10] = z.z; m[11] = 0;
  m[12] = -vec3Dot(x, eye);
  m[13] = -vec3Dot(y, eye);
  m[14] = -vec3Dot(z, eye);
  m[15] = 1;
  return m;
}

/** 把世界点变换到裁剪空间(用于 CPU 侧取投影 UV) */
export function mat4TransformPoint(m: Mat4, p: Vec3): { x: number; y: number; z: number; w: number } {
  const x = p.x, y = p.y, z = p.z;
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return {
    x: m[0] * x + m[4] * y + m[8] * z + m[12],
    y: m[1] * x + m[5] * y + m[9] * z + m[13],
    z: m[2] * x + m[6] * y + m[10] * z + m[14],
    w,
  };
}

/** 由焦距(mm)与传感器高度(mm, 16:9 投影机常用 ~13.6mm 对应 0.61" DMD 等)估算垂直视场 */
export function fovFromLens(lensMm: number, sensorHeightMm = 13.6): number {
  return (2 * Math.atan(sensorHeightMm / (2 * lensMm)) * 180) / Math.PI;
}

/** 投射比 = 投射距离 / 画面宽度 */
export function throwRatio(distance: number, imageWidth: number): number {
  return distance / Math.max(0.1, imageWidth);
}

/** 风方向(度) -> 水平单位向量(风去向) */
export function windDirVector(dirDeg: number): { x: number; z: number } {
  const r = (dirDeg * Math.PI) / 180;
  return { x: Math.sin(r), z: Math.cos(r) };
}

/**
 * 破碎程度模型(CPU 与 shader 共用同一公式口径):
 * 风速越大、阵风越强, 水幕画面被撕裂越严重。返回 0..1。
 */
export function breakupFromWind(speed: number, gust: number, enabled: boolean): number {
  if (!enabled) return 0.04; // 无风时仍有轻微水幕扰动
  const base = clamp01((speed - 1.5) / 13);
  const g = clamp01(gust);
  return clamp01(base * 0.78 + g * 0.22 * (0.4 + base));
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 简易确定性哈希( shader 中另有对应实现) */
export function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
