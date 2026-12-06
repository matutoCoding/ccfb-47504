// 中央状态仓库：极简订阅模式，UI 与渲染器共享同一份可变状态
import type {
  AudioAsset,
  FountainDevice,
  ImageAsset,
  LightDevice,
  Projector,
  Show,
  Venue,
  WindState,
} from '../types';
import { uid } from '../types';
import { db } from './db';
import {
  buildFountains,
  buildLights,
  buildProjectors,
  buildShow,
  buildVenue,
  SEGMENT_SYNTH,
} from './seedData';
import { audioBufferToWav, renderSegment } from './audioSynth';
import { builtinImages } from './images';
import { windFromDeg } from './wind';

export interface AppState {
  ready: boolean;
  booting: string;
  venue: Venue;
  fountains: FountainDevice[];
  projectors: Projector[];
  lights: LightDevice[];
  shows: Show[];
  currentShowId: string;
  images: ImageAsset[];
  wind: WindState;
  /** 当前预览观众席 id，null = 自由相机 */
  seatId: string | null;
  /** 粒子规模（水滴数），默认 20 万 */
  particleCount: number;
  /** 实时帧率读数 */
  fps: number;
}

type Listener = (s: AppState) => void;

class Store {
  state!: AppState;
  private listeners = new Set<Listener>();

  async init(): Promise<void> {
    const existing = await db.loadVenue();
    if (existing) {
      const [fountains, projectors, lights, shows, images] = await Promise.all([
        db.listFountains(),
        db.listProjectors(),
        db.listLights(),
        db.listShows(),
        db.listImages(),
      ]);
      this.state = {
        ready: true,
        booting: '',
        venue: existing,
        fountains,
        projectors,
        lights,
        shows,
        currentShowId: shows[0]?.id ?? '',
        images: images.length ? images : builtinImages(),
        wind: windFromDeg(2, 90),
        seatId: null,
        particleCount: 200_000,
        fps: 0,
      };
      if (!images.length) await Promise.all(this.state.images.map((img) => db.saveImage(img)));
    } else {
      await this.seed();
    }
    this.emit();
  }

  /** 首启：生成场地/设备/节目，并离线渲染三段音乐存入 IDB */
  private async seed(): Promise<void> {
    const venue = buildVenue();
    const fountains = buildFountains();
    const projectors = buildProjectors(fountains.filter((f) => f.type === 'screen'));
    const lights = buildLights();
    const show = buildShow(fountains, lights, projectors);
    const images = builtinImages();

    this.state = {
      ready: false,
      booting: '正在生成测试场地与编排数据…',
      venue,
      fountains,
      projectors,
      lights,
      shows: [show],
      currentShowId: show.id,
      images,
      wind: windFromDeg(2, 90),
      seatId: null,
      particleCount: 200_000,
      fps: 0,
    };
    this.emit();

    await Promise.all([
      db.saveVenue(venue),
      ...fountains.map((f) => db.saveFountain(f)),
      ...projectors.map((p) => db.saveProjector(p)),
      ...lights.map((l) => db.saveLight(l)),
      ...images.map((img) => db.saveImage(img)),
    ]);

    // 离线渲染三段 5 分钟音乐（每段约 1~3 秒渲染时间）
    const audioAssets: AudioAsset[] = [];
    for (let i = 0; i < SEGMENT_SYNTH.length; i++) {
      this.state.booting = `正在合成第 ${i + 1}/3 段音乐（离线渲染）…`;
      this.emit();
      const buffer = await renderSegment(SEGMENT_SYNTH[i]);
      const blob = audioBufferToWav(buffer);
      audioAssets.push({
        id: `audio_seg_${i + 1}`,
        name: `内置音乐 第${i + 1}段`,
        blob,
        sampleRate: buffer.sampleRate,
        duration: buffer.duration,
      });
    }
    await Promise.all(audioAssets.map((a) => db.saveAudio(a)));
    await db.saveShow(show);
    await db.setMeta('seeded', true);

    this.state.ready = true;
    this.state.booting = '';
    this.emit();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 批量变更后统一通知 + 可选持久化 */
  update(mutator: (s: AppState) => void): void {
    mutator(this.state);
    this.emit();
  }

  emit(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  get currentShow(): Show {
    return this.state.shows.find((s) => s.id === this.state.currentShowId) ?? this.state.shows[0];
  }

  async saveShow(show: Show): Promise<void> {
    const idx = this.state.shows.findIndex((s) => s.id === show.id);
    if (idx >= 0) this.state.shows[idx] = show;
    else this.state.shows.push(show);
    await db.saveShow(show);
    this.emit();
  }

  async persistVenue(): Promise<void> {
    await db.saveVenue(this.state.venue);
  }
  async persistFountain(f: FountainDevice): Promise<void> {
    const idx = this.state.fountains.findIndex((x) => x.id === f.id);
    if (idx >= 0) this.state.fountains[idx] = f;
    else this.state.fountains.push(f);
    await db.saveFountain(f);
    this.emit();
  }
  async deleteFountain(id: string): Promise<void> {
    this.state.fountains = this.state.fountains.filter((f) => f.id !== id);
    await db.deleteFountain(id);
    this.emit();
  }
  async persistProjector(p: Projector): Promise<void> {
    const idx = this.state.projectors.findIndex((x) => x.id === p.id);
    if (idx >= 0) this.state.projectors[idx] = p;
    else this.state.projectors.push(p);
    await db.saveProjector(p);
    this.emit();
  }
  async deleteProjector(id: string): Promise<void> {
    this.state.projectors = this.state.projectors.filter((p) => p.id !== id);
    await db.deleteProjector(id);
    this.emit();
  }
  async persistLight(l: LightDevice): Promise<void> {
    const idx = this.state.lights.findIndex((x) => x.id === l.id);
    if (idx >= 0) this.state.lights[idx] = l;
    else this.state.lights.push(l);
    await db.saveLight(l);
    this.emit();
  }
  async deleteLight(id: string): Promise<void> {
    this.state.lights = this.state.lights.filter((l) => l.id !== id);
    await db.deleteLight(id);
    this.emit();
  }
  async addImage(img: ImageAsset): Promise<void> {
    this.state.images.push(img);
    await db.saveImage(img);
    this.emit();
  }
  async deleteImage(id: string): Promise<void> {
    this.state.images = this.state.images.filter((i) => i.id !== id);
    await db.deleteImage(id);
    this.emit();
  }
}

export const store = new Store();

export function newId(prefix: string): string {
  return uid(prefix);
}
