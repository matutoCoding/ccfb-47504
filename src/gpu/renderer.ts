// ============================================================
// WebGPU 渲染器
//  - 合并静态场景(场地/岸线/观众区/设备)为单次索引绘制
//  - 湖面程序波纹
//  - 水幕网格: 投影机 VP 透视映射 + 风致破碎
//  - 200,000 水滴实例广告牌(解析运动, 零 CPU 粒子更新)
//  - 激光/光束动态丝带(加色)
//  - 投影内容 Canvas2D -> GPU 纹理每帧拷贝
// ============================================================
import type { Show, RuntimeState, Vec3, FountainDevice, LightDevice } from '../core/types';
import { clamp, hexToRgb01 } from '../core/types';
import { mat4Perspective, mat4LookAt, mat4Multiply, vec3Normalize, vec3Sub, vec3Cross } from '../core/math';
import { ProjectionPainter } from './projection';
import {
  BG_WGSL, STATIC_WGSL, LAKE_WGSL, CURTAIN_WGSL, PARTICLE_WGSL, RIBBON_WGSL,
} from './shaders';

export interface CameraPose { eye: Vec3; target: Vec3; fovDeg: number }

const MAX_EMITTERS = 256;
const PARTICLE_CAP = 200000;

// ---------------- 静态网格构建器 ----------------

class MeshBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  private vert(p: Vec3, n: Vec3, c: [number, number, number]): number {
    const i = this.pos.length / 3;
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(c[0], c[1], c[2]);
    return i;
  }

  addBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: [number, number, number], rotY = 0, rotX = 0): void {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const local: Vec3[] = [
      { x: -hx, y: -hy, z: -hz }, { x: hx, y: -hy, z: -hz }, { x: hx, y: hy, z: -hz }, { x: -hx, y: hy, z: -hz },
      { x: -hx, y: -hy, z: hz }, { x: hx, y: -hy, z: hz }, { x: hx, y: hy, z: hz }, { x: -hx, y: hy, z: hz },
    ];
    const ry = Math.cos(rotY), sy_ = Math.sin(rotY);
    const rx = Math.cos(rotX), sx_ = Math.sin(rotX);
    const xf = (p: Vec3): Vec3 => {
      // rotX 绕 X
      let y = p.y * rx - p.z * sx_;
      let z = p.y * sx_ + p.z * rx;
      let x = p.x;
      // rotY 绕 Y
      const x2 = x * ry + z * sy_;
      const z2 = -x * sy_ + z * ry;
      return { x: x2 + cx, y: y + cy, z: z2 + cz };
    };
    const nf = (n: Vec3): Vec3 => {
      let y = n.y * rx - n.z * sx_;
      let z = n.y * sx_ + n.z * rx;
      let x = n.x;
      const x2 = x * ry + z * sy_;
      const z2 = -x * sy_ + z * ry;
      return vec3Normalize({ x: x2, y, z: z2 });
    };
    const faces: { q: [number, number, number, number]; n: Vec3 }[] = [
      { q: [0, 3, 2, 1], n: { x: 0, y: 0, z: -1 } },
      { q: [4, 5, 6, 7], n: { x: 0, y: 0, z: 1 } },
      { q: [0, 4, 7, 3], n: { x: -1, y: 0, z: 0 } },
      { q: [1, 2, 6, 5], n: { x: 1, y: 0, z: 0 } },
      { q: [3, 7, 6, 2], n: { x: 0, y: 1, z: 0 } },
      { q: [0, 1, 5, 4], n: { x: 0, y: -1, z: 0 } },
    ];
    for (const f of faces) {
      const base = this.pos.length / 3;
      for (const vi of f.q) this.vert(xf(local[vi]), nf(f.n), color);
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  addCylinderBetween(a: Vec3, b: Vec3, r: number, color: [number, number, number], seg = 10): void {
    const axis = vec3Normalize(vec3Sub(b, a));
    const up: Vec3 = Math.abs(axis.y) > 0.92 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const u = vec3Normalize(vec3Cross(axis, up));
    const v = vec3Cross(axis, u);
    const ring = (c: Vec3, i: number): Vec3 => {
      const ang = (i / seg) * Math.PI * 2;
      return {
        x: c.x + (u.x * Math.cos(ang) + v.x * Math.sin(ang)) * r,
        y: c.y + (u.y * Math.cos(ang) + v.y * Math.sin(ang)) * r,
        z: c.z + (u.z * Math.cos(ang) + v.z * Math.sin(ang)) * r,
      };
    };
    const nrm = (i: number): Vec3 => {
      const ang = (i / seg) * Math.PI * 2;
      return vec3Normalize({
        x: u.x * Math.cos(ang) + v.x * Math.sin(ang),
        y: u.y * Math.cos(ang) + v.y * Math.sin(ang),
        z: u.z * Math.cos(ang) + v.z * Math.sin(ang),
      });
    };
    for (let i = 0; i < seg; i++) {
      const a0 = ring(a, i), a1 = ring(a, i + 1);
      const b0 = ring(b, i), b1 = ring(b, i + 1);
      const n0 = nrm(i), n1 = nrm(i + 1);
      const base = this.pos.length / 3;
      this.vert(a0, n0, color); this.vert(b0, n0, color); this.vert(b1, n1, color);
      this.vert(a0, n0, color); this.vert(b1, n1, color); this.vert(a1, n1, color);
      this.idx.push(base, base + 1, base + 2, base + 3, base + 4, base + 5);
    }
    // 端盖
    const ca = this.vert(a, vec3Scale(axis, -1), color);
    const cb = this.vert(b, axis, color);
    for (let i = 0; i < seg; i++) {
      const a0 = ring(a, i), a1 = ring(a, i + 1);
      const i0 = this.vert(a0, vec3Scale(axis, -1), color);
      const i1 = this.vert(a1, vec3Scale(axis, -1), color);
      this.idx.push(ca, i1, i0);
      const b0 = ring(b, i), b1 = ring(b, i + 1);
      const j0 = this.vert(b0, axis, color);
      const j1 = this.vert(b1, axis, color);
      this.idx.push(cb, j0, j1);
    }
  }

  /** XZ 平面折线丝带(岸线) */
  addRibbon(points: { x: number; z: number }[], y: number, width: number, color: [number, number, number]): void {
    const n = points.length;
    const left: number[] = [];
    const right: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[Math.min(n - 1, i + 1)];
      let tx = p1.x - p0.x, tz = p1.z - p0.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      const nx = -tz, nz = tx;
      const hw = width / 2;
      left.push(this.vert({ x: p.x + nx * hw, y, z: p.z + nz * hw }, { x: 0, y: 1, z: 0 }, color));
      right.push(this.vert({ x: p.x - nx * hw, y, z: p.z - nz * hw }, { x: 0, y: 1, z: 0 }, color));
    }
    for (let i = 0; i < n - 1; i++) {
      const a = left[i], b = right[i], c = left[i + 1], d = right[i + 1];
      this.idx.push(a, b, c, c, b, d);
    }
  }

  /** XZ 多边形扇形填充(观众区) */
  addFanPolygon(poly: { x: number; z: number }[], y: number, color: [number, number, number]): void {
    const cx = poly.reduce((s, p) => s + p.x, 0) / poly.length;
    const cz = poly.reduce((s, p) => s + p.z, 0) / poly.length;
    const center = this.vert({ x: cx, y, z: cz }, { x: 0, y: 1, z: 0 }, color);
    const ids = poly.map((p) => this.vert({ x: p.x, y, z: p.z }, { x: 0, y: 1, z: 0 }, color));
    for (let i = 0; i < poly.length; i++) {
      this.idx.push(center, ids[i], ids[(i + 1) % poly.length]);
    }
  }

  build(): { vertices: Float32Array; indices: Uint32Array; indexCount: number } {
    const v = new Float32Array(this.pos.length / 3 * 9);
    for (let i = 0; i < this.pos.length / 3; i++) {
      v.set(this.pos.slice(i * 3, i * 3 + 3), i * 9);
      v.set(this.nor.slice(i * 3, i * 3 + 3), i * 9 + 3);
      v.set(this.col.slice(i * 3, i * 3 + 3), i * 9 + 6);
    }
    return { vertices: v, indices: new Uint32Array(this.idx), indexCount: this.idx.length };
  }
}

