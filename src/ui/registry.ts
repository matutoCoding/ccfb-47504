// 跨模块调试/冒烟钩子注册表
export interface RehearsalApi {
  fps: number;
  particleCount: number;
  activeCount: number;
  gpuName: string;
  rendererKind: 'webgpu' | 'canvas2d';
  maxAlignMs: number;
  breakup: number;
  time: number;
}

export const rehearsalRegistry: { current: RehearsalApi | null } = { current: null };
