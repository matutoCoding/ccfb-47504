// ============================================================
// Canvas2D 兼容预演渲染器: 当环境无 WebGPU 时兜底,
// 同样使用 ProjectionPainter 作为水幕信号源, 用 CPU 投影
// 矩阵把画面条带贴到水幕四边形, 并绘制简化水滴/激光。
// ============================================================
import type { Show, RuntimeState, Vec3 } from '../core/types';
import { clamp } from '../core/types';
import { mat4Perspective, mat4LookAt, mat4Multiply, mat4TransformPoint } from '../core/math';
import { ProjectionPainter } from './projection';
import type { CameraPose } from './renderer';

export class Fallback2DRenderer {
  readonly painter: ProjectionPainter;
  readonly particleCount = 6000;
  gpuName = 'Canvas2D 兼容模式(无 WebGPU)';
  fps = 60;
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private show: Show;
  private fpsEma = 60;
  private lastT = 0;

  constructor(canvas: HTMLCanvasElement, show: Show) {
    this.canvas = canvas;
    this.show = show;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D 不可用');
    this.ctx = ctx;
    this.painter = new ProjectionPainter(show.quality.projWidth || 1280, show.quality.projHeight || 720);
  }

  async init(): Promise<void> { this.resize(); }
  resize(): void {
    const p = this.canvas.parentElement;
    const w = this.canvas.clientWidth || p?.clientWidth || 960;
    const h = this.canvas.clientHeight || p?.clientHeight || 540;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  dispose(): void { /* noop */ }

  private project(m: Float32Array, p: Vec3, W: number, H: number): { x: number; y: number; z: number; w: number } {
    const c = mat4TransformPoint(m, p);
    const nx = c.x / c.w, ny = c.y / c.w;
    return { x: (nx * 0.5 + 0.5) * W, y: (1 - (ny * 0.5 + 0.5)) * H, z: c.z / c.w, w: c.w };
  }

  render(state: RuntimeState, pose: CameraPose, dt: number): void {
    const ctx = this.ctx;
    const W = this.canvas.clientWidth || 960;
    const H = this.canvas.clientHeight || 540;
    if (this.canvas.width !== Math.floor(W * Math.min(devicePixelRatio, 1.5))) this.resize();

    if (this.lastT > 0) this.fpsEma = this.fpsEma * 0.94 + (1 / Math.max(0.001, dt)) * 0.06;
    this.lastT = performance.now();
    this.fps = Math.round(this.fpsEma);

    const view = mat4LookAt(pose.eye, pose.target, { x: 0, y: 1, z: 0 });
    const proj = mat4Perspective((pose.fovDeg * Math.PI) / 180, W / H, 0.1, 400);
    const vp = mat4Multiply(proj, view);
    const P = (p: Vec3) => this.project(vp, p, W, H);

    // 天空
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#05070f'); sky.addColorStop(0.6, '#0a1428'); sky.addColorStop(1, '#101d33');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);

    // 地面
    ctx.fillStyle = '#0a0f1c';
    ctx.fillRect(0, H * 0.55, W, H * 0.45);

    // 观众区
    for (const az of this.show.venue.audienceZones) {
      ctx.beginPath();
      az.polygon.forEach((p, i) => { const q = P({ x: p.x, y: 0.02, z: p.z }); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
      ctx.closePath(); ctx.fillStyle = 'rgba(60,50,90,0.5)'; ctx.fill();
    }

    // 湖面(岸线多边形)
    const shore = this.show.venue.shore;
    ctx.beginPath();
    shore.forEach((p, i) => { const q = P({ x: p.x, y: 0, z: p.z }); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
    ctx.closePath();
    const wg = ctx.createLinearGradient(0, H * 0.3, 0, H);
    wg.addColorStop(0, '#0a2238'); wg.addColorStop(1, '#06121f');
    ctx.fillStyle = wg; ctx.fill();
    ctx.strokeStyle = 'rgba(90,200,255,0.8)'; ctx.lineWidth = 2; ctx.stroke();

    // 机位标记
    for (const vp2 of this.show.venue.viewpoints) {
      const q = P({ x: vp2.x, y: 2.6, z: vp2.z });
      ctx.fillStyle = '#8affc1';
      ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fill();
    }

    // 水幕投影(条带映射 + 风破碎)
    this.painter.paint(state.projection, state.time, state.beatPulse, state.beatIndex, state.sectionIndex);
    const A = this.show.venue.curtainA, B = this.show.venue.curtainB, topY = this.show.venue.curtainTopY;
    const img = this.painter.canvas;
    const strips = 48;
    const brk = state.wind.breakup;
    ctx.globalAlpha = 0.92;
    for (let i = 0; i < strips; i++) {
      const v0 = i / strips, v1 = (i + 1) / strips;
      const y0 = v0 * topY, y1 = v1 * topY;
      const l0 = P({ x: A.x + (B.x - A.x) * 0, y: y0, z: A.z + (B.z - A.z) * 0 });
      const r0 = P({ x: A.x + (B.x - A.x) * 1, y: y0, z: A.z + (B.z - A.z) * 1 });
      const l1 = P({ x: A.x, y: y1, z: A.z });
      const r1 = P({ x: B.x, y: y1, z: B.z });
      const windShift = Math.sin(state.time * 3 + i * 1.7) * brk * 14 * state.wind.dirX;
      const tear = ((Math.sin(i * 12.9898 + Math.floor(state.time * 8)) * 43758.5) % 1 + 1) % 1;
      if (tear < brk * 0.5) continue; // 破碎条带消失
      const dx = windShift + (tear - 0.5) * brk * 30;
      const x = (l0.x + l1.x) / 2 + dx;
      const y = (l0.y + l1.y) / 2;
      const wdt = Math.max(2, (r0.x + r1.x) / 2 - (l0.x + l1.x) / 2);
      const hgt = Math.max(2, (Math.abs(l1.y - l0.y) + Math.abs(r1.y - r0.y)) / 2 + 2);
      const sy = v0 * img.height;
      const sh = img.height / strips;
      ctx.drawImage(img, 0, sy, img.width, sh, x - wdt / 2, y - hgt / 2, wdt, hgt);
    }
    ctx.globalAlpha = 1;

    // 简化水滴/水柱(沿弹道画点)
    for (const f of state.fountains) {
      if (f.active < 0.3) continue;
      const col = `rgb(${Math.round(f.color[0] * 255)},${Math.round(f.color[1] * 255)},${Math.round(f.color[2] * 255)})`;
      ctx.fillStyle = col;
      const dots = f.type === 'curtain' ? 26 : f.type === 'mist' ? 14 : 18;
      for (let k = 0; k < dots; k++) {
        const ph = (k / dots + (state.time * (f.type === 'mist' ? 0.25 : 0.5)) % 1) % 1;
        let p: Vec3;
        if (f.type === 'curtain') {
          const u = k / dots;
          p = { x: A.x + (B.x - A.x) * u + Math.sin(k) * 0.3, y: topY * (1 - ph * ph), z: A.z + (B.z - A.z) * u };
        } else if (f.type === 'swing') {
          const yaw = f.yaw + Math.sin(state.time * f.swingFreq * 6.28 + f.phase) * f.swingAmp;
          const vUp = Math.sqrt(2 * 9.81 * Math.max(0.2, f.maxHeight));
          const life = (2 * vUp) / 9.81;
          const age = ph * life;
          p = {
            x: f.x + Math.sin(yaw) * f.reach * 0.9 * age + state.wind.dirX * state.wind.speed * 0.02 * age * age,
            y: f.y + vUp * age - 0.5 * 9.81 * age * age,
            z: f.z + Math.cos(yaw) * f.reach * 0.9 * age + state.wind.dirZ * state.wind.speed * 0.02 * age * age,
          };
        } else if (f.type === 'mist') {
          p = { x: f.x + Math.sin(k + state.time) * 1.5 + state.wind.dirX * state.wind.speed * ph * 3, y: f.y + ph * f.maxHeight * 1.4, z: f.z + Math.cos(k) * 1.5 + state.wind.dirZ * state.wind.speed * ph * 3 };
        } else {
          const vUp = Math.sqrt(2 * 9.81 * Math.max(0.2, f.maxHeight));
          const life = (2 * vUp) / 9.81;
          const age = ph * life;
          p = { x: f.x + Math.sin(k * 2.1) * 0.3 * age, y: f.y + vUp * age - 0.5 * 9.81 * age * age, z: f.z + Math.cos(k * 1.7) * 0.3 * age };
        }
        if (p.y < 0) continue;
        const q = P(p);
        if (q.z > 1) continue;
        ctx.globalAlpha = f.type === 'mist' ? 0.25 : 0.7;
        const r = f.type === 'mist' ? 3 : 1.6;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // 激光/光束
    ctx.globalCompositeOperation = 'lighter';
    for (const l of state.lights) {
      if (l.intensity <= 0.02) continue;
      const c = `rgba(${Math.round(l.color[0] * 255)},${Math.round(l.color[1] * 255)},${Math.round(l.color[2] * 255)})`;
      if (l.kind === 'laser') {
        const a = P({ x: l.x, y: l.y + 0.2, z: l.z });
        const b = P({ x: l.endX, y: l.endY, z: l.endZ });
        ctx.strokeStyle = c + ')';
        ctx.globalAlpha = 0.25 * l.intensity; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.globalAlpha = 0.9 * l.intensity; ctx.lineWidth = 1.6;
        ctx.strokeStyle = `rgb(${Math.round(l.color[0] * 255)},255,255)`;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      } else {
        const a = P({ x: l.x, y: l.y, z: l.z });
        const b = P({ x: l.tx, y: l.ty, z: l.tz });
        ctx.globalAlpha = 0.1 * l.intensity; ctx.strokeStyle = c + ')'; ctx.lineWidth = 18;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    void clamp;
  }
}
