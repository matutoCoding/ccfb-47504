// 音频播放引擎：三段节目按顺序无缝接播，Buffer 预解码，全部挂在同一个 AudioContext
import type { AudioAsset, ShowSegment } from '../types';

export class AudioEngine {
  readonly ctx: AudioContext;
  private master: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private active: AudioBufferSourceNode[] = [];
  private startedCtxTime = 0;
  private startedShowTime = 0;
  private playing = false;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
  }

  async resume(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /** 预解码节目用到的音频（含跨段去重） */
  async preload(segments: ShowSegment[], load: (id: string) => Promise<AudioAsset | undefined>): Promise<void> {
    const ids = new Set(segments.map((s) => s.audioId).filter((x): x is string => x !== null));
    await Promise.all(
      [...ids].map(async (id) => {
        if (this.buffers.has(id)) return;
        const asset = await load(id);
        if (!asset) return;
        const buf = await this.ctx.decodeAudioData(await asset.blob.arrayBuffer());
        this.buffers.set(id, buf);
      }),
    );
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /**
   * 从节目时间 t 开始播放整台节目。
   * 所有段用 start(offset, when) 精确拼接到同一音频时钟，段间无 JS 定时器误差。
   */
  start(segments: ShowSegment[], t: number): void {
    this.stopNodes();
    this.startedShowTime = t;
    this.startedCtxTime = this.ctx.currentTime + 0.05;
    let cursorCtx = this.startedCtxTime;
    for (const seg of segments) {
      if (!seg.audioId) continue;
      const buf = this.buffers.get(seg.audioId);
      if (!buf) continue;
      const segEnd = seg.start + seg.duration;
      if (segEnd <= t) continue; // 整段已过
      const offset = Math.max(0, t - seg.start);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.master);
      src.start(cursorCtx, offset);
      this.active.push(src);
      // 下一段的 ctx 起点 = 本段实际播放长度
      cursorCtx += buf.duration - offset;
    }
    this.playing = true;
  }

  stop(): void {
    this.stopNodes();
    this.playing = false;
  }

  setVolume(v: number): void {
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** 当前节目时间（音频硬件时钟） */
  get showTime(): number {
    if (!this.playing) return this.startedShowTime;
    return this.startedShowTime + (this.ctx.currentTime - this.startedCtxTime);
  }

  get currentTime(): number {
    return this.ctx.currentTime;
  }

  private stopNodes(): void {
    for (const s of this.active) {
      try {
        s.stop();
      } catch {
        /* 已停止 */
      }
      s.disconnect();
    }
    this.active = [];
  }

  dispose(): void {
    this.stopNodes();
    void this.ctx.close();
  }
}