function vec3Scale(a: Vec3, s: number): Vec3 { return { x: a.x * s, y: a.y * s, z: a.z * s }; }

// ---------------- 轨道相机(环绕 + 机位飞行) ----------------

export class OrbitRig {
  target: Vec3 = { x: 0, y: 6, z: -4 };
  radius = 48;
  az = 0;          // 0 = 从 +Z(观众侧)看
  polar = 1.22;   // 相对 +Y 的夹角
  fovDeg = 55;
  private fly: {
    t0: number; dur: number;
    fromEye: Vec3; toEye: Vec3; fromTarget: Vec3; toTarget: Vec3; fromFov: number; toFov: number;
  } | null = null;
  eye: Vec3 = { x: 0, y: 0, z: 0 };

  constructor() { this.syncEye(); }

  private syncEye(): void {
    const sp = Math.sin(this.polar), cp = Math.cos(this.polar);
    this.eye = {
      x: this.target.x + this.radius * sp * Math.sin(this.az),
      y: this.target.y + this.radius * cp,
      z: this.target.z + this.radius * sp * Math.cos(this.az),
    };
  }

  /** 从当前姿态飞转到指定机位 */
  flyTo(pose: CameraPose, dur = 2.5): void {
    this.fly = {
      t0: performance.now() / 1000, dur,
      fromEye: { ...this.eye }, toEye: { ...pose.eye },
      fromTarget: { ...this.target }, toTarget: { ...pose.target },
      fromFov: this.fovDeg, toFov: pose.fovDeg ?? this.fovDeg,
    };
  }

  /** 用户手动拖拽 -> 退出飞转, 接管为环绕 */
  takeOver(): void {
    if (this.fly) {
      this.fly = null;
      // 由当前 eye/target 反推球坐标
      const d = vec3Sub(this.eye, this.target);
      this.radius = Math.hypot(d.x, d.y, d.z);
      this.polar = Math.acos(clamp(d.y / this.radius, -1, 1));
      this.az = Math.atan2(d.x, d.z);
    }
  }

