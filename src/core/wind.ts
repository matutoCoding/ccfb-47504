// 风场 -> 水幕破碎程度模型。TS 与 WGSL 端保持同一公式，UI 读数和画面表现一致
import type { WindState } from '../types';
import { clamp, deg2rad } from './math';

export interface ShatterInfo {
  /** 0..1 画面破碎指数，直接驱动投影抖动 / 模糊 / 碎裂 */
  factor: number;
  /** 横风分量（米/秒，垂直水幕法向的分量，破坏力的主要来源） */
  crosswind: number;
  /** 顺风分量（米/秒，沿水幕法向，主要造成整体漂移） */
  tailwind: number;
  /** 蒲福风级标签 */
  label: string;
  /** 运营建议 */
  advice: string;
}

/**
 * @param wind        当前风场
 * @param screenHeading 水幕法向朝向（弧度，喷头 heading）
 */
export function shatterInfo(wind: WindState, screenHeading: number): ShatterInfo {
  // 风的去向方向 vs 水幕法向：夹角 90° 时横风最大
  const delta = wind.direction - screenHeading;
  const crosswind = Math.abs(wind.speed * Math.sin(delta));
  const tailwind = wind.speed * Math.cos(delta);

  // 横风主导破碎（幕布被侧向撕扯），顺风只贡献漂移模糊
  const factor = clamp(crosswind / 9 + Math.max(0, tailwind) / 30, 0, 1);

  return {
    factor: Math.round(factor * 1000) / 1000,
    crosswind: Math.round(crosswind * 100) / 100,
    tailwind: Math.round(tailwind * 100) / 100,
    label: beaufortLabel(wind.speed),
    advice: adviceFor(factor),
  };
}

/** WGSL 里使用的同一公式（仅标量部分），保留一份便于对照 */
export const SHATTER_WGSL = `
fn shatterFactor(windSpeed: f32, windDir: f32, screenHeading: f32) -> f32 {
  let d = windDir - screenHeading;
  let cross = abs(windSpeed * sin(d));
  let tail = windSpeed * cos(d);
  return clamp(cross / 9.0 + max(0.0, tail) / 30.0, 0.0, 1.0);
}
`;

export function beaufortLabel(speed: number): string {
  const table: [number, string][] = [
    [0.3, '0 级 无风'],
    [1.6, '1 级 软风'],
    [3.4, '2 级 轻风'],
    [5.5, '3 级 微风'],
    [8, '4 级 和风'],
    [10.8, '5 级 清风'],
    [13.9, '6 级 强风'],
    [17.2, '7 级 疾风'],
  ];
  for (const [lim, label] of table) if (speed < lim) return label;
  return '8 级+ 大风（建议停演）';
}

function adviceFor(factor: number): string {
  if (factor < 0.15) return '画面稳定，正常演出';
  if (factor < 0.35) return '轻微抖动，可适当提高投影机亮度';
  if (factor < 0.6) return '明显破碎，建议降低水幕高度或暂缓高亮片段';
  if (factor < 0.8) return '严重破碎，建议切换至喷泉/灯光为主的备用段落';
  return '不具备投影条件，建议停演水幕画面';
}

/** 编排页风场预设：风速（米/秒）+ 风向（度） */
export const WIND_PRESETS: { name: string; speed: number; dirDeg: number }[] = [
  { name: '无风', speed: 0, dirDeg: 0 },
  { name: '微风 2m/s', speed: 2, dirDeg: 90 },
  { name: '和风 5m/s', speed: 5, dirDeg: 60 },
  { name: '清风 8m/s', speed: 8, dirDeg: 120 },
  { name: '强风 11m/s', speed: 11, dirDeg: 45 },
];

export function windFromDeg(speed: number, dirDeg: number): WindState {
  return { speed, direction: deg2rad(dirDeg) };
}
