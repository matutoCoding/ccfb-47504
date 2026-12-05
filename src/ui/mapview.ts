// ============================================================
// SiteMap: 二维俯视场地地图(场地/喷泉/投影机三页共用)
// 世界坐标(米, X 东 / Z 南) <-> 画布像素, 支持点选/拖拽/添加
// ============================================================
import type { Show, Vec2 } from '../core/types';
import { FOUNTAIN_TYPE_LABEL } from '../core/types';

export type MapTool =
  | 'select'
  | 'shore-add'
  | 'audience-rect'
  | 'viewpoint-add'
  | 'add-direct'
  | 'add-swing'
  | 'add-mist'
  | 'add-curtain';

export interface MapSelection { kind: 'fountain' | 'projector' | 'light' | 'viewpoint' | 'curtain' | 'shore' | 'audience'; id: string }

interface Transform { scale: number; ox: number; oz: number; minX: number; maxX: number; minZ: number; maxZ: number }

export class SiteMap {
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private show: Show;
  tool: MapTool = 'select';
  selected: MapSelection | null = null;
  onSelect: (s: MapSelection | null) => void = () => undefined;
  onChange: () => void = () => undefined;
  private t: Transform = { scale: 10, ox: 0, oz: 0, minX: -50, maxX: 50, minZ: -35, maxZ: 50 };
  private drag: {
    kind: string; id: string; handle?: string;
    startX: number; startY: number; moved: boolean;
    rect?: { x0: number; z0: number };
  } | null = null;
  private hover: MapSelection | null = null;
  private dpr = 1;
  private raf = 0;
  private running = false;
  private ro: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, show: Show) {
    this.canvas = canvas;
    this.show = show;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas2D 不可用');
    this.ctx = ctx;
    this.bind();
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement ?? canvas);
  }

  setShow(show: Show): void { this.show = show; this.redraw(); }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = () => { if (!this.running) return; this.redraw(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  stop(): void { this.running = false; cancelAnimationFrame(this.raf); }
  destroy(): void { this.stop(); this.ro?.disconnect(); }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = this.canvas.clientWidth || parent?.clientWidth || 800;
    const h = this.canvas.clientHeight || parent?.clientHeight || 560;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.computeTransform(w, h);
    this.redraw();
  }

  private computeTransform(w: number, h: number): void {
    const v = this.show.venue;
    const xs = [...v.shore.map((p) => p.x), v.curtainA.x, v.curtainB.x,
      ...v.viewpoints.map((p) => p.x), ...v.audienceZones.flatMap((z) => z.polygon.map((p) => p.x)),
      ...this.show.fountains.map((f) => f.x), ...this.show.projectors.map((p) => p.x),
      ...this.show.lights.map((l) => l.x)];
    const zs = [...v.shore.map((p) => p.z), v.curtainA.z, v.curtainB.z,
      ...v.viewpoints.map((p) => p.z), ...v.audienceZones.flatMap((z) => z.polygon.map((p) => p.z)),
      ...this.show.fountains.map((f) => f.z), ...this.show.projectors.map((p) => p.z),
      ...this.show.lights.map((l) => l.z)];
    const minX = Math.min(...xs, -40) - 6;
    const maxX = Math.max(...xs, 40) + 6;
    const minZ = Math.min(...zs, -28) - 6;
    const maxZ = Math.max(...zs, 42) + 6;
    const pad = 34;
    const scale = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxZ - minZ));
    this.t = { scale, ox: pad + (w - pad * 2 - (maxX - minX) * scale) / 2, oz: pad + (h - pad * 2 - (maxZ - minZ) * scale) / 2, minX, maxX, minZ, maxZ };
  }

  sx(x: number): number { return this.t.ox + (x - this.t.minX) * this.t.scale; }
  sy(z: number): number { return this.t.oz + (z - this.t.minZ) * this.t.scale; }
  toWorld(px: number, py: number): Vec2 {
    return { x: this.t.minX + (px - this.t.ox) / this.t.scale, z: this.t.minZ + (py - this.t.oz) / this.t.scale };
  }

  private eventPos(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // ---------------- 命中测试 ----------------

  private hitTest(px: number, py: number): { sel: MapSelection; handle?: string } | null {
    const v = this.show.venue;
    const hitR = 12;
    const near = (wx: number, wz: number) => Math.hypot(this.sx(wx) - px, this.sy(wz) - py) < hitR;
    // 投影目标点
    for (const p of this.show.projectors) if (near(p.tx, p.tz)) return { sel: { kind: 'projector', id: p.id }, handle: 'target' };
    // 水幕端点
    if (near(v.curtainA.x, v.curtainA.z)) return { sel: { kind: 'curtain', id: 'A' }, handle: 'A' };
    if (near(v.curtainB.x, v.curtainB.z)) return { sel: { kind: 'curtain', id: 'B' }, handle: 'B' };
    // 机位
    for (const vp of v.viewpoints) if (near(vp.x, vp.z)) return { sel: { kind: 'viewpoint', id: vp.id } };
    // 设备
    for (const f of this.show.fountains) if (near(f.x, f.z)) return { sel: { kind: 'fountain', id: f.id } };
    for (const l of this.show.lights) if (near(l.x, l.z)) return { sel: { kind: 'light', id: l.id } };
    for (const p of this.show.projectors) if (near(p.x, p.z)) return { sel: { kind: 'projector', id: p.id }, handle: 'body' };
    // 岸线顶点
    for (let i = 0; i < v.shore.length; i++) if (near(v.shore[i].x, v.shore[i].z)) return { sel: { kind: 'shore', id: String(i) }, handle: 'vertex' };
    // 观众区顶点
    for (const az of v.audienceZones) for (let i = 0; i < az.polygon.length; i++) {
      const p = az.polygon[i];
      if (near(p.x, p.z)) return { sel: { kind: 'audience', id: az.id }, handle: String(i) };
    }
    return null;
  }

  private bind(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const { x, y } = this.eventPos(e);
      const hit = this.hitTest(x, y);
      if (this.tool === 'select') {
        if (hit) {
          this.selected = hit.sel;
          this.onSelect(hit.sel);
          this.drag = { kind: hit.sel.kind, id: hit.sel.id, handle: hit.handle, startX: x, startY: y, moved: false };
        } else {
          this.selected = null;
          this.onSelect(null);
        }
        return;
      }
      // 添加类工具
      const w = this.toWorld(x, y);
      this.handleAddTool(w, x, y);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const { x, y } = this.eventPos(e);
      if (this.drag) {
        const w = this.toWorld(x, y);
        if (Math.hypot(x - this.drag.startX, y - this.drag.startY) > 3) this.drag.moved = true;
        this.applyDrag(w);
        this.onChange();
        return;
      }
      const hit = this.hitTest(x, y);
      this.hover = hit?.sel ?? null;
      this.canvas.style.cursor = hit ? 'pointer' : this.tool === 'select' ? 'default' : 'crosshair';
    });
    const up = (e: PointerEvent) => {
      const wasNewZone = this.drag?.kind === 'audience-new';
      if (this.drag) {
        this.drag = null;
        this.onChange();
      }
      if (wasNewZone) this.finishAudienceRect();
      try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
    this.canvas.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  }

  private handleAddTool(w: Vec2, px: number, py: number): void {
    const v = this.show.venue;
    switch (this.tool) {
      case 'shore-add':
        v.shore.push({ x: Math.round(w.x * 10) / 10, z: Math.round(w.z * 10) / 10 });
        this.onChange();
        break;
      case 'viewpoint-add': {
        const id = `vp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        v.viewpoints.push({
          id, name: `自定义机位 ${v.viewpoints.length + 1}`,
          x: w.x, y: 1.7, z: w.z, tx: 0, ty: 7, tz: -6,
        });
        this.selected = { kind: 'viewpoint', id };
        this.tool = 'select';
        this.onSelect(this.selected);
        this.onChange();
        break;
      }
      case 'audience-rect':
        this.drag = { kind: 'audience-new', id: '', startX: px, startY: py, moved: false, rect: { x0: w.x, z0: w.z } };
        break;
      case 'add-direct':
      case 'add-swing':
      case 'add-mist':
      case 'add-curtain': {
        const type = this.tool.slice(4) as Show['fountains'][number]['type'];
        const id = `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const n = this.show.fountains.length + 1;
        this.show.fountains.push({
          id, name: `${FOUNTAIN_TYPE_LABEL[type]} ${n}`, type,
          x: Math.round(w.x * 10) / 10, z: Math.round(w.z * 10) / 10,
          y: type === 'curtain' ? v.curtainTopY - 0.4 : 0.25,
          yaw: Math.atan2(v.lakeCenter.x - w.x, -6 - w.z),
          maxHeight: type === 'curtain' ? v.curtainTopY : type === 'mist' ? 2.6 : 9,
          reach: type === 'swing' ? 6 : 2, swingAmp: 0.6, swingFreq: 0.3,
          phase: Math.random() * 6.28, flow: 0.9,
          groupId: type === 'direct' ? 'fg_direct' : type === 'swing' ? 'fg_swing' : type === 'mist' ? 'fg_mist' : 'fg_curtain',
          color: type === 'mist' ? '#e8fbff' : type === 'curtain' ? '#dff6ff' : '#bfe9ff',
        });
        this.selected = { kind: 'fountain', id };
        this.onSelect(this.selected);
        this.onChange();
        this.tool = 'select';
        break;
      }
      default: break;
    }
  }

  private applyDrag(w: Vec2): void {
    const d = this.drag!;
    const v = this.show.venue;
    const wx = Math.round(w.x * 10) / 10, wz = Math.round(w.z * 10) / 10;
    if (d.kind === 'audience-new' && d.rect) {
      // 拖拽矩形过程中不实时建区, pointerup 时由 up 处理? 这里实时更新一个临时区
      let zone = v.audienceZones.find((z) => z.id === '__new__');
      if (!zone) {
        zone = { id: '__new__', name: '新观众区', polygon: [] };
        v.audienceZones.push(zone);
      }
      const x0 = d.rect.x0, z0 = d.rect.z0;
      zone.polygon = [
        { x: x0, z: z0 }, { x: wx, z: z0 }, { x: wx, z: wz }, { x: x0, z: wz },
      ];
      return;
    }
    if (d.kind === 'shore' && d.handle === 'vertex') {
      const i = Number(d.id);
      if (v.shore[i]) { v.shore[i].x = wx; v.shore[i].z = wz; }
      return;
    }
    if (d.kind === 'audience') {
      const az = v.audienceZones.find((z) => z.id === d.id);
      const i = Number(d.handle);
      if (az && az.polygon[i]) { az.polygon[i].x = wx; az.polygon[i].z = wz; }
      return;
    }
    if (d.kind === 'curtain') {
      if (d.id === 'A') { v.curtainA.x = wx; v.curtainA.z = wz; }
      else { v.curtainB.x = wx; v.curtainB.z = wz; }
      return;
    }
    if (d.kind === 'viewpoint') {
      const vp = v.viewpoints.find((p) => p.id === d.id);
      if (vp) { vp.x = wx; vp.z = wz; }
      return;
    }
    if (d.kind === 'fountain') {
      const f = this.show.fountains.find((x) => x.id === d.id);
      if (f) { f.x = wx; f.z = wz; }
      return;
    }
    if (d.kind === 'light') {
      const l = this.show.lights.find((x) => x.id === d.id);
      if (l) { l.x = wx; l.z = wz; }
      return;
    }
    if (d.kind === 'projector') {
      const p = this.show.projectors.find((x) => x.id === d.id);
      if (!p) return;
      if (d.handle === 'target') { p.tx = wx; p.tz = wz; }
      else { p.x = wx; p.z = wz; }
    }
  }

  /** pointerup 后处理新建观众区 */
  finishAudienceRect(): void {
    const v = this.show.venue;
    const z = v.audienceZones.find((x) => x.id === '__new__');
    if (z) {
      const xs = z.polygon.map((p) => p.x), zs = z.polygon.map((p) => p.z);
      if (Math.abs(Math.max(...xs) - Math.min(...xs)) < 3 || Math.abs(Math.max(...zs) - Math.min(...zs)) < 3) {
        v.audienceZones = v.audienceZones.filter((x) => x.id !== '__new__');
      } else {
        z.id = `az_${Date.now().toString(36)}`;
        z.name = `观众区 ${v.audienceZones.length + 1}`;
        this.selected = { kind: 'audience', id: z.id };
        this.onSelect(this.selected);
      }
    }
    this.tool = 'select';
    this.onChange();
  }

  // ---------------- 绘制 ----------------

  redraw(): void {
    const ctx = this.ctx;
    const W = this.canvas.clientWidth || 800;
    const H = this.canvas.clientHeight || 560;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // 背景
    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, W, H);
    // 网格
    ctx.strokeStyle = 'rgba(90,120,180,0.10)';
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(140,165,210,0.55)';
    const gridStep = 10;
    for (let x = Math.ceil(this.t.minX / gridStep) * gridStep; x <= this.t.maxX; x += gridStep) {
      const px = this.sx(x);
      ctx.beginPath(); ctx.lineTo(px, 0); ctx.lineTo(px, H); ctx.stroke();
      ctx.fillText(`${x}m`, px + 2, H - 6);
    }
    for (let z = Math.ceil(this.t.minZ / gridStep) * gridStep; z <= this.t.maxZ; z += gridStep) {
      const py = this.sy(z);
      ctx.beginPath(); ctx.lineTo(0, py); ctx.lineTo(W, py); ctx.stroke();
      ctx.fillText(`${z}m`, 4, py - 2);
    }

    const v = this.show.venue;
    // 观众区
    for (const az of v.audienceZones) {
      ctx.beginPath();
      az.polygon.forEach((p, i) => { const px = this.sx(p.x), py = this.sy(p.z); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,190,90,0.10)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,190,90,0.55)'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
      this.label(az.name, (az.polygon.reduce((s, p) => s + this.sx(p.x), 0) / az.polygon.length), (az.polygon.reduce((s, p) => s + this.sy(p.z), 0) / az.polygon.length), '#ffd27a');
    }
    // 湖面
    ctx.beginPath();
    v.shore.forEach((p, i) => { const px = this.sx(p.x), py = this.sy(p.z); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath();
    const lg = ctx.createLinearGradient(0, this.sy(v.lakeCenter.z - 22), 0, this.sy(v.lakeCenter.z + 22));
    lg.addColorStop(0, '#0e2c47'); lg.addColorStop(1, '#081a2e');
    ctx.fillStyle = lg; ctx.fill();
    ctx.strokeStyle = '#46c8ff'; ctx.lineWidth = 2.5; ctx.stroke();
    // 岸线顶点
    v.shore.forEach((p, i) => {
      const px = this.sx(p.x), py = this.sy(p.z);
      ctx.beginPath(); ctx.arc(px, py, this.selected?.kind === 'shore' && this.selected.id === String(i) ? 6 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = this.selected?.kind === 'shore' && this.selected.id === String(i) ? '#ffd27a' : '#9fe0ff';
      ctx.fill();
    });
    this.label('岸线', this.sx(v.shore[0].x) + 8, this.sy(v.shore[0].z) - 8, '#9fe0ff');

    // 水幕线
    const ax = this.sx(v.curtainA.x), ay = this.sy(v.curtainA.z);
    const bx = this.sx(v.curtainB.x), by = this.sy(v.curtainB.z);
    ctx.strokeStyle = '#39e0c8'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    for (const [p, id] of [[v.curtainA, 'A'], [v.curtainB, 'B']] as const) {
      const px = this.sx(p.x), py = this.sy(p.z);
      ctx.beginPath(); ctx.rect(px - 6, py - 6, 12, 12);
      ctx.fillStyle = this.selected?.kind === 'curtain' && this.selected.id === id ? '#ffd27a' : '#39e0c8'; ctx.fill();
    }
    this.label(`水幕线 ${Math.hypot(v.curtainB.x - v.curtainA.x, v.curtainB.z - v.curtainA.z).toFixed(1)}m · 顶高 ${v.curtainTopY}m`, (ax + bx) / 2, (ay + by) / 2 - 14, '#39e0c8');

    // 投影机 + 投射锥
    for (const p of this.show.projectors) {
      const px = this.sx(p.x), py = this.sy(p.z);
      const tx = this.sx(p.tx), ty = this.sy(p.tz);
      const dist = Math.hypot(p.tx - p.x, p.tz - p.z);
      const halfW = Math.tan((p.fovDeg * Math.PI) / 360 * (16 / 9) * 0.5) * dist;
      const nx = -(p.tz - p.z) / (dist || 1), nz = (p.tx - p.x) / (dist || 1);
      const c1 = { x: this.sx(p.tx + nx * halfW), y: this.sy(p.tz + nz * halfW) };
      const c2 = { x: this.sx(p.tx - nx * halfW), y: this.sy(p.tz - nz * halfW) };
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(c1.x, c1.y); ctx.lineTo(tx, ty); ctx.lineTo(c2.x, c2.y); ctx.closePath();
      ctx.fillStyle = p.primary ? 'rgba(180,139,255,0.13)' : 'rgba(180,139,255,0.07)'; ctx.fill();
      ctx.strokeStyle = 'rgba(180,139,255,0.5)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(tx, ty, 5, 0, Math.PI * 2); ctx.fillStyle = '#b48bff'; ctx.fill();
      // 机身
      ctx.save(); ctx.translate(px, py); ctx.rotate(Math.atan2(ty - py, tx - px));
      ctx.fillStyle = p.primary ? '#b48bff' : '#7a63b8';
      ctx.fillRect(-9, -6, 18, 12);
      ctx.fillStyle = '#1a1430'; ctx.fillRect(4, -4, 6, 8);
      ctx.restore();
      this.label(p.name.replace(/ ·.*/, ''), px, py - 16, '#d3c4ff');
      if (this.selected?.kind === 'projector' && this.selected.id === p.id) {
        ctx.beginPath(); ctx.arc(px, py, 13, 0, Math.PI * 2); ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(tx, ty, 10, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // 灯光/激光
    for (const l of this.show.lights) {
      const px = this.sx(l.x), py = this.sy(l.z);
      const tx = this.sx(l.tx), ty = this.sy(l.tz);
      ctx.strokeStyle = l.color + '88'; ctx.lineWidth = l.kind === 'laser' ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.beginPath(); ctx.arc(px, py, l.kind === 'laser' ? 4 : 5, 0, Math.PI * 2);
      ctx.fillStyle = l.color; ctx.fill();
      if (this.selected?.kind === 'light' && this.selected.id === l.id) {
        ctx.beginPath(); ctx.arc(px, py, 10, 0, Math.PI * 2); ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.stroke();
      }
    }

    // 喷泉
    for (const f of this.show.fountains) {
      const px = this.sx(f.x), py = this.sy(f.z);
      const sel = this.selected?.kind === 'fountain' && this.selected.id === f.id;
      ctx.save();
      ctx.translate(px, py);
      if (f.type === 'swing') { ctx.rotate(f.yaw); ctx.strokeStyle = f.color; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 8, -0.6, 0.6); ctx.stroke(); ctx.rotate(-f.yaw); }
      if (f.type === 'curtain') { ctx.fillStyle = f.color; ctx.fillRect(-5, -5, 10, 10); }
      else if (f.type === 'mist') { ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.strokeStyle = f.color; ctx.lineWidth = 2; ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fillStyle = f.color; ctx.fill(); ctx.fillStyle = '#08131f'; ctx.beginPath(); ctx.arc(0, 0, 2.4, 0, Math.PI * 2); ctx.fill(); }
      if (sel) { ctx.beginPath(); ctx.arc(0, 0, 12, 0, Math.PI * 2); ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.stroke(); }
      ctx.restore();
      if (sel || this.hover?.id === f.id) this.label(f.name, px, py - 14, '#eaf7ff');
    }

    // 机位
    for (const vp of v.viewpoints) {
      const px = this.sx(vp.x), py = this.sy(vp.z);
      const sel = this.selected?.kind === 'viewpoint' && this.selected.id === vp.id;
      ctx.beginPath(); ctx.arc(px, py, sel ? 9 : 7, 0, Math.PI * 2);
      ctx.fillStyle = sel ? '#ffd27a' : '#8affc1'; ctx.fill();
      ctx.fillStyle = '#06281a'; ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
      this.label(vp.name, px, py + 20, '#a9ffd6');
    }

    // 指北针 + 比例尺
    ctx.fillStyle = 'rgba(220,235,255,0.8)';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('N ↑', W - 46, 24);
    const scaleM = 10;
    const sl = scaleM * this.t.scale;
    ctx.strokeStyle = 'rgba(220,235,255,0.8)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(16, H - 18); ctx.lineTo(16 + sl, H - 18); ctx.stroke();
    ctx.font = '11px sans-serif'; ctx.fillText(`${scaleM} m`, 16 + sl / 2 - 10, H - 24);
  }

  private label(text: string, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.font = '12px "Microsoft YaHei",sans-serif';
    const w = ctx.measureText(text).width + 10;
    const px = clamp(x - w / 2, 4, this.canvas.clientWidth - w - 4);
    const py = clamp(y - 16, 4, this.canvas.clientHeight - 22);
    ctx.fillStyle = 'rgba(6,10,22,0.72)';
    ctx.roundRect(px, py, w, 20, 5); ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(text, px + w / 2, py + 14);
    ctx.textAlign = 'left';
  }
}

function clamp(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }
