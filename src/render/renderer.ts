// WebGPU 主渲染器：20 万水滴粒子全 GPU 模拟与渲染，CPU 每帧只写 uniform
import type {
  FountainDevice,
  ImageAsset,
  LightDevice,
  Projector,
  Show,
  Venue,
  WindState,
} from '../types';
import { hexToRgbLinear } from '../core/math';
import { numParam, type SampleState } from '../core/timeline';
import { OrbitCamera } from './camera';
import { collectMarkers, lakeGeometry, markerGeometry, shoreGeometry } from './scene';
import {
  BEAM_FRAG,
  BEAM_VERT,
  GROUND_FRAG,
  LAKE_FRAG,
  MAX_FOUNTAINS,
  MAX_LIGHTS,
  MAX_PROJECTORS,
  PARTICLE_FLOATS,
  PARTICLE_VIEW_WGSL,
  SCENE_HEAD,
  SIM_WGSL,
} from './shaders';

const TEX_SIZE = 512;
const MAX_MARKERS = 256;

export interface RenderFrameInput {
  show: Show;
  venue: Venue;
  state: SampleState;
  time: number;
  dt: number;
  wind: WindState;
  beatPulse: number;
  fountains: FountainDevice[];
  projectors: Projector[];
  lights: LightDevice[];
  images: ImageAsset[];
  particleCount: number;
}

export class ShowRenderer {
  readonly supported: boolean;
  canvas: HTMLCanvasElement;
  camera = new OrbitCamera();

  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private simPipeline!: GPUComputePipeline;
  private particlePipeline!: GPURenderPipeline;
  private lakePipeline!: GPURenderPipeline;
  private groundPipeline!: GPURenderPipeline;
  private beamPipeline!: GPURenderPipeline;
  private markerPipeline!: GPURenderPipeline;

  private frameBuf!: GPUBuffer;
  private cameraBuf!: GPUBuffer;
  private sceneBuf!: GPUBuffer;
  private deviceBuf!: GPUBuffer;
  private projectorBuf!: GPUBuffer;
  private lightBuf!: GPUBuffer;
  private particleBuf!: GPUBuffer;
  private cornerBuf!: GPUBuffer;
  private markerInstanceBuf!: GPUBuffer;
  private projectionTex!: GPUTexture;
  private projectionSampler!: GPUSampler;

  private simBind!: GPUBindGroup;
  private particleBind!: GPUBindGroup;
  private lakeBind!: GPUBindGroup;
  private beamBind!: GPUBindGroup;
  private markerBind!: GPUBindGroup;

  private markerCount = 0;
  private particleCount = 0;
  private imageIndex = new Map<string, number>();
  private fps = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private lastImageSig = '';

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.supported = typeof navigator !== 'undefined' && 'gpu' in navigator;
  }

  async init(): Promise<void> {
    if (!this.supported) throw new Error('当前浏览器不支持 WebGPU');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未找到可用 GPU 适配器');
    this.device = await adapter.requestDevice();
    this.context = this.canvas.getContext('webgpu')!;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });

    this.createPipelines();
    this.createSampler();
    this.createBuffers();
    this.attachControls();
  }

  // ---------------- 初始化 ----------------

  private createPipelines(): void {
    const d = this.device;
    const sceneBindLayout = d.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }],
    });
    const sceneModule = d.createShaderModule({ code: SCENE_HEAD + LAKE_FRAG });
    const groundModule = d.createShaderModule({ code: SCENE_HEAD + GROUND_FRAG });
    const sceneLayout = d.createPipelineLayout({ bindGroupLayouts: [sceneBindLayout] });
    const vbuf: GPUVertexBufferLayout = {
      arrayStride: 12,
      attributes: [{ shaderLocation: 0, format: 'float32x3', offset: 0 }],
    };
    this.lakePipeline = d.createRenderPipeline({
      layout: sceneLayout,
      vertex: { module: sceneModule, buffers: [vbuf] },
      fragment: {
        module: sceneModule,
        targets: [{ format: this.format, blend: undefined }],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: depthState(),
    });
    this.groundPipeline = d.createRenderPipeline({
      layout: sceneLayout,
      vertex: { module: groundModule, buffers: [vbuf] },
      fragment: { module: groundModule, targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: depthState(),
    });

    // 计算管线
    const simLayout = d.createPipelineLayout({
      bindGroupLayouts: [
        d.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: {} },
            { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
            { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
          ],
        }),
      ],
    });
    this.simPipeline = d.createComputePipeline({
      layout: simLayout,
      compute: { module: d.createShaderModule({ code: SIM_WGSL }) },
    });

    // 粒子渲染管线
    const particleLayout = d.createPipelineLayout({
      bindGroupLayouts: [
        d.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
            { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
            { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
            { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: {} },
            { binding: 4, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },
            { binding: 5, visibility: GPUShaderStage.VERTEX, sampler: {} },
            { binding: 6, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
            { binding: 7, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
          ],
        }),
      ],
    });
    this.particlePipeline = d.createRenderPipeline({
      layout: particleLayout,
      vertex: {
        module: d.createShaderModule({ code: PARTICLE_VIEW_WGSL }),
        buffers: [
          {
            arrayStride: 16,
            attributes: [{ shaderLocation: 0, format: 'float32x4', offset: 0 }],
          },
        ],
      },
      fragment: {
        module: d.createShaderModule({ code: PARTICLE_VIEW_WGSL }),
        targets: [
          {
            format: this.format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: depthState(false),
    });

    // 光束
    const beamLayout = d.createPipelineLayout({
      bindGroupLayouts: [
        d.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
            { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
          ],
        }),
      ],
    });
    this.beamPipeline = d.createRenderPipeline({
      layout: beamLayout,
      vertex: {
        module: d.createShaderModule({ code: BEAM_VERT }),
        buffers: [
          {
            arrayStride: 8,
            attributes: [{ shaderLocation: 0, format: 'float32x2', offset: 0 }],
          },
        ],
      },
      fragment: {
        module: d.createShaderModule({ code: BEAM_FRAG }),
        targets: [
          {
            format: this.format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one' },
              alpha: { srcFactor: 'one', dstFactor: 'one' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-strip' },
      depthStencil: depthState(false),
    });

    // 设备底座
    const markerModule = d.createShaderModule({
      code: `
        struct SceneUniforms { viewProj : mat4x4<f32>, time : f32, _pad : vec2<f32> };
        @group(0) @binding(0) var<uniform> u : SceneUniforms;
        struct MIn { @location(0) p : vec3<f32>, @location(1) pos : vec3<f32>, @location(2) color : vec3<f32>, @location(3) scale : f32 };
        struct MOut { @builtin(position) clip : vec4<f32>, @location(0) color : vec3<f32> };
        @vertex fn vs(in : MIn) -> MOut {
          var out : MOut;
          let p = in.pos + vec3<f32>(in.p.x * in.scale, in.p.y * 0.6, in.p.z * in.scale);
          out.clip = u.viewProj * vec4<f32>(p, 1.0);
          out.color = in.color;
          return out;
        }
        @fragment fn fs(in : MOut) -> @location(0) vec4<f32> { return vec4<f32>(in.color, 1.0); }
      `,
    });
    this.markerPipeline = d.createRenderPipeline({
      layout: sceneLayout,
      vertex: {
        module: markerModule,
        buffers: [
          { arrayStride: 12, attributes: [{ shaderLocation: 0, format: 'float32x3', offset: 0 }] },
          {
            arrayStride: 28,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 1, format: 'float32x3', offset: 0 },
              { shaderLocation: 2, format: 'float32x3', offset: 12 },
              { shaderLocation: 3, format: 'float32', offset: 24 },
            ],
          },
        ],
      },
      fragment: {
        module: markerModule,
        targets: [{ format: this.format }],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: depthState(),
    });
  }

  private createBuffers(): void {
    const d = this.device;
    this.frameBuf = d.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.cameraBuf = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sceneBuf = d.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.deviceBuf = d.createBuffer({
      size: MAX_FOUNTAINS * 48,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.projectorBuf = d.createBuffer({
      size: MAX_PROJECTORS * 96,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.lightBuf = d.createBuffer({
      size: MAX_LIGHTS * 48,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    // 粒子四边形角点（2 三角形 6 顶点）
    const corners = new Float32Array([
      0, 0, 0, 0,
      1, 0, 1, 0,
      0, 1, 0, 1,
      1, 0, 1, 0,
      1, 1, 1, 1,
      0, 1, 0, 1,
    ]);
    this.cornerBuf = d.createBuffer({ size: corners.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    writeBuf(d, this.cornerBuf, 0, corners);

    this.markerInstanceBuf = d.createBuffer({
      size: 256 * 28,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });

    this.allocateParticles(200_000);
  }

  private allocateParticles(count: number): void {
    if (count === this.particleCount) return;
    this.particleCount = count;
    this.particleBuf?.destroy();
    this.particleBuf = this.device.createBuffer({
      size: count * PARTICLE_FLOATS * 4 * 4, // 4 个 vec4
      usage: GPUBufferUsage.STORAGE,
    });
    // 初始 age = -1 触发首帧 spawn
    const init = new Float32Array(count * PARTICLE_FLOATS * 4);
    for (let i = 0; i < count; i++) init[i * PARTICLE_FLOATS * 4 + 4] = -1;
    writeBuf(this.device, this.particleBuf, 0, init);

    this.simBind = this.device.createBindGroup({
      layout: this.simPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: { buffer: this.deviceBuf } },
        { binding: 2, resource: { buffer: this.particleBuf } },
      ],
    });
    this.particleBind = this.device.createBindGroup({
      layout: this.particlePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: { buffer: this.deviceBuf } },
        { binding: 2, resource: { buffer: this.particleBuf } },
        { binding: 3, resource: { buffer: this.cameraBuf } },
        { binding: 4, resource: this.projectionTex.createView() },
        { binding: 5, resource: this.projectionSampler },
        { binding: 6, resource: { buffer: this.projectorBuf } },
        { binding: 7, resource: { buffer: this.lightBuf } },
      ],
    });
  }

  private createSampler(): void {
    const d = this.device;
    this.projectionSampler = d.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.projectionTex = d.createTexture({
      size: { width: TEX_SIZE, height: TEX_SIZE, depthOrArrayLayers: MAX_PROJECTORS },
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  /** 上传投影贴图到纹理数组层 */
  async uploadImages(images: ImageAsset[]): Promise<void> {
    const sig = images.slice(0, MAX_PROJECTORS).map((i) => i.id).join('|');
    if (sig === this.lastImageSig) return;
    this.lastImageSig = sig;
    this.imageIndex.clear();
    for (let layer = 0; layer < Math.min(images.length, MAX_PROJECTORS); layer++) {
      const img = images[layer];
      this.imageIndex.set(img.id, layer);
      const bmp = await createImageBitmap(await (await fetch(img.dataUrl)).blob());
      try {
        this.device.queue.copyExternalImageToTexture(
          { source: bmp },
          { texture: this.projectionTex, origin: [0, 0, layer] },
          [TEX_SIZE, TEX_SIZE],
        );
      } finally {
        bmp.close();
      }
    }
  }

  // ---------------- 交互 ----------------

  private attachControls(): void {
    const c = this.canvas;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    c.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (e.shiftKey) this.camera.pan(dx, dy);
      else this.camera.rotate(dx, dy);
    });
    c.addEventListener('pointerup', () => (dragging = false));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camera.zoom(e.deltaY);
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.camera.setAspect(w / h);
    }
  }

  get currentFps(): number {
    return this.fps;
  }

  // ---------------- 每帧渲染 ----------------

  async frame(input: RenderFrameInput): Promise<void> {
    this.resize();
    this.ensureStaticGeometry(input.venue);
    if (input.particleCount !== this.particleCount) this.allocateParticles(input.particleCount);
    await this.uploadImages(input.images);
    this.updateMarkers(input);

    const { viewProj, eye, right, up } = this.camera.matrices();
    const d = this.device;

    // Frame uniforms（16 字节对齐）
    const frame = new Float32Array(64);
    frame.set(viewProj, 0);
    frame.set(eye, 16);
    frame[19] = input.time;
    frame[20] = Math.min(0.05, input.dt);
    frame[21] = input.wind.speed;
    frame[22] = input.wind.direction;
    frame[23] = input.beatPulse;
    frame[24] = Math.min(MAX_FOUNTAINS, input.fountains.length);
    writeBuf(d, this.frameBuf, 0, frame);

    const cam = new Float32Array(16);
    cam.set(right, 0);
    cam.set(up, 8);
    writeBuf(d, this.cameraBuf, 0, cam);

    const scene = new Float32Array(20);
    scene.set(viewProj, 0);
    scene[16] = input.time;
    writeBuf(d, this.sceneBuf, 0, scene);

    this.writeDeviceUniforms(input);
    this.writeProjectorUniforms(input);
    this.writeLightUniforms(input);

    const encoder = d.createCommandEncoder();

    // 1) 计算：粒子物理
    const cp = encoder.beginComputePass();
    cp.setPipeline(this.simPipeline);
    cp.setBindGroup(0, this.simBind);
    cp.dispatchWorkgroups(Math.ceil(this.particleCount / 256));
    cp.end();

    // 2) 渲染
    const view = this.context.getCurrentTexture().createView();
    const rp = encoder.beginRenderPass({
      colorAttachments: [
        {
          view,
          clearValue: { r: 0.02, g: 0.03, b: 0.06, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: this.ensureDepth().createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    // 湖面 + 岸线
    rp.setBindGroup(0, this.lakeBind);
    rp.setPipeline(this.lakePipeline);
    rp.setVertexBuffer(0, this.lakeVbuf);
    rp.setIndexBuffer(this.lakeIbuf, 'uint32');
    rp.drawIndexed(this.lakeIndexCount);
    rp.setPipeline(this.groundPipeline);
    rp.setVertexBuffer(0, this.groundVbuf);
    rp.setIndexBuffer(this.groundIbuf, 'uint32');
    rp.drawIndexed(this.groundIndexCount);

    // 设备底座
    rp.setPipeline(this.markerPipeline);
    rp.setBindGroup(0, this.markerBind);
    rp.setVertexBuffer(0, this.markerCubeVbuf);
    rp.setVertexBuffer(1, this.markerInstanceBuf);
    rp.setIndexBuffer(this.markerCubeIbuf, 'uint32');
    rp.drawIndexed(36, this.markerCount);

    // 光束（加色混合，不写深度）
    rp.setPipeline(this.beamPipeline);
    rp.setBindGroup(0, this.beamBind);
    rp.setVertexBuffer(0, this.beamCornerBuf);
    rp.draw(4, Math.min(input.lights.length, MAX_LIGHTS));

    // 粒子（加色混合）
    rp.setPipeline(this.particlePipeline);
    rp.setBindGroup(0, this.particleBind);
    rp.setVertexBuffer(0, this.cornerBuf);
    rp.draw(6, this.particleCount);

    rp.end();
    d.queue.submit([encoder.finish()]);

    // FPS 统计
    this.fpsAccum += input.dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }

  private depthTex!: GPUTexture;
  private ensureDepth(): GPUTexture {
    if (this.depthTex && this.depthTex.width === this.canvas.width && this.depthTex.height === this.canvas.height) {
      return this.depthTex;
    }
    this.depthTex?.destroy();
    this.depthTex = this.device.createTexture({
      size: [this.canvas.width, this.canvas.height],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    return this.depthTex;
  }

  private writeDeviceUniforms(input: RenderFrameInput): void {
    const data = new Float32Array(MAX_FOUNTAINS * 12);
    input.fountains.forEach((f, i) => {
      if (i >= MAX_FOUNTAINS) return;
      const o = i * 12;
      data[o] = f.pos.x;
      data[o + 1] = 0;
      data[o + 2] = f.pos.y;
      data[o + 3] = f.heading;
      data[o + 4] = f.maxHeight;
      data[o + 5] = f.swayAmplitude;
      data[o + 6] = f.swayRate;
      data[o + 7] = f.width;
      data[o + 8] = { straight: 0, sway: 1, mist: 2, screen: 3 }[f.type];
      data[o + 9] = numParam(input.state, f.id, 'flow', f.type === 'screen' ? 0.9 : 0.7);
      data[o + 10] = numParam(input.state, f.id, 'height', f.maxHeight);
      data[o + 11] = numParam(input.state, f.id, 'swayAngle', 0);
    });
    writeBuf(this.device, this.deviceBuf, 0, data);
  }

  private writeProjectorUniforms(input: RenderFrameInput): void {
    // WGSL 结构 96 字节：4 个 vec3（各占 16 字节）+ 尾部 4 个 f32
    const data = new Float32Array(MAX_PROJECTORS * 24);
    input.projectors.forEach((p, i) => {
      if (i >= MAX_PROJECTORS) return;
      const target = input.fountains.find((f) => f.id === p.targetScreenId);
      if (!target) return;
      const eye: [number, number, number] = [p.pos.x, 2.5, p.pos.y];
      const aim: [number, number, number] = [target.pos.x, target.maxHeight * 0.55, target.pos.y];
      const fwd = norm3(sub3(aim, eye));
      const right = norm3(cross3([0, 1, 0], fwd));
      const up = norm3(cross3(right, fwd));
      const dist = len3(sub3(aim, eye));
      const halfW = ((36 * dist) / p.lensMm) / 2;
      const halfH = ((20.25 * dist) / p.lensMm) / 2;
      const o = i * 24;
      data.set(eye, o);          // eye + pad
      data.set(right, o + 4);    // basisRight + pad
      data.set(up, o + 8);       // basisUp + pad
      data.set(fwd, o + 12);     // forward
      data[o + 15] = halfW;
      data[o + 16] = halfH;
      data[o + 17] = numParam(input.state, p.id, 'projectorBrightness', p.brightness);
      data[o + 18] = this.imageIndex.get(p.imageId) ?? i;
      data[o + 19] = 1;
    });
    writeBuf(this.device, this.projectorBuf, 0, data);
  }

  private writeLightUniforms(input: RenderFrameInput): void {
    const data = new Float32Array(MAX_LIGHTS * 12);
    input.lights.forEach((l, i) => {
      if (i >= MAX_LIGHTS) return;
      const o = i * 12;
      data[o] = l.pos.x;
      data[o + 1] = l.height;
      data[o + 2] = l.pos.y;
      data[o + 3] = numParam(input.state, l.id, 'pan', l.panDeg);
      data[o + 4] = numParam(input.state, l.id, 'tilt', l.tiltDeg);
      const col = hexToRgbLinear(strColor(input.state, l.id, l.color));
      data[o + 5] = col[0];
      data[o + 6] = col[1];
      data[o + 7] = col[2];
      data[o + 8] = numParam(input.state, l.id, 'intensity', l.power > 1 ? 0.8 : l.power);
      data[o + 9] = l.type === 'laser' ? 1 : 0;
      data[o + 10] = l.power;
    });
    writeBuf(this.device, this.lightBuf, 0, data);
  }

  private updateMarkers(input: RenderFrameInput): void {
    const markers = collectMarkers(input.fountains, input.projectors, input.lights).slice(0, MAX_MARKERS);
    this.markerCount = markers.length;
    const data = new Float32Array(MAX_MARKERS * 7);
    markers.forEach((m, i) => {
      data.set([...m.pos, ...m.color, m.scale], i * 7);
    });
    writeBuf(this.device, this.markerInstanceBuf, 0, data);
  }

  // 静态几何延迟创建（init 后首次 frame）
  private lakeVbuf!: GPUBuffer;
  private lakeIbuf!: GPUBuffer;
  private lakeIndexCount = 0;
  private groundVbuf!: GPUBuffer;
  private groundIbuf!: GPUBuffer;
  private groundIndexCount = 0;
  private markerCubeVbuf!: GPUBuffer;
  private markerCubeIbuf!: GPUBuffer;
  private beamCornerBuf!: GPUBuffer;

  ensureStaticGeometry(shoreline: Parameters<typeof shoreGeometry>[0]): void {
    if (this.lakeVbuf) return;
    const d = this.device;
    const mkGeo = (g: { vertices: Float32Array; indices: Uint32Array }) => {
      const vb = d.createBuffer({ size: g.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      const ib = d.createBuffer({ size: g.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      writeBuf(d, vb, 0, g.vertices);
      writeBuf(d, ib, 0, g.indices);
      return { vb, ib, count: g.indices.length };
    };
    const lake = mkGeo(lakeGeometry());
    this.lakeVbuf = lake.vb;
    this.lakeIbuf = lake.ib;
    this.lakeIndexCount = lake.count;
    const ground = mkGeo(shoreGeometry(shoreline));
    this.groundVbuf = ground.vb;
    this.groundIbuf = ground.ib;
    this.groundIndexCount = ground.count;
    const cube = mkGeo(markerGeometry());
    this.markerCubeVbuf = cube.vb;
    this.markerCubeIbuf = cube.ib;

    // beam ribbon 4 顶点（x: 沿光束 0..1，y: 侧向 -1..1）
    const bc = new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]);
    this.beamCornerBuf = d.createBuffer({ size: bc.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    writeBuf(d, this.beamCornerBuf, 0, bc);

    this.lakeBind = d.createBindGroup({
      layout: this.lakePipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.sceneBuf } }],
    });
    this.markerBind = this.lakeBind;
    this.beamBind = d.createBindGroup({
      layout: this.beamPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.frameBuf } },
        { binding: 1, resource: { buffer: this.lightBuf } },
      ],
    });
  }
}

// ---------------- 小型向量工具（渲染器内部，避免与 math 的元组类型纠缠） ----------------
function sub3(a: number[], b: number[]): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross3(a: number[], b: number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm3(a: number[]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
function len3(a: number[]): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function strColor(state: SampleState, deviceId: string, fallback: string): string {
  const v = state.get(`${deviceId}:color`);
  return typeof v === 'string' ? v : fallback;
}
function depthState(write = true): GPUDepthStencilState {
  return {
    format: 'depth24plus',
    depthWriteEnabled: write,
    depthCompare: 'less',
  };
}

/** TS 5.9 的 TypedArray 泛型与 WebGPU 类型定义之间的兼容垫片（参数顺序同 queue.writeBuffer） */
function writeBuf(device: GPUDevice, buffer: GPUBuffer, offset: number, data: Float32Array | Uint32Array): void {
  device.queue.writeBuffer(buffer, offset, data as BufferSource);
}
