// 时间轴组件：Canvas 绘制多轨道 + 节拍标记 + 关键帧，支持量化吸附（< 1 帧对齐的入口）
import type { Cue, ParamName, Show, Track } from '../types';
import { cueKey, quantizeToBeat, upsertCue } from '../core/timeline';
import { fmtTime, h } from './dom';

const ROW_H = 30;
const LABEL_W = 210;
const RULER_H = 34;

export interface TimelineHandlers {
  getShow: () => Show;
  getTime: () => number;
  onSeek: (t: number) => void;
  onCueEdit: (track: Track, cue: Cue) => void;
  onDirty: () => void;
  getDeviceName: (deviceId: string) => string;
}

const PARAM_LABEL: Record<ParamName, string> = {
  flow: '流量',
  height: '喷高',
  swayAngle: '摆角',
  pan: '水平 Pan',
  tilt: '俯仰 Tilt',
  intensity: '强度',
  color: '颜色',
  projectorBrightness: '投影亮度',
};

export class Timeline {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private pxPerSec = 8;
  private scrollX = 0;
  private scrollY = 0;
  private tracks: Track[] = [];

  /** 当前展示的轨道（筛选后的视图），外部可替换内容 */
  get viewTracks(): Track[] {
    return this.tracks;
  }
  private drag:
    | { type: 'playhead' }
    | { type: 'cue'; track: Track; cue: Cue; startX: number; origT: number }
    | null = null;

  constructor(private handlers: TimelineHandlers) {
    this.canvas = h('canvas.timeline') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.tracks = this.handlers.getShow().tracks;
    this.attach();
  }

