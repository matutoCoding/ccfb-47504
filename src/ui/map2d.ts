// 2D 俯视地图：岸线/观众席/设备共用的 Canvas 编辑器，米制世界坐标 <-> 屏幕坐标
import type { FountainDevice, LightDevice, Projector, Vec2, Venue } from '../types';
import { h } from './dom';

export type MapMode = 'view' | 'shore' | 'seat' | 'device';

export interface MapHandlers {
  onSelect?: (kind: 'shore' | 'seat' | 'fountain' | 'projector' | 'light', id: string | number) => void;
  onMoveShorePoint?: (index: number, pos: Vec2) => void;
  onAddShorePoint?: (pos: Vec2) => void;
  onMoveSeat?: (id: string, pos: Vec2) => void;
  onAddSeat?: (pos: Vec2) => void;
  onMoveDevice?: (id: string, pos: Vec2) => void;
  selectedShore?: number;
  selectedId?: string;
}

interface DeviceLike {
  id: string;
  pos: Vec2;
  color: string;
  label: string;
  r: number;
  kind: 'fountain' | 'projector' | 'light';
}

const TYPE_COLOR: Record<FountainDevice['type'], string> = {
  straight: '#4db3ff',
  sway: '#4dffcc',
  mist: '#cce6ff',
  screen: '#6699ff',
};

export class Map2D {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scale = 6;
  private offset: Vec2 = { x: 0, y: 0 };
  private mode: MapMode = 'view';
  private drag:
    | { type: 'pan'; sx: number; sy: number; ox: number; oy: number }
    | { type: 'point'; commit: (p: Vec2) => void }
    | null = null;
  private hover: Vec2 | null = null;

  constructor(
    private getVenue: () => Venue,
    private getDevices: () => { fountains: FountainDevice[]; projectors: Projector[]; lights: LightDevice[] },
    private handlers: MapHandlers = {},
  ) {
    this.canvas = h('canvas.map2d') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.attach();
  }

  setMode(m: MapMode): void {
    this.mode = m;
    this.render();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = parent.clientWidth;
    const hh = Math.max(360, parent.clientHeight);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(hh * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${hh}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  private toScreen(p: Vec2): Vec2 {
    return { x: p.x * this.scale + this.offset.x, y: -p.y * this.scale + this.offset.y };
  }

  private toWorld(sx: number, sy: number): Vec2 {
    return { x: (sx - this.offset.x) / this.scale, y: -(sy - this.offset.y) / this.scale };
  }

  private attach(): void {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const before = this.toWorld(mx, my);
      this.scale = Math.max(2, Math.min(14, this.scale * (e.deltaY > 0 ? 0.9 : 1.1)));
      const after = this.toScreen(before);
      this.offset.x += mx - after.x;
      this.offset.y += my - after.y;
      this.render();
    }, { passive: false });

    c.addEventListener('pointerdown', (e) => {
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = this.toWorld(sx, sy);
      const hit = this.hitTest(sx, sy);
      if (hit) {
        this.handleHitDown(hit, world, sx, sy);
      } else if (this.mode === 'shore') {
        this.handlers.onAddShorePoint?.(world);
      } else if (this.mode === 'seat') {
        this.handlers.onAddSeat?.(world);
      } else {
        this.drag = { type: 'pan', sx, sy, ox: this.offset.x, oy: this.offset.y };
      }
      c.setPointerCapture(e.pointerId);
    });

    c.addEventListener('pointermove', (e) => {
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.hover = this.toWorld(sx, sy);
      if (!this.drag) return this.render();
      if (this.drag.type === 'pan') {
        this.offset.x = this.drag.ox + (sx - this.drag.sx);
        this.offset.y = this.drag.oy + (sy - this.drag.sy);
      } else {
        this.drag.commit(this.toWorld(sx, sy));
      }
      this.render();
    });

    c.addEventListener('pointerup', () => (this.drag = null));
  }

  private handleHitDown(hit: { kind: string; id: string | number }, world: Vec2, sx: number, sy: number): void {
    void sx; void sy;
    this.handlers.onSelect?.(hit.kind as never, hit.id);
    if (hit.kind === 'shore' && this.mode === 'shore') {
      const idx = hit.id as number;
      this.drag = { type: 'point', commit: (p) => this.handlers.onMoveShorePoint?.(idx, p) };
    } else if (hit.kind === 'seat' && (this.mode === 'seat' || this.mode === 'view')) {
      const id = String(hit.id);
      this.drag = { type: 'point', commit: (p) => this.handlers.onMoveSeat?.(id, p) };
    } else if (hit.kind !== 'shore' && this.mode === 'device') {
      const id = String(hit.id);
      this.drag = { type: 'point', commit: (p) => this.handlers.onMoveDevice?.(id, p) };
    }
    void world;
  }