  rotate(dx: number, dy: number): void {
    this.takeOver();
    this.az -= dx * 0.005;
    this.polar = clamp(this.polar - dy * 0.005, 0.12, 1.52);
    this.syncEye();
  }
  zoom(delta: number): void {
    this.takeOver();
    this.radius = clamp(this.radius * Math.exp(delta * 0.0011), 7, 150);
    this.syncEye();
  }
  pan(dx: number, dy: number): void {
    this.takeOver();
    const pose = this.getPose();
    const fwd = vec3Normalize(vec3Sub(this.target, this.eye));
    const right = vec3Normalize(vec3Cross(fwd, { x: 0, y: 1, z: 0 }));
    const up = vec3Cross(right, fwd);
    const k = this.radius * 0.0016;
    this.target.x -= (right.x * dx + up.x * dy) * k;
    this.target.y -= (right.y * dx + up.y * dy) * k;
    this.target.z -= (right.z * dx + up.z * dy) * k;
    void pose;
    this.syncEye();
  }

  update(_dt: number): void {
    if (!this.fly) { this.syncEye(); return; }
    const now = performance.now() / 1000;
    let k = clamp((now - this.fly.t0) / this.fly.dur, 0, 1);
    k = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; // easeInOutCubic
    const f = this.fly;
    this.eye = {
      x: f.fromEye.x + (f.toEye.x - f.fromEye.x) * k,
      y: f.fromEye.y + (f.toEye.y - f.fromEye.y) * k,
      z: f.fromEye.z + (f.toEye.z - f.fromEye.z) * k,
    };
    this.target = {
      x: f.fromTarget.x + (f.toTarget.x - f.fromTarget.x) * k,
      y: f.fromTarget.y + (f.toTarget.y - f.fromTarget.y) * k,
      z: f.fromTarget.z + (f.toTarget.z - f.fromTarget.z) * k,
    };
    this.fovDeg = f.fromFov + (f.toFov - f.fromFov) * k;
    if (k >= 1) {
      this.fly = null;
      const d = vec3Sub(this.eye, this.target);
      this.radius = Math.hypot(d.x, d.y, d.z);
      this.polar = Math.acos(clamp(d.y / this.radius, -1, 1));
      this.az = Math.atan2(d.x, d.z);
    }
  }

  getPose(): CameraPose {
    return { eye: { ...this.eye }, target: { ...this.target }, fovDeg: this.fovDeg };
  }
}

// ---------------- WebGPU 渲染器 ----------------

export class WebGPURenderer {
  readonly painter: ProjectionPainter;
  readonly particleCount: number;
  /** 实际绘制实例数(可在性能面板下调, 缓冲始终按 particleCount 构建) */
  activeCount: number;
  gpuName = 'WebGPU';
  fps = 60;
  private canvas: HTMLCanvasElement;
  private show: Show;
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private uboBuf!: GPUBuffer;
  private ubo = new Float32Array(64);
  private emitBuf!: GPUBuffer;
  private emitData = new Float32Array(MAX_EMITTERS * 20);
  private projTex!: GPUTexture;
  private sampler!: GPUSampler;
  private depthTex: GPUTexture | null = null;
  private depthView: GPUTextureView | null = null;
  private staticVB!: GPUBuffer;
  private staticIB!: GPUBuffer;
  private staticIndexCount = 0;
  private lakeVB!: GPUBuffer;
  private lakeIB!: GPUBuffer;
  private curtainVB!: GPUBuffer;
  private curtainIB!: GPUBuffer;
  private curtainIndexCount = 0;
  private cornerVB!: GPUBuffer;
  private instVB!: GPUBuffer;
  private ribbonVB!: GPUBuffer;
  private ribbonData = new Float32Array(24000 * 9);
  private ribbonVerts = 0;
  private pipes: Record<string, GPURenderPipeline> = {};
  private binds: Record<string, GPUBindGroup> = {};
  private camEye: Vec3 = { x: 0, y: 20, z: 40 };
  private fpsEma = 60;
  private lastFrameT = 0;
  private disposed = false;
  private resizeObs: ResizeObserver | null = null;
  private dpr = 1;
  private width = 1;
  private height = 1;
  private lakeIndexCount = 0;

  /** 类型化数组写入(规避 TS 5.9 泛型 TypedArray 与 WebGPU 类型的严格匹配) */
  private writeData(buf: GPUBuffer, data: Float32Array | Uint32Array): void {
    this.device.queue.writeBuffer(buf, 0, data as unknown as BufferSource);
  }

  constructor(canvas: HTMLCanvasElement, show: Show) {
    this.canvas = canvas;
    this.show = show;
    this.particleCount = show.quality.particleCount || PARTICLE_CAP;
    this.activeCount = this.particleCount;
    this.painter = new ProjectionPainter(show.quality.projWidth || 1280, show.quality.projHeight || 720);
  }