  refresh(): void {
    this.tracks = this.handlers.getShow().tracks;
    this.render();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = parent.clientWidth;
    const hh = Math.max(260, Math.min(520, RULER_H + this.tracks.length * ROW_H + 4));
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(hh * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${hh}px`;
    this.canvas.style.maxHeight = '56vh';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  setZoom(pxPerSec: number): void {
    this.pxPerSec = Math.max(1, Math.min(60, pxPerSec));
    this.render();
  }

  get zoom(): number {
    return this.pxPerSec;
  }

  private timeAtX(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    return (clientX - rect.left - LABEL_W + this.scrollX) / this.pxPerSec;
  }

  private xAtTime(t: number): number {
    return LABEL_W + t * this.pxPerSec - this.scrollX;
  }

  private allBeats(): { t: number; strength: number; segStart: number }[] {
    const show = this.handlers.getShow();
    return show.segments.flatMap((seg) =>
      seg.beats.map((b) => ({ t: seg.start + b.t, strength: b.strength, segStart: seg.start })));
  }

  private attach(): void {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.shiftKey) {
        this.pxPerSec = Math.max(1, Math.min(60, this.pxPerSec * (e.deltaY > 0 ? 0.9 : 1.1)));
      } else {
        const maxScroll = Math.max(0, this.handlers.getShow().duration * this.pxPerSec - c.clientWidth + LABEL_W);
        this.scrollX = Math.max(0, Math.min(maxScroll, this.scrollX + (e.deltaY > 0 ? 40 : -40)));
      }
      this.render();
    }, { passive: false });

    c.addEventListener('pointerdown', (e) => {
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (my < RULER_H) {
        this.drag = { type: 'playhead' };
        this.handlers.onSeek(this.timeAtX(e.clientX));
        c.setPointerCapture(e.pointerId);
        return;
      }
      const row = Math.floor((my - RULER_H + this.scrollY) / ROW_H);
      const track = this.tracks[row];
      if (!track || mx < LABEL_W) return;
      const t = this.timeAtX(e.clientX);
      const cue = track.cues.find((q) => Math.abs(q.t - t) * this.pxPerSec < 7);
      if (cue) {
        this.drag = { type: 'cue', track, cue, startX: e.clientX, origT: cue.t };
      } else if (e.button === 0 && e.altKey) {
        // Alt+点击空白处：在该轨道加关键帧
        this.addCueAt(track, t);
      }
      c.setPointerCapture(e.pointerId);
    });

    c.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      if (this.drag.type === 'playhead') {
        this.handlers.onSeek(Math.max(0, this.timeAtX(e.clientX)));
      } else if (this.drag.type === 'cue') {
        const raw = this.drag.origT + (e.clientX - this.drag.startX) / this.pxPerSec;
        const snapped = quantizeToBeat(raw, this.allBeats());
        this.drag.cue.t = Math.max(0, Math.min(this.handlers.getShow().duration, snapped));
        this.drag.track.cues.sort((a, b) => a.t - b.t);
        this.handlers.onDirty();
      }
      this.render();
    });

    c.addEventListener('pointerup', () => {
      if (this.drag?.type === 'cue') this.handlers.onCueEdit(this.drag.track, this.drag.cue);
      this.drag = null;
    });

    c.addEventListener('dblclick', (e) => {
      const rect = c.getBoundingClientRect();
      const my = e.clientY - rect.top;
      const mx = e.clientX - rect.left;
      if (my <= RULER_H || mx < LABEL_W) return;
      const row = Math.floor((my - RULER_H + this.scrollY) / ROW_H);
      const track = this.tracks[row];
      if (track) this.addCueAt(track, this.timeAtX(e.clientX));
    });
  }

  private addCueAt(track: Track, t: number): void {
    const snapped = quantizeToBeat(t, this.allBeats());
    const existing = track.cues.find((c) => Math.abs(c.t - snapped) < 0.002);
    if (existing) return;
    const fallback = this.fallbackValue(track);
    upsertCue(track, snapped, fallback, track.param === 'color' || track.param === 'intensity' ? 'step' : 'smooth');
    this.handlers.onDirty();
    this.render();
  }

  private fallbackValue(track: Track): number | string {
    if (track.param === 'color') return '#4cc9f0';
    if (track.param === 'flow' || track.param === 'intensity' || track.param === 'projectorBrightness') return 0.8;
    if (track.param === 'height') return 12;
    return 0;
  }

  scrollToTime(t: number): void {
    const target = this.xAtTime(t) - this.canvas.clientWidth * 0.4;
    this.scrollX = Math.max(0, target + this.scrollX - LABEL_W);
    this.render();
  }

  render(): void {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth;
    const hh = this.canvas.clientHeight;
    if (!w) return;
    ctx.clearRect(0, 0, w, hh);
    ctx.fillStyle = '#0d1320';
    ctx.fillRect(0, 0, w, hh);

    const show = this.handlers.getShow();
    const beats = this.allBeats();

    // 节拍竖线（先画，压在轨道下）
    for (const b of beats) {
      const x = this.xAtTime(b.t);
      if (x < LABEL_W || x > w) continue;
      const isBar = Math.abs(b.t - b.segStart) < 0.001 ||
        beats.findIndex((q) => Math.abs(q.t - b.t) < 0.001) % 4 === 0;
      ctx.strokeStyle = b.strength > 0.9 ? 'rgba(255,209,102,0.28)' : 'rgba(120,160,220,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, hh);
      ctx.stroke();
      void isBar;
    }

    // 段分界
    for (const seg of show.segments) {
      const x = this.xAtTime(seg.start);
      if (x > LABEL_W && x < w) {
        ctx.strokeStyle = 'rgba(124,242,158,0.5)';
        ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(x, RULER_H); ctx.lineTo(x, hh); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#7cf29e';
        ctx.font = '11px system-ui';
        ctx.fillText(seg.name, x + 6, RULER_H - 6);
      }
    }

    // 时间标尺
    ctx.fillStyle = '#111a2b';
    ctx.fillRect(0, 0, w, RULER_H);
    const tickEvery = this.pxPerSec >= 20 ? 1 : this.pxPerSec >= 8 ? 5 : 15;
    const startT = Math.floor(this.scrollX / this.pxPerSec / tickEvery) * tickEvery;
    for (let t = startT; t <= show.duration; t += tickEvery) {
      const x = this.xAtTime(t);
      if (x < LABEL_W || x > w) continue;
      ctx.strokeStyle = 'rgba(160,190,230,0.4)';
      ctx.beginPath(); ctx.moveTo(x, RULER_H - 7); ctx.lineTo(x, RULER_H); ctx.stroke();
      ctx.fillStyle = '#9fb6d8';
      ctx.font = '10px monospace';
      ctx.fillText(fmtTime(t), x + 3, RULER_H - 10);
    }

    // 轨道行
    this.tracks.forEach((track, i) => {
      const y = RULER_H + i * ROW_H - this.scrollY;
      if (y + ROW_H < RULER_H || y > hh) return;
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(LABEL_W, y, w - LABEL_W, ROW_H);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.beginPath(); ctx.moveTo(0, y + ROW_H); ctx.lineTo(w, y + ROW_H); ctx.stroke();

      // 标签列
      ctx.fillStyle = '#16203a';
      ctx.fillRect(0, y, LABEL_W, ROW_H);
      ctx.fillStyle = '#cdd9ee';
      ctx.font = '11px system-ui';
      const devName = this.deviceName(track);
      ctx.fillText(`${devName}`, 8, y + 13);
      ctx.fillStyle = '#7d93b8';
      ctx.font = '10px system-ui';
      ctx.fillText(`${track.deviceKind} · ${PARAM_LABEL[track.param]}`, 8, y + 25);

      // 数值关键帧连线
      const numeric = track.cues.filter((c) => typeof c.value === 'number');
      if (numeric.length > 1) {
        ctx.strokeStyle = 'rgba(102,200,255,0.55)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        numeric.forEach((c, k) => {
          const x = this.xAtTime(c.t);
          if (k === 0) ctx.moveTo(x, y + ROW_H - 6);
          else ctx.lineTo(x, y + ROW_H - 6);
        });
        ctx.stroke();
      }

      // 关键帧菱形
      for (const cue of track.cues) {
        const x = this.xAtTime(cue.t);
        if (x < LABEL_W - 8 || x > w + 8) continue;
        const cy = y + ROW_H / 2;
        ctx.beginPath();
        ctx.moveTo(x, cy - 6); ctx.lineTo(x + 6, cy); ctx.lineTo(x, cy + 6); ctx.lineTo(x - 6, cy);
        ctx.closePath();
        ctx.fillStyle = typeof cue.value === 'string' ? '#c792ea' : '#ffd166';
        ctx.fill();
        ctx.strokeStyle = '#0d1320';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    });

    // 播放头
    const px = this.xAtTime(this.handlers.getTime());
    if (px >= LABEL_W) {
      ctx.strokeStyle = '#ff5d73';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, hh); ctx.stroke();
      ctx.fillStyle = '#ff5d73';
      ctx.beginPath(); ctx.moveTo(px - 6, 0); ctx.lineTo(px + 6, 0); ctx.lineTo(px, 9); ctx.closePath(); ctx.fill();
    }

    // 标签列分隔
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath(); ctx.moveTo(LABEL_W, 0); ctx.lineTo(LABEL_W, hh); ctx.stroke();
  }

  private deviceName(track: Track): string {
    return this.handlers.getDeviceName(track.deviceId);
  }

  /** 当前鼠标下轨道（供外部右键菜单等） */
  trackAt(clientY: number): Track | null {
    const rect = this.canvas.getBoundingClientRect();
    const row = Math.floor((clientY - rect.top - RULER_H + this.scrollY) / ROW_H);
    return this.tracks[row] ?? null;
  }

  cueAt(clientX: number, clientY: number): { track: Track; cue: Cue } | null {
    const track = this.trackAt(clientY);
    if (!track) return null;
    const t = this.timeAtX(clientX);
    const cue = track.cues.find((c) => Math.abs(c.t - t) * this.pxPerSec < 7);
    return cue ? { track, cue } : null;
  }

  get labelWidth(): number {
    return LABEL_W;
  }

  get key(): typeof cueKey {
    return cueKey;
  }
}