  private hitTest(sx: number, sy: number): { kind: string; id: string | number } | null {
    const venue = this.getVenue();
    // 岸线点（仅岸线编辑模式可选中）
    if (this.mode === 'shore') {
      for (let i = 0; i < venue.shoreline.length; i++) {
        const s = this.toScreen(venue.shoreline[i]);
        if (Math.hypot(s.x - sx, s.y - sy) < 8) return { kind: 'shore', id: i };
      }
    }
    // 观众席
    for (const seat of venue.seats) {
      const s = this.toScreen(seat.pos);
      if (Math.hypot(s.x - sx, s.y - sy) < 9) return { kind: 'seat', id: seat.id };
    }
    // 设备
    for (const d of this.deviceList()) {
      const s = this.toScreen(d.pos);
      if (Math.hypot(s.x - sx, s.y - sy) < d.r + 3) return { kind: d.kind, id: d.id };
    }
    return null;
  }

  private deviceList(): DeviceLike[] {
    const { fountains, projectors, lights } = this.getDevices();
    return [
      ...fountains.map((f) => ({
        id: f.id, pos: f.pos, color: TYPE_COLOR[f.type], label: f.name,
        r: f.type === 'screen' ? 9 : 5, kind: 'fountain' as const,
      })),
      ...projectors.map((p) => ({
        id: p.id, pos: p.pos, color: '#ffbf33', label: p.name, r: 7, kind: 'projector' as const,
      })),
      ...lights.map((l) => ({
        id: l.id, pos: l.pos, color: '#ff6680', label: l.name, r: 5, kind: 'light' as const,
      })),
    ];
  }

  render(): void {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth;
    const hh = this.canvas.clientHeight;
    if (!w) return;
    // 自适应居中（仅首次/重置时）
    if (this.offset.x === 0 && this.offset.y === 0) this.fitView(w, hh);
    ctx.clearRect(0, 0, w, hh);
    ctx.fillStyle = '#0b1018';
    ctx.fillRect(0, 0, w, hh);
    this.drawGrid(w, hh);

    const venue = this.getVenue();
    // 湖面
    ctx.beginPath();
    venue.shoreline.forEach((p, i) => {
      const s = this.toScreen(p);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(30,80,120,0.35)';
    ctx.fill();
    ctx.strokeStyle = '#7fd4ff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 岸线顶点
    if (this.mode === 'shore') {
      venue.shoreline.forEach((p, i) => {
        const s = this.toScreen(p);
        ctx.beginPath();
        ctx.arc(s.x, s.y, i === this.handlers.selectedShore ? 7 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = i === this.handlers.selectedShore ? '#ffd166' : '#ff8fa3';
        ctx.fill();
      });
    }

    // 观众席
    for (const seat of venue.seats) {
      const s = this.toScreen(seat.pos);
      ctx.beginPath();
      ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = this.handlers.selectedId === seat.id ? '#ffd166' : '#7cf29e';
      ctx.fill();
      ctx.strokeStyle = '#0b1018';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#dfffe8';
      ctx.font = '11px system-ui';
      ctx.fillText(seat.name, s.x + 12, s.y + 4);
    }

    // 设备
    for (const d of this.deviceList()) {
      const s = this.toScreen(d.pos);
      ctx.beginPath();
      ctx.arc(s.x, s.y, d.r, 0, Math.PI * 2);
      ctx.fillStyle = this.handlers.selectedId === d.id ? '#ffd166' : d.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (d.kind === 'fountain') {
        const f = this.getDevices().fountains.find((x) => x.id === d.id)!;
        if (f.type === 'screen') {
          // 画水幕宽线
          const tx = Math.cos(f.heading) * f.width * 0.5;
          const tz = -Math.sin(f.heading) * f.width * 0.5;
          const a = this.toScreen({ x: f.pos.x - tx, y: f.pos.y - tz });
          const b = this.toScreen({ x: f.pos.x + tx, y: f.pos.y + tz });
          ctx.strokeStyle = 'rgba(120,170,255,0.8)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    // 投影视锥
    for (const p of this.getDevices().projectors) {
      const target = this.getDevices().fountains.find((f) => f.id === p.targetScreenId);
      if (!target) continue;
      const a = this.toScreen(p.pos);
      const b = this.toScreen(target.pos);
      ctx.strokeStyle = 'rgba(255,191,51,0.35)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 鼠标坐标读数
    if (this.hover) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(8, hh - 26, 150, 20);
      ctx.fillStyle = '#9fd8ff';
      ctx.font = '11px monospace';
      ctx.fillText(`x ${this.hover.x.toFixed(1)}m  y ${this.hover.y.toFixed(1)}m`, 14, hh - 12);
    }
  }

  private fitView(w: number, hh: number): void {
    const venue = this.getVenue();
    const xs = venue.shoreline.map((p) => p.x);
    const ys = venue.shoreline.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    this.scale = Math.min((w - 80) / (maxX - minX), (hh - 80) / (maxY - minY));
    this.offset = {
      x: w / 2 - ((minX + maxX) / 2) * this.scale,
      y: hh / 2 + ((minY + maxY) / 2) * this.scale,
    };
  }

  private drawGrid(w: number, hh: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(120,160,200,0.08)';
    ctx.lineWidth = 1;
    const step = 10 * this.scale;
    for (let x = this.offset.x % step; x < w; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, hh); ctx.stroke();
    }
    for (let y = this.offset.y % step; y < hh; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
  }
}