  async init(): Promise<void> {
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('无法获取 WebGPU 适配器(可能需要开启硬件加速/Flags)');
    const info = (adapter as unknown as { info?: { description?: string; device?: string; vendor?: string } }).info;
    if (info) this.gpuName = info.description || info.device || info.vendor || 'WebGPU 设备';
    this.device = await adapter.requestDevice();
    this.device.pushErrorScope('validation');

    const ctx = this.canvas.getContext('webgpu');
    if (!ctx) throw new Error('无法创建 WebGPU 画布上下文');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });

    // UBO(256B)
    this.uboBuf = this.device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // 发射器 storage(256 * 80B)
    this.emitBuf = this.device.createBuffer({ size: MAX_EMITTERS * 80, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    // 投影纹理
    const pw = this.painter.canvas.width, ph = this.painter.canvas.height;
    this.projTex = this.device.createTexture({
      size: [pw, ph], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.sampler = this.device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    this.buildStatic();
    this.buildLake();
    this.buildCurtain();
    this.buildParticles();
    this.buildRibbonBuffer();
    this.buildPipelines();
    this.buildBindGroups();

    this.resize();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.canvas.parentElement ?? this.canvas);

    const err = await this.device.popErrorScope();
    if (err) throw new Error(`WebGPU 初始化校验失败: ${err.message}`);
  }

  // ---------------- 资源构建 ----------------

  private uploadMesh(mb: MeshBuilder): void {
    const { vertices, indices, indexCount } = mb.build();
    this.staticVB = this.device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.staticVB, vertices);
    this.staticIB = this.device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.staticIB, indices);
    this.staticIndexCount = indexCount;
  }

  private buildStatic(): void {
    const s = this.show;
    const mb = new MeshBuilder();
    const C = (hex: string): [number, number, number] => hexToRgb01(hex);
    const metal: [number, number, number] = [0.22, 0.27, 0.38];
    const darkMetal: [number, number, number] = [0.12, 0.15, 0.22];

    // 大地
    mb.addBox(0, -0.18, 6, 230, 0.3, 150, [0.045, 0.06, 0.10]);
    // 岸线石带 + 发光边线
    mb.addRibbon(s.venue.shore, 0.05, 2.4, [0.16, 0.20, 0.30]);
    mb.addRibbon(s.venue.shore, 0.09, 0.34, [0.30, 0.75, 1.0]);
    // 观众区垫
    for (const az of s.venue.audienceZones) mb.addFanPolygon(az.polygon, 0.02, [0.09, 0.085, 0.15]);
    // 观演机位标记
    for (const vp of s.venue.viewpoints) {
      mb.addCylinderBetween({ x: vp.x, y: 0, z: vp.z }, { x: vp.x, y: 2.3, z: vp.z }, 0.07, [0.35, 0.5, 0.45], 8);
      mb.addBox(vp.x, 2.55, vp.z, 0.4, 0.4, 0.4, [0.55, 1.0, 0.78]);
    }
    // 水幕顶管 + 塔架
    const ca = s.venue.curtainA, cb = s.venue.curtainB, topY = s.venue.curtainTopY;
    mb.addCylinderBetween({ x: ca.x, y: topY - 0.2, z: ca.z }, { x: cb.x, y: topY - 0.2, z: cb.z }, 0.18, metal, 12);
    mb.addCylinderBetween({ x: ca.x, y: 0, z: ca.z }, { x: ca.x, y: topY - 0.2, z: ca.z }, 0.22, darkMetal, 10);
    mb.addCylinderBetween({ x: cb.x, y: 0, z: cb.z }, { x: cb.x, y: topY - 0.2, z: cb.z }, 0.22, darkMetal, 10);

    // 喷泉喷头
    for (const f of s.fountains) this.buildFountainMesh(mb, f, metal, darkMetal);
    // 投影机
    for (const p of s.projectors) this.buildProjectorMesh(mb, p);
    // 灯光/激光
    for (const l of s.lights) this.buildLightMesh(mb, l);

    this.uploadMesh(mb);
  }

  private buildFountainMesh(mb: MeshBuilder, f: FountainDevice, metal: [number, number, number], dark: [number, number, number]): void {
    if (f.type === 'curtain') {
      mb.addCylinderBetween({ x: f.x, y: f.y - 0.5, z: f.z }, { x: f.x, y: f.y + 0.15, z: f.z }, 0.13, metal, 8);
      mb.addBox(f.x, f.y + 0.1, f.z, 0.34, 0.18, 0.34, dark);
    } else {
      const r = f.type === 'mist' ? 0.3 : 0.15;
      mb.addCylinderBetween({ x: f.x, y: 0, z: f.z }, { x: f.x, y: 0.55, z: f.z }, r, metal, 8);
      mb.addBox(f.x, 0.62, f.z, r * 2.2, 0.16, r * 2.2, hexToRgb01(f.color).map((v) => v * 0.7) as [number, number, number]);
    }
  }

  private buildProjectorMesh(mb: MeshBuilder, p: Show['projectors'][number]): void {
    const pos: Vec3 = { x: p.x, y: p.y, z: p.z };
    const target: Vec3 = { x: p.tx, y: p.ty, z: p.tz };
    const dir = vec3Normalize(vec3Sub(target, pos));
    // 塔
    mb.addCylinderBetween({ x: p.x, y: 0, z: p.z }, { x: p.x, y: p.y - 0.45, z: p.z }, 0.17, [0.16, 0.20, 0.29], 10);
    // 机身(沿朝向)
    const yaw = Math.atan2(dir.x, dir.z);
    const pitch = Math.asin(clamp(dir.y, -1, 1));
    mb.addBox(p.x, p.y, p.z, 1.15, 0.68, 0.95, [0.15, 0.18, 0.26], yaw, -pitch);
    // 镜头筒 + 发光镜片
    const l0 = { x: p.x + dir.x * 0.45, y: p.y + dir.y * 0.45, z: p.z + dir.z * 0.45 };
    const l1 = { x: p.x + dir.x * 1.0, y: p.y + dir.y * 1.0, z: p.z + dir.z * 1.0 };
    mb.addCylinderBetween(l0, l1, 0.24, [0.05, 0.06, 0.10], 12);
    mb.addCylinderBetween(
      { x: l1.x - dir.x * 0.04, y: l1.y - dir.y * 0.04, z: l1.z - dir.z * 0.04 },
      { x: l1.x + dir.x * 0.06, y: l1.y + dir.y * 0.06, z: l1.z + dir.z * 0.06 },
      0.19, [0.45, 0.75, 1.0], 12,
    );
  }

  private buildLightMesh(mb: MeshBuilder, l: LightDevice): void {
    const col = hexToRgb01(l.color);
    mb.addCylinderBetween({ x: l.x, y: 0, z: l.z }, { x: l.x, y: l.y, z: l.z }, 0.09, [0.18, 0.22, 0.32], 8);
    mb.addBox(l.x, l.y, l.z, 0.55, 0.42, 0.55, [0.12, 0.14, 0.21]);
    mb.addBox(l.x, l.y + 0.18, l.z, 0.3, 0.22, 0.3, col);
  }

  private buildLake(): void {
    const shore = this.show.venue.shore;
    const c = this.show.venue.lakeCenter;
    const verts: number[] = [];
    const idx: number[] = [];
    // 中心顶点
    verts.push(c.x, 0, c.z, 0.5, 0.5);
    for (const p of shore) {
      verts.push(p.x, 0, p.z, (p.x / 90) + 0.5, (p.z / 56) + 0.5);
    }
    for (let i = 0; i < shore.length; i++) {
      idx.push(0, 1 + i, 1 + ((i + 1) % shore.length));
    }
    const v = new Float32Array(verts);
    const ind = new Uint32Array(idx);
    this.lakeIndexCount = ind.length;
    this.lakeVB = this.device.createBuffer({ size: v.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.lakeVB, v);
    this.lakeIB = this.device.createBuffer({ size: ind.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.lakeIB, ind);
  }

  private buildCurtain(): void {
    const s = this.show;
    const a = s.venue.curtainA, b = s.venue.curtainB;
    const W = Math.hypot(b.x - a.x, b.z - a.z);
    const topY = s.venue.curtainTopY;
    const NU = 120, NV = 48;
    const verts: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      for (let i = 0; i <= NU; i++) {
        const u = i / NU;
        const lx = (u - 0.5) * W;
        const ly = v * topY;
        verts.push(lx, ly, 0, u, v);
      }
    }
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const r0 = j * (NU + 1) + i;
        const r1 = r0 + 1;
        const r2 = r0 + (NU + 1);
        const r3 = r2 + 1;
        idx.push(r0, r2, r1, r1, r2, r3);
      }
    }
    const v = new Float32Array(verts);
    const ind = new Uint32Array(idx);
    this.curtainVB = this.device.createBuffer({ size: v.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.curtainVB, v);
    this.curtainIB = this.device.createBuffer({ size: ind.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.curtainIB, ind);
    this.curtainIndexCount = ind.length;
  }

  private buildParticles(): void {
    // 广告牌四角(6 顶点 = 2 三角形)
    const corners = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]);
    this.cornerVB = this.device.createBuffer({ size: corners.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.cornerVB, corners);

    // 发射器权重(按类型; 水幕粒子承载投影, 占比最高)
    const typeWeight: Record<string, number> = { curtain: 0.6, direct: 0.24, swing: 0.12, mist: 0.04 };
    const counts: Record<string, number> = { curtain: 0, direct: 0, swing: 0, mist: 0 };
    for (const f of this.show.fountains) counts[f.type]++;
    const weights = this.show.fountains.map((f) => (counts[f.type] > 0 ? typeWeight[f.type] / counts[f.type] : 0));
    const cum: number[] = [];
    let acc = 0;
    for (const w of weights) { acc += w; cum.push(acc); }
    const N = this.particleCount;
    const data = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      const pick = Math.random() * acc;
      let ei = 0;
      while (ei < cum.length - 1 && cum[ei] < pick) ei++;
      data[i * 4 + 0] = ei;
      data[i * 4 + 1] = Math.random();
      data[i * 4 + 2] = Math.random();
      data[i * 4 + 3] = Math.random();
    }
    this.instVB = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.writeData(this.instVB, data);
  }

  private buildRibbonBuffer(): void {
    this.ribbonVB = this.device.createBuffer({ size: this.ribbonData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  }

  // ---------------- 管线 ----------------

  private shaderModule(code: string, label: string): GPUShaderModule {
    return this.device.createShaderModule({ label, code });
  }

  private buildPipelines(): void {
    const d = this.device;

    this.pipes.bg = d.createRenderPipeline({
      label: 'bg',
      layout: 'auto',
      vertex: { module: this.shaderModule(BG_WGSL, 'bg'), entryPoint: 'vs', buffers: [] },
      fragment: { module: this.shaderModule(BG_WGSL, 'bg-fs'), entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
    });

    const staticLayout: GPUVertexBufferLayout = {
      arrayStride: 36,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x3' },
      ],
    };
    this.pipes.static = d.createRenderPipeline({
      label: 'static', layout: 'auto',
      vertex: { module: this.shaderModule(STATIC_WGSL, 'static'), entryPoint: 'vs', buffers: [staticLayout] },
      fragment: { module: this.shaderModule(STATIC_WGSL, 'static-fs'), entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    const uvLayout: GPUVertexBufferLayout = {
      arrayStride: 20,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x2' },
      ],
    };
    this.pipes.lake = d.createRenderPipeline({
      label: 'lake', layout: 'auto',
      vertex: { module: this.shaderModule(LAKE_WGSL, 'lake'), entryPoint: 'vs', buffers: [uvLayout] },
      fragment: { module: this.shaderModule(LAKE_WGSL, 'lake-fs'), entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    const alphaTarget: GPUColorTargetState = {
      format: this.format,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      },
    };
    // 水幕: 投影光在水幕上加色发光(真实水幕投影为光照叠加)
    const curtainAddTarget: GPUColorTargetState = {
      format: this.format,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      },
    };
    this.pipes.curtain = d.createRenderPipeline({
      label: 'curtain', layout: 'auto',
      vertex: { module: this.shaderModule(CURTAIN_WGSL, 'curtain'), entryPoint: 'vs', buffers: [uvLayout] },
      fragment: { module: this.shaderModule(CURTAIN_WGSL, 'curtain-fs'), entryPoint: 'fs', targets: [curtainAddTarget] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });

    const particleBuffers: GPUVertexBufferLayout[] = [
      { arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] },
      { arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x4' }] },
    ];
    // 水滴/雾粒在夜场灯光下为发光体: 加色混合, 密集处呈亮水柱而非不明白墙
    const particleAddTarget: GPUColorTargetState = {
      format: this.format,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      },
    };
    this.pipes.particle = d.createRenderPipeline({
      label: 'particle', layout: 'auto',
      vertex: { module: this.shaderModule(PARTICLE_WGSL, 'particle'), entryPoint: 'vs', buffers: particleBuffers },
      fragment: { module: this.shaderModule(PARTICLE_WGSL, 'particle-fs'), entryPoint: 'fs', targets: [particleAddTarget] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });

    const ribbonLayout: GPUVertexBufferLayout = {
      arrayStride: 36,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x4' },
        { shaderLocation: 2, offset: 28, format: 'float32x2' },
      ],
    };
    const addTarget: GPUColorTargetState = {
      format: this.format,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      },
    };
    this.pipes.ribbon = d.createRenderPipeline({
      label: 'ribbon', layout: 'auto',
      vertex: { module: this.shaderModule(RIBBON_WGSL, 'ribbon'), entryPoint: 'vs', buffers: [ribbonLayout] },
      fragment: { module: this.shaderModule(RIBBON_WGSL, 'ribbon-fs'), entryPoint: 'fs', targets: [addTarget] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
  }

  private buildBindGroups(): void {
    const d = this.device;
    const uboEntry: GPUBindGroupEntry = { binding: 0, resource: { buffer: this.uboBuf, offset: 0, size: 256 } };
    const texEntry: GPUBindGroupEntry = { binding: 2, resource: this.projTex.createView() };
    const sampEntry: GPUBindGroupEntry = { binding: 3, resource: this.sampler };
    const emitEntry: GPUBindGroupEntry = { binding: 1, resource: { buffer: this.emitBuf, offset: 0, size: MAX_EMITTERS * 80 } };

    const mk = (pipe: GPURenderPipeline, entries: GPUBindGroupEntry[]): GPUBindGroup =>
      d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });

    this.binds.bg = mk(this.pipes.bg, [uboEntry]);
    this.binds.static = mk(this.pipes.static, [uboEntry]);
    this.binds.lake = mk(this.pipes.lake, [uboEntry]);
    this.binds.curtain = mk(this.pipes.curtain, [uboEntry, texEntry, sampEntry]);
    this.binds.particle = mk(this.pipes.particle, [uboEntry, emitEntry, texEntry, sampEntry]);
    this.binds.ribbon = mk(this.pipes.ribbon, [uboEntry]);
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const cssW = this.canvas.clientWidth || parent?.clientWidth || 960;
    const cssH = this.canvas.clientHeight || parent?.clientHeight || 540;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5) * (this.show.quality.renderScale || 1);
    const w = Math.max(2, Math.floor(cssW * this.dpr));
    const h = Math.max(2, Math.floor(cssH * this.dpr));
    if (w === this.width && h === this.height && this.depthTex) return;
    this.width = w; this.height = h;
    this.canvas.width = w; this.canvas.height = h;
    if (this.depthTex) this.depthTex.destroy();
    this.depthTex = this.device.createTexture({
      size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthView = this.depthTex.createView();
  }

  // ---------------- 动态丝带构建 ----------------

  private rbCursor = 0;
  private rbPush(x: number, y: number, z: number, r: number, g: number, b: number, a: number, u: number, v: number): void {
    const d = this.ribbonData; const i = this.rbCursor * 9;
    d[i] = x; d[i + 1] = y; d[i + 2] = z;
    d[i + 3] = r; d[i + 4] = g; d[i + 5] = b; d[i + 6] = a;
    d[i + 7] = u; d[i + 8] = v;
    this.rbCursor++;
  }

  private ribbonQuad(a: Vec3, b: Vec3, width: number, col: [number, number, number], alpha: number): void {
    const dir = vec3Normalize(vec3Sub(b, a));
    const toCam = vec3Normalize(vec3Sub(this.camEye, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }));
    let side = vec3Cross(dir, toCam);
    if (Math.hypot(side.x, side.y, side.z) < 1e-4) side = vec3Cross(dir, { x: 0, y: 1, z: 0 });
    side = vec3Normalize(side);
    const hw = width / 2;
    const an = { x: a.x - side.x * hw, y: a.y - side.y * hw, z: a.z - side.z * hw };
    const ap = { x: a.x + side.x * hw, y: a.y + side.y * hw, z: a.z + side.z * hw };
    const bn = { x: b.x - side.x * hw, y: b.y - side.y * hw, z: b.z - side.z * hw };
    const bp = { x: b.x + side.x * hw, y: b.y + side.y * hw, z: b.z + side.z * hw };
    const P = (p: Vec3, u: number, v: number) => this.rbPush(p.x, p.y, p.z, col[0], col[1], col[2], alpha, u, v);
    P(an, 0, 0); P(ap, 1, 0); P(bn, 0, 1);
    P(bn, 0, 1); P(ap, 1, 0); P(bp, 1, 1);
  }

  private cone(apex: Vec3, base: Vec3, radius: number, col: [number, number, number], alpha: number, seg = 12): void {
    const axis = vec3Normalize(vec3Sub(base, apex));
    const up: Vec3 = Math.abs(axis.y) > 0.92 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const u = vec3Normalize(vec3Cross(axis, up));
    const v = vec3Cross(axis, u);
    const ring = (i: number): Vec3 => {
      const ang = (i / seg) * Math.PI * 2;
      return {
        x: base.x + (u.x * Math.cos(ang) + v.x * Math.sin(ang)) * radius,
        y: base.y + (u.y * Math.cos(ang) + v.y * Math.sin(ang)) * radius,
        z: base.z + (u.z * Math.cos(ang) + v.z * Math.sin(ang)) * radius,
      };
    };
    for (let i = 0; i < seg; i++) {
      const r0 = ring(i), r1 = ring(i + 1);
      this.rbPush(apex.x, apex.y, apex.z, col[0], col[1], col[2], alpha, 0.5, 0);
      this.rbPush(r0.x, r0.y, r0.z, col[0], col[1], col[2], alpha * 0.6, 0.5, 1);
      this.rbPush(r1.x, r1.y, r1.z, col[0], col[1], col[2], alpha * 0.6, 0.5, 1);
    }
  }

  private buildRibbons(state: RuntimeState): void {
    this.rbCursor = 0;
    for (const l of state.lights) {
      if (l.intensity <= 0.02 || l.active < 0.5) continue;
      const col = l.color;
      if (l.kind === 'laser') {
        const a: Vec3 = { x: l.x, y: l.y + 0.2, z: l.z };
        const b: Vec3 = { x: l.endX, y: l.endY, z: l.endZ };
        this.ribbonQuad(a, b, 1.1, col, 0.16 * l.intensity);   // 光晕
        this.ribbonQuad(a, b, 0.16, [1, 1, 1], 0.85 * l.intensity); // 亮芯
        this.ribbonQuad(a, b, 0.34, col, 0.7 * l.intensity);  // 彩色体
      } else {
        const a: Vec3 = { x: l.x, y: l.y + 0.2, z: l.z };
        const b: Vec3 = { x: l.tx, y: l.ty, z: l.tz };
        const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        const rad = clamp(Math.tan((l.beamAngle * Math.PI) / 360) * len, 1.5, 16);
        this.cone(a, b, rad, col, (l.kind === 'beam' ? 0.16 : 0.10) * l.intensity, l.kind === 'beam' ? 14 : 10);
      }
    }
    this.ribbonVerts = this.rbCursor;
    if (this.ribbonVerts > 0) {
      this.writeData(this.ribbonVB, this.ribbonData.subarray(0, this.ribbonVerts * 9));
    }
  }

  // ---------------- 每帧 ----------------

  render(state: RuntimeState, pose: CameraPose, dt: number): void {
    if (this.disposed) return;
    this.resize();
    this.camEye = pose.eye;

    // FPS
    if (this.lastFrameT > 0) {
      const inst = 1 / Math.max(0.001, dt);
      this.fpsEma = this.fpsEma * 0.94 + inst * 0.06;
      this.fps = Math.round(this.fpsEma);
    }
    this.lastFrameT = performance.now();

    // 相机矩阵
    const aspect = this.width / this.height;
    const camView = mat4LookAt(pose.eye, pose.target, { x: 0, y: 1, z: 0 });
    const proj = mat4Perspective((pose.fovDeg * Math.PI) / 180, aspect, 0.1, 400);
    const viewProj = mat4Multiply(proj, camView);
    // 相机 right/up(供广告牌)
    const fwd = vec3Normalize(vec3Sub(pose.target, pose.eye));
    const right = vec3Normalize(vec3Cross(fwd, { x: 0, y: 1, z: 0 }));
    const up = vec3Cross(right, fwd);
    // 投影机映射矩阵
    const pr = state.projection;
    const pView = mat4LookAt({ x: pr.px, y: pr.py, z: pr.pz }, { x: pr.tx, y: pr.ty, z: pr.tz }, { x: 0, y: 1, z: 0 });
    const pProj = mat4Perspective((pr.fovDeg * Math.PI) / 180, this.painter.canvas.width / this.painter.canvas.height, 0.1, 200);
    const projVP = mat4Multiply(pProj, pView);

    const u = this.ubo;
    u.set(viewProj, 0);
    u.set(projVP, 16);
    u[32] = pose.eye.x; u[33] = pose.eye.y; u[34] = pose.eye.z; u[35] = state.time;
    u[36] = right.x; u[37] = right.y; u[38] = right.z; u[39] = 0;
    u[40] = up.x; u[41] = up.y; u[42] = up.z; u[43] = 0;
    u[44] = state.wind.speed; u[45] = state.wind.dirX; u[46] = state.wind.dirZ; u[47] = state.wind.breakup;
    const ca = this.show.venue.curtainA, cb = this.show.venue.curtainB;
    const cw = Math.hypot(cb.x - ca.x, cb.z - ca.z) || 1;
    u[48] = (ca.x + cb.x) / 2; u[49] = (ca.z + cb.z) / 2;
    u[50] = (cb.x - ca.x) / cw; u[51] = (cb.z - ca.z) / cw;
    u[52] = cw; u[53] = this.show.venue.curtainTopY; u[54] = 1; u[55] = state.beatPulse;
    u[56] = clamp(pr.brightness, 0.2, 1.6); u[57] = (pr.hue * Math.PI) / 180; u[58] = pr.intensity; u[59] = pr.zoom;
    u[60] = this.width; u[61] = this.height; u[62] = this.dpr; u[63] = this.activeCount;
    this.writeData(this.uboBuf, u);

    // 发射器参数(未使用槽位保持零 -> active=0 不产生粒子)
    const n = Math.min(state.fountains.length, MAX_EMITTERS);
    const typeCode = { direct: 0, swing: 1, mist: 2, curtain: 3 } as const;
    for (let i = 0; i < n; i++) {
      const f = state.fountains[i];
      const o = i * 20;
      this.emitData[o] = f.x; this.emitData[o + 1] = f.y; this.emitData[o + 2] = f.z; this.emitData[o + 3] = typeCode[f.type];
      this.emitData[o + 4] = f.yaw; this.emitData[o + 5] = f.maxHeight; this.emitData[o + 6] = f.reach; this.emitData[o + 7] = f.flow;
      this.emitData[o + 8] = f.swingAmp; this.emitData[o + 9] = f.swingFreq; this.emitData[o + 10] = f.phase; this.emitData[o + 11] = f.active;
      this.emitData[o + 12] = f.color[0]; this.emitData[o + 13] = f.color[1]; this.emitData[o + 14] = f.color[2]; this.emitData[o + 15] = f.heightScale;
      this.emitData[o + 16] = f.windFactor; this.emitData[o + 17] = 1; this.emitData[o + 18] = 0; this.emitData[o + 19] = 0;
    }
    this.writeData(this.emitBuf, this.emitData);

    // 投影画面 -> GPU 纹理
    this.painter.paint(pr, state.time, state.beatPulse, state.beatIndex, state.sectionIndex);
    this.device.queue.copyExternalImageToTexture(
      { source: this.painter.canvas },
      { texture: this.projTex },
      [this.painter.canvas.width, this.painter.canvas.height],
    );

    this.buildRibbons(state);

    // ---- 渲染通道(命令编码器) ----
    const canvasView = this.context.getCurrentTexture().createView();
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: canvasView,
        clearValue: { r: 0.015, g: 0.022, b: 0.05, a: 1 },
        loadOp: 'clear', storeOp: 'store',
      }],
      depthStencilAttachment: this.depthView ? {
        view: this.depthView, depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store',
      } : undefined,
    });

    // 背景
    pass.setPipeline(this.pipes.bg);
    pass.setBindGroup(0, this.binds.bg);
    pass.draw(3);

    // 静态场景
    pass.setPipeline(this.pipes.static);
    pass.setBindGroup(0, this.binds.static);
    pass.setVertexBuffer(0, this.staticVB);
    pass.setIndexBuffer(this.staticIB, 'uint32');
    pass.drawIndexed(this.staticIndexCount);

    // 湖面
    pass.setPipeline(this.pipes.lake);
    pass.setBindGroup(0, this.binds.lake);
    pass.setVertexBuffer(0, this.lakeVB);
    pass.setIndexBuffer(this.lakeIB, 'uint32');
    pass.drawIndexed(this.lakeIndexCount);

    // 水幕
    pass.setPipeline(this.pipes.curtain);
    pass.setBindGroup(0, this.binds.curtain);
    pass.setVertexBuffer(0, this.curtainVB);
    pass.setIndexBuffer(this.curtainIB, 'uint32');
    pass.drawIndexed(this.curtainIndexCount);

    // 粒子
    pass.setPipeline(this.pipes.particle);
    pass.setBindGroup(0, this.binds.particle);
    pass.setVertexBuffer(0, this.cornerVB);
    pass.setVertexBuffer(1, this.instVB);
    pass.draw(6, this.activeCount);

    // 光束丝带
    if (this.ribbonVerts > 0) {
      pass.setPipeline(this.pipes.ribbon);
      pass.setBindGroup(0, this.binds.ribbon);
      pass.setVertexBuffer(0, this.ribbonVB);
      pass.draw(this.ribbonVerts);
    }

    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose(): void {
    this.disposed = true;
    this.resizeObs?.disconnect();
    try { this.depthTex?.destroy(); } catch { /* noop */ }
    try { this.device.destroy(); } catch { /* noop */ }
  }
}
