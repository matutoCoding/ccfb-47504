// 预览编排器：requestAnimationFrame 主循环
// 每帧以音频硬件时钟为权威时间采样时间轴 -> 写 GPU uniform，动作/节拍同源
import type {
  FountainDevice,
  ImageAsset,
  LightDevice,
  Projector,
  Show,
  Venue,
  WindState,
} from '../types';
import { AudioEngine } from '../core/audioEngine';
import { db } from '../core/db';
import { sampleTimeline, type SampleState } from '../core/timeline';
import { ShowRenderer } from './renderer';

export interface PreviewDeps {
  fountains: FountainDevice[];
  projectors: Projector[];
  lights: LightDevice[];
  images: ImageAsset[];
}

export class PreviewEngine {
  private renderer: ShowRenderer;
  private audio: AudioEngine;
  private raf = 0;
  private last = 0;
  private simTime = 0;
  private playing = false;
  private show: Show | null = null;
  private venue: Venue;
  private wind: WindState = { speed: 0, direction: 0 };
  private state: SampleState = new Map();
  private onTime?: (t: number, fps: number) => void;
  private beatPulse = 0;
  private nextBeatIdx = 0;
  private particleCount = 200_000;
  private fountains: FountainDevice[];
  private projectors: Projector[];
  private lights: LightDevice[];
  private images: ImageAsset[];

  constructor(canvas: HTMLCanvasElement, venue: Venue, deps: PreviewDeps) {
    this.renderer = new ShowRenderer(canvas);
    this.audio = new AudioEngine();
    this.venue = venue;
    this.fountains = deps.fountains;
    this.projectors = deps.projectors;
    this.lights = deps.lights;
    this.images = deps.images;
  }

  get isSupported(): boolean {
    return this.renderer.supported;
  }

  get camera(): ShowRenderer['camera'] {
    return this.renderer.camera;
  }

  async init(): Promise<void> {
    await this.renderer.init();
  }

  setTimeCallback(fn: (t: number, fps: number) => void): void {
    this.onTime = fn;
  }

  setShow(show: Show): void {
    this.show = show;
    this.simTime = 0;
    this.nextBeatIdx = 0;
  }

  setVenue(venue: Venue): void {
    this.venue = venue;
  }

  setWind(w: WindState): void {
    this.wind = w;
  }

  setParticleCount(n: number): void {
    this.particleCount = n;
  }

  /** 刷新设备/贴图引用（store 变更后） */
  refreshDeps(deps: Partial<PreviewDeps>): void {
    if (deps.fountains) this.fountains = deps.fountains;
    if (deps.projectors) this.projectors = deps.projectors;
    if (deps.lights) this.lights = deps.lights;
    if (deps.images) this.images = deps.images;
  }

  setVolume(v: number): void {
    this.audio.setVolume(v);
  }

  async play(): Promise<void> {
    if (!this.show) return;
    await this.audio.resume();
    await this.audio.preload(this.show.segments, (id) => db.getAudio(id));
    this.audio.start(this.show.segments, this.simTime);
    this.playing = true;
    this.last = performance.now();
    if (!this.raf) this.loop();
  }

  pause(): void {
    this.audio.stop();
    this.playing = false;
  }

  seek(t: number): void {
    this.simTime = Math.max(0, Math.min(this.show?.duration ?? 0, t));
    this.nextBeatIdx = 0;
    if (this.playing && this.show) {
      this.audio.start(this.show.segments, this.simTime);
    }
  }

  get time(): number {
    return this.simTime;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  stop(): void {
    this.pause();
    this.simTime = 0;
    this.nextBeatIdx = 0;
  }

  private loop = async (): Promise<void> => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.show) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016);
    this.last = now;

    if (this.playing) {
      // 权威时间来自音频硬件时钟；未加载到音频的段落回退到 rAF 累计
      const audioT = this.audio.isPlaying ? this.audio.showTime : this.simTime + dt;
      this.simTime = Math.min(this.show.duration, audioT);
      if (this.simTime >= this.show.duration) {
        this.pause();
      }
    }

    // 时间轴在当前精确时刻采样
    sampleTimeline(this.show.tracks, this.simTime, this.state);

    // 节拍脉冲：找到当前时刻之后最近的节拍点，距离越近脉冲越强（供灯光/呼吸效果）
    this.beatPulse = this.computeBeatPulse();

    await this.renderer.frame({
      show: this.show,
      venue: this.venue,
      state: this.state,
      time: this.simTime,
      dt,
      wind: this.wind,
      beatPulse: this.beatPulse,
      fountains: this.fountains,
      projectors: this.projectors,
      lights: this.lights,
      images: this.images,
      particleCount: this.particleCount,
    });

    this.onTime?.(this.simTime, this.renderer.currentFps);
  };

  private computeBeatPulse(): number {
    if (!this.show) return 0;
    // 合并三段节拍点（相对节目开头）
    const allBeats: number[] = [];
    for (const seg of this.show.segments) {
      for (const b of seg.beats) allBeats.push(seg.start + b.t);
    }
    while (this.nextBeatIdx < allBeats.length && allBeats[this.nextBeatIdx] < this.simTime - 0.2) {
      this.nextBeatIdx++;
    }
    const next = allBeats[this.nextBeatIdx];
    if (next === undefined) return 0;
    const d = next - this.simTime;
    return d >= 0 ? Math.max(0, 1 - d / 0.18) : 0;
  }

  startRenderLoop(): void {
    if (!this.raf) {
      this.last = performance.now();
      this.loop();
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.audio.dispose();
  }
}
