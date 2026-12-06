import { describe, expect, it } from 'vitest';
import { computeProjectionGeometry } from '../src/core/projectorMath';
import type { FountainDevice, Projector } from '../src/types';

const screen: FountainDevice = {
  id: 's1', name: '水幕', type: 'screen',
  pos: { x: 0, y: 0 }, heading: Math.PI / 2, maxHeight: 24,
  swayAmplitude: 0, swayRate: 0, width: 30,
};

function projector(patch: Partial<Projector> = {}): Projector {
  return {
    id: 'p1', name: '投影', pos: { x: 0, y: 42 },
    lumens: 20000, lensMm: 40, pitchDeg: 18, yawDeg: 0,
    targetScreenId: 's1', imageId: 'img', brightness: 1, ...patch,
  };
}

describe('投射几何', () => {
  it('画面尺寸随距离/焦距符合薄透镜公式', () => {
    const g = computeProjectionGeometry(projector(), screen);
    // 距离约 sqrt(42² + 高度差²)
    expect(g.distance).toBeGreaterThan(40);
    // imageWidth = 36mm * dist / 40mm = 0.9 * dist
    expect(g.imageWidth).toBeCloseTo(0.9 * g.distance, 1);
    expect(g.imageHeight).toBeCloseTo((20.25 / 36) * g.imageWidth, 1);
  });

  it('长焦镜头画面更小更亮（照度比更高）', () => {
    const wide = computeProjectionGeometry(projector({ lensMm: 24 }), screen);
    const tele = computeProjectionGeometry(projector({ lensMm: 60 }), screen);
    expect(tele.imageWidth).toBeLessThan(wide.imageWidth);
    expect(tele.brightnessRatio).toBeGreaterThan(wide.brightnessRatio);
  });

  it('低亮度投影机产生告警', () => {
    const g = computeProjectionGeometry(projector({ lumens: 3000 }), screen);
    expect(g.warnings.some((w) => w.includes('流明'))).toBe(true);
  });

  it('画面打不满水幕时产生告警', () => {
    // 100mm 长焦在 43m 处画面仅约 15.6m，小于 30m 水幕的 0.8 倍
    const g = computeProjectionGeometry(projector({ lensMm: 100 }), screen);
    expect(g.warnings.some((w) => w.includes('打满'))).toBe(true);
  });

  it('合理配置无告警', () => {
    const g = computeProjectionGeometry(projector(), screen);
    expect(g.warnings).toHaveLength(0);
  });
});
