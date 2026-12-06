// 页面五：预演 —— WebGPU 3D 实时画面、传输控制、风场破碎、观众席视角、帧率/对齐监测
import type { WindState } from '../../types';
import { store } from '../../core/store';
import { playhead } from '../../core/playhead';
import { h, clear, fmtTime, toast } from '../dom';
import { PreviewEngine } from '../../render/previewEngine';
import { WIND_PRESETS, shatterInfo, windFromDeg } from '../../core/wind';

export class PreviewPage {
  readonly root: HTMLElement;
  private engine: PreviewEngine | null = null;
  private canvas: HTMLCanvasElement;
  private timeLabel: HTMLElement;
  private fpsLabel: HTMLElement;
  private shatterLabel: HTMLElement;
  private playBtn: HTMLButtonElement;
  private windSpeed: HTMLInputElement;
  private windDir: HTMLInputElement;
  private rafSync = 0;
  private unsupported: HTMLElement;

  constructor() {
    this.canvas = h('canvas.stage') as HTMLCanvasElement;
    this.unsupported = h('div.unsupported', { hidden: true },
      h('h3', '当前浏览器不支持 WebGPU'),
      h('p', '请使用最新版 Chrome/Edge（114+）并在 chrome://gpu 确认硬件加速已开启。'),
      h('p', '其余页面（场地/设备/编排/节目单）在本浏览器仍可完整使用。'),
    );
    this.timeLabel = h('span.clock', '00:00.000');
    this.fpsLabel = h('span.fps', 'FPS --');
    this.shatterLabel = h('span.shatter', '破碎指数 --');
    this.playBtn = h('button.primary', { onClick: () => this.togglePlay() }, '▶ 播放') as HTMLButtonElement;
    this.windSpeed = h('input', { type: 'range', min: '0', max: '15', step: '0.1', value: String(store.state.wind.speed) }) as HTMLInputElement;
    this.windDir = h('input', { type: 'range', min: '0', max: '360', step: '1', value: String(store.state.wind.direction * 180 / Math.PI) }) as HTMLInputElement;

    this.root = h('div.page.preview',
      h('div.stage-wrap',
        this.canvas,
        this.unsupported,
        h('div.hud',
          h('div.hud-row', this.timeLabel, this.fpsLabel, this.shatterLabel),
          h('div.hud-row',
            this.playBtn,
            h('button', { onClick: () => this.seekBy(-5) }, '⏪ 5s'),
            h('button', { onClick: () => this.seekBy(5) }, '5s ⏩'),
            h('button', { onClick: () => this.seekTo(0) }, '⏮ 回开头'),
            this.volumeControl(),
          ),
        ),
      ),
      h('div.side-panel',
        h('h3', '观众席视角'),
        h('div.seat-list', ...this.seatButtons()),
        h('h3', '风场模拟'),
        h('label.field', h('span', `风速 ${store.state.wind.speed.toFixed(1)} m/s`), this.windSpeed),
        h('label.field', h('span', `风向 ${Math.round(store.state.wind.direction * 180 / Math.PI)}°`), this.windDir),
        h('div.wind-presets', ...WIND_PRESETS.map((p) =>
          h('button', { onClick: () => this.applyWind(p.speed, p.dirDeg) }, p.name))),
        h('div#wind-readout'),
        h('h3', '粒子规模'),
        h('div.particle-opts', ...[50_000, 100_000, 200_000].map((n) =>
          h('button', {
            class: n === store.state.particleCount ? 'active' : '',
            onClick: () => this.setParticles(n),
          }, n >= 10000 ? `${n / 10000}万水滴` : `${n}水滴`))),
        h('h3', '操作'),
        h('p.muted', '左键拖拽旋转 · Shift+拖拽平移 · 滚轮缩放'),
        h('button.ghost', { onClick: () => this.downloadFrame() }, '📸 导出当前画面 PNG'),
      ),
    );

    this.windSpeed.addEventListener('input', () => this.onWindUi());
    this.windDir.addEventListener('input', () => this.onWindUi());
  }

  private volumeControl(): HTMLElement {
    const v = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0.9' }) as HTMLInputElement;
    v.addEventListener('input', () => this.engine?.setVolume(Number(v.value)));
    return h('label.field.inline', h('span', '音量'), v);
  }

  private seatButtons(): HTMLElement[] {
    const free = h('button', {
      class: store.state.seatId === null ? 'active' : '',
      onClick: () => this.useSeat(null),
    }, '自由相机');
    const seats = store.state.venue.seats.map((s) =>
      h('button', {
        class: store.state.seatId === s.id ? 'active' : '',
        onClick: () => this.useSeat(s.id),
      }, s.name));
    return [free, ...seats];
  }

  private useSeat(id: string | null): void {
    store.update((s) => { s.seatId = id; });
    const seat = store.state.venue.seats.find((s) => s.id === id) ?? null;
    this.engine?.camera.useSeat(seat, store.state.venue);
    // 刷新按钮高亮
    const box = this.root.querySelector('.seat-list') as HTMLElement;
    box.querySelectorAll('button').forEach((b, i) => {
      b.classList.toggle('active', id === (i === 0 ? null : store.state.venue.seats[i - 1].id));
    });
  }

