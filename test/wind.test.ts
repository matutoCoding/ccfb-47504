import { describe, expect, it } from 'vitest';
import { shatterInfo, beaufortLabel } from '../src/core/wind';
import { deg2rad } from '../src/core/math';

describe('风场破碎模型', () => {
  it('无风时破碎指数为 0', () => {
    const info = shatterInfo({ speed: 0, direction: 0 }, deg2rad(90));
    expect(info.factor).toBe(0);
    expect(info.advice).toContain('稳定');
  });

  it('正横风（风向垂直水幕法向）破坏最大', () => {
    // 水幕法向 90°，风向 0° 或 180° 即正横风
    const cross = shatterInfo({ speed: 9, direction: 0 }, deg2rad(90));
    const tail = shatterInfo({ speed: 9, direction: deg2rad(90) }, deg2rad(90));
    expect(cross.factor).toBeGreaterThan(tail.factor);
    expect(cross.factor).toBeCloseTo(1, 1);
  });

  it('破碎指数随横风单调不减', () => {
    const f2 = shatterInfo({ speed: 2, direction: 0 }, deg2rad(90)).factor;
    const f5 = shatterInfo({ speed: 5, direction: 0 }, deg2rad(90)).factor;
    const f8 = shatterInfo({ speed: 8, direction: 0 }, deg2rad(90)).factor;
    expect(f5).toBeGreaterThan(f2);
    expect(f8).toBeGreaterThan(f5);
  });

  it('风级标签边界正确', () => {
    expect(beaufortLabel(0)).toContain('0 级');
    expect(beaufortLabel(2)).toContain('2 级');
    expect(beaufortLabel(20)).toContain('停演');
  });
});
