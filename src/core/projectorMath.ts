// 投影机光学几何：覆盖尺寸、投射角、视锥基向量。表单校验与 GPU 视锥共用
import type { FountainDevice, Projector, Vec2 } from '../types';
import { cross, deg2rad, mat4LookAt, norm, sub, type Mat4, type Vec3 } from './math';

/** 全画幅传感器宽度（毫米），用于镜头换算 */
export const SENSOR_WIDTH_MM = 36;
export const SENSOR_HEIGHT_MM = 20.25; // 16:9

export interface ProjectionGeometry {
  /** 投影机世界坐标（灯杆/浮台高度 2.5m） */
  eye: Vec3;
  /** 水幕中心（世界坐标） */
  target: Vec3;
  /** 投射距离（米） */
  distance: number;
  /** 幕布处画面宽 / 高（米） */
  imageWidth: number;
  imageHeight: number;
  /** 水平 / 垂直视场角（弧度） */
  fovX: number;
  fovY: number;
  /** 视图矩阵（传给 CPU 端调试，GPU 端在 WGSL 内重建基向量） */
  view: Mat4;
  /** 单位光通量在幕布上的照度估算（lux 比例值） */
  brightnessRatio: number;
  /** 几何告警 */
  warnings: string[];
}

export function projectorEye(p: Projector): Vec3 {
  return [p.pos.x, 2.5, p.pos.y];
}

export function screenCenter(f: FountainDevice): Vec3 {
  return [f.pos.x, f.maxHeight * 0.55, f.pos.y];
}

export function computeProjectionGeometry(p: Projector, target: FountainDevice): ProjectionGeometry {
  const eye = projectorEye(p);
  const aim = screenCenter(target);
  const delta = sub(eye, aim);
  const distance = Math.sqrt(delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2]);
  const imageWidth = (SENSOR_WIDTH_MM * distance) / p.lensMm;
  const imageHeight = (SENSOR_HEIGHT_MM * distance) / p.lensMm;
  const fovX = 2 * Math.atan(SENSOR_WIDTH_MM / (2 * p.lensMm));
  const fovY = 2 * Math.atan(SENSOR_HEIGHT_MM / (2 * p.lensMm));
  const view = mat4LookAt(eye, aim);

  // 照度 ∝ 流明 / 面积，再乘倾角余弦修正
  const area = imageWidth * imageHeight;
  const tilt = deg2rad(p.pitchDeg);
  const brightnessRatio = (p.lumens / Math.max(1, area)) * Math.cos(tilt) * p.brightness;

  const warnings: string[] = [];
  if (distance > 60) warnings.push('投射距离超过 60m，亮度衰减明显');
  if (imageWidth < target.width * 0.8) warnings.push('画面宽小于水幕宽，幕布无法打满');
  if (imageWidth > target.width * 1.6) warnings.push('画面远超水幕宽度，光溢出到湖面');
  if (Math.abs(p.pitchDeg) > 45) warnings.push('倾角过大，梯形畸变严重');
  if (p.lumens < 8000) warnings.push('亮度低于 8000 流明，户外夜演偏暗');

  return { eye, target: aim, distance, imageWidth, imageHeight, fovX, fovY, view, brightnessRatio, warnings };
}

/** 投影机朝向基向量（right/up/forward），WGSL 投影采样用 */
export function projectorBasis(p: Projector, target: FountainDevice): { right: Vec3; up: Vec3; forward: Vec3 } {
  const eye = projectorEye(p);
  const forward = norm(sub(screenCenter(target), eye));
  // right ≈ 水平面内垂直 forward；up = right × forward
  const right = norm(cross([0, 1, 0], forward));
  const up = norm(cross(right, forward));
  return { right, up, forward };
}

/** 2D 平面工具：两点距离 */
export function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