  private applyWind(speed: number, dirDeg: number): void {
    this.windSpeed.value = String(speed);
    this.windDir.value = String(dirDeg);
    this.onWindUi();
  }

  private onWindUi(): void {
    const speed = Number(this.windSpeed.value);
    const dirDeg = Number(this.windDir.value);
    const wind: WindState = windFromDeg(speed, dirDeg);
    store.update((s) => { s.wind = wind; });
    this.engine?.setWind(wind);
    (this.root.querySelectorAll('.side-panel label.field span')[0] as HTMLElement).textContent = `风速 ${speed.toFixed(1)} m/s`;
    (this.root.querySelectorAll('.side-panel label.field span')[1] as HTMLElement).textContent = `风向 ${dirDeg}°`;
    this.renderWindReadout(wind);
  }

  private renderWindReadout(wind: WindState): void {
    const box = this.root.querySelector('#wind-readout') as HTMLElement;
    clear(box);
    const screens = store.state.fountains.filter((f) => f.type === 'screen');
    for (const f of screens) {
      const info = shatterInfo(wind, f.heading);
      box.append(
        h('div.wind-card',
          h('strong', f.name),
          h('div.stat', h('span', '破碎指数'), h('strong', { class: info.factor > 0.6 ? 'danger-text' : '' }, info.factor.toFixed(2))),
          h('div.stat', h('span', '横风 / 顺风'), h('strong', `${info.crosswind} / ${info.tailwind} m/s`)),
          h('div.stat', h('span', '风级'), h('strong', info.label)),
          h('p.advice', info.advice),
        ),
      );
    }
  }

  private setParticles(n: number): void {
    store.update((s) => { s.particleCount = n; });
    this.engine?.setParticleCount(n);
    this.root.querySelectorAll('.particle-opts button').forEach((b) =>
      b.classList.toggle('active', b.textContent?.includes(String(n / 10000))));
    toast(`粒子规模切换为 ${n.toLocaleString()} 水滴`);
  }

  async mount(): Promise<void> {
    this.renderWindReadout(store.state.wind);
    if (!('gpu' in navigator)) {
      this.unsupported.hidden = false;
      this.canvas.hidden = true;
      return;
    }
    try {
      this.engine = new PreviewEngine(this.canvas, store.state.venue, {
        fountains: store.state.fountains,
        projectors: store.state.projectors,
        lights: store.state.lights,
        images: store.state.images,
      });
      await this.engine.init();
      this.engine.setShow(store.currentShow);
      this.engine.setWind(store.state.wind);
      this.engine.setParticleCount(store.state.particleCount);
      this.engine.setTimeCallback((t, fps) => this.onTick(t, fps));
      if (playhead.time > 0) this.engine.seek(playhead.time);
      this.engine.startRenderLoop();
      const seat = store.state.venue.seats.find((s) => s.id === store.state.seatId) ?? null;
      this.engine.camera.useSeat(seat, store.state.venue);
      this.resizeObserver();
      if (playhead.wantsPlay) {
        playhead.wantsPlay = false;
        await this.engine.play();
        this.playBtn.textContent = '⏸ 暂停';
      }
    } catch (err) {
      this.unsupported.hidden = false;
      this.unsupported.append(h('pre', String(err)));
      this.canvas.hidden = true;
    }
  }

  private resizeObserver(): void {
    const ro = new ResizeObserver(() => this.engine && this.canvas.clientWidth && this.engine.camera.setAspect(
      this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight)));
    ro.observe(this.canvas);
  }

  private onTick(t: number, fps: number): void {
    playhead.time = t;
    this.timeLabel.textContent = fmtTime(t);
    if (fps > 0) {
      this.fpsLabel.textContent = `FPS ${fps}`;
      this.fpsLabel.className = fps >= 30 ? 'fps ok' : 'fps low';
      store.update((s) => { s.fps = fps; });
    }
    // 破碎读数随实时风场刷新
    const screens = store.state.fountains.filter((f) => f.type === 'screen');
    if (screens.length) {
      const avg = screens.reduce((sum, f) => sum + shatterInfo(store.state.wind, f.heading).factor, 0) / screens.length;
      this.shatterLabel.textContent = `破碎指数 ${avg.toFixed(2)}`;
      this.shatterLabel.className = avg > 0.6 ? 'shatter danger-text' : 'shatter';
    }
    if (!this.engine?.isPlaying && this.playBtn.textContent !== '▶ 播放') {
      this.playBtn.textContent = '▶ 播放';
    }
  }

  private togglePlay(): void {
    if (!this.engine) return;
    if (this.engine.isPlaying) {
      this.engine.pause();
      this.playBtn.textContent = '▶ 播放';
    } else {
      void this.engine.play().then(() => {
        this.playBtn.textContent = '⏸ 暂停';
      });
    }
  }

  private seekBy(delta: number): void {
    if (!this.engine) return;
    this.engine.seek(this.engine.time + delta);
  }

  private seekTo(t: number): void {
    this.engine?.seek(t);
  }

  private downloadFrame(): void {
    const a = document.createElement('a');
    a.download = `水幕秀预演-${Date.now()}.png`;
    a.href = this.canvas.toDataURL('image/png');
    a.click();
  }

  unmount(): void {
    cancelAnimationFrame(this.rafSync);
    this.engine?.pause();
  }
}
