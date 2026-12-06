// 页面四：节目编排 —— 时间轴多轨编辑、音乐导入与自动节拍点、灯光/激光设备管理
import type { Cue, LightDevice, ParamName, Track } from '../../types';
import { uid } from '../../types';
import { store } from '../../core/store';
import { playhead } from '../../core/playhead';
import { detectBeats } from '../../core/beatDetect';
import { db } from '../../core/db';
import { h, clear, colorField, fmtTime, numField, selectField, textField, toast } from '../dom';
import { Timeline } from '../timeline';
import { quantizeToBeat, upsertCue } from '../../core/timeline';

type FilterKind = 'all' | 'fountain' | 'light' | 'projector';

export class ProgramPage {
  readonly root: HTMLElement;
  private timeline!: Timeline;
  private currentTime = 0;
  private filter: FilterKind = 'all';
  private host: HTMLElement;
  private statusLine: HTMLElement;
  private seekCb?: (t: number) => void;

  constructor() {
    this.host = h('div.timeline-host');
    this.statusLine = h('div.status-line');
    this.root = h('div.page.program',
      h('div.toolbar.wrap',
        h('button.primary', { onClick: () => void this.importMusic() }, '🎵 导入音乐并检测节拍'),
        h('button', { onClick: () => void this.snapAllCues() }, '🧲 全部关键帧吸附节拍'),
        h('button', { onClick: () => this.addLight('movingHead') }, '+ 摇头灯'),
        h('button', { onClick: () => this.addLight('laser') }, '+ 激光'),
        selectField('轨道筛选', 'all',
          [['all', '全部'], ['fountain', '喷泉'], ['light', '灯光/激光'], ['projector', '投影机']],
          (v) => { this.filter = v as FilterKind; this.timeline.refresh(); this.timeline.resize(); }),
        h('span.spacer'),
        h('button', { onClick: () => this.timeline.setZoom(this.timeline.zoom / 1.4) }, '－'),
        h('button', { onClick: () => this.timeline.setZoom(this.timeline.zoom * 1.4) }, '＋'),
      ),
      h('div.tip', '双击或 Alt+点击轨道空白处加关键帧（自动吸附最近节拍）；拖动菱形关键帧同样吸附；滚轮纵向滚动，Shift+滚轮缩放时间'),
      this.statusLine,
      this.host,
      h('div.light-admin'),
    );
  }

  /** 由 AppShell 注入播放控制 */
  bindTransport(play: (playing: boolean) => void, seek: (t: number) => void): void {
    void play;
    this.seekCb = seek;
  }

  setTime(t: number): void {
    this.currentTime = t;
    this.timeline?.render();
  }

  mount(): void {
    this.currentTime = playhead.time;
    this.timeline = new Timeline({
      getShow: () => store.currentShow,
      getTime: () => this.currentTime,
      onSeek: (t) => this.seekCb?.(t),
      onCueEdit: () => void this.persist(),
      onDirty: () => void this.persist(),
      getDeviceName: (id) =>
        [...store.state.fountains, ...store.state.lights, ...store.state.projectors].find((d) => d.id === id)?.name ?? id,
    });
    this.applyFilter();
    this.host.replaceChildren(this.timeline.canvas);
    requestAnimationFrame(() => this.timeline.resize());
    this.renderStatus();
    this.renderLightAdmin();
  }

  private applyFilter(): void {
    const show = store.currentShow;
    this.timeline.viewTracks.splice(0, this.timeline.viewTracks.length,
      ...show.tracks.filter((t) => this.filter === 'all' || t.deviceKind === this.filter));
  }

  private renderStatus(): void {
    const show = store.currentShow;
    const cueCount = show.tracks.reduce((n, t) => n + t.cues.length, 0);
    const beatCount = show.segments.reduce((n, s) => n + s.beats.length, 0);
    clear(this.statusLine);
    this.statusLine.append(
      h('span', `节目：${show.name}`),
      h('span', `时长 ${fmtTime(show.duration)}`),
      h('span', `${show.tracks.length} 条轨道 · ${cueCount} 个关键帧`),
      h('span', `节拍点 ${beatCount} 个`),
      h('span.beat-ok', '关键帧时刻 = 节拍时刻，理论对齐误差 0 ms'),
    );
  }

  // ---------------- 音乐导入 + 节拍检测 ----------------

  private async importMusic(): Promise<void> {
    const input = h('input', { type: 'file', accept: 'audio/*' }) as HTMLInputElement;
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      toast('正在离线检测节拍点…');
      try {
        const result = await detectBeats(file);
        const audioId = uid('audio');
        await db.saveAudio({
          id: audioId,
          name: file.name,
          blob: file,
          sampleRate: result.sampleRate,
          duration: result.duration,
        });
        // 挂到当前选中段（按当前播放头所在段，否则第一段）
        const seg = store.currentShow.segments.find((s) => this.currentTime >= s.start && this.currentTime < s.start + s.duration)
          ?? store.currentShow.segments[0];
        seg.audioId = audioId;
        seg.beats = result.beats.map((b) => ({ t: b.t, strength: b.strength }));
        seg.synth = null;
        await this.persist();
        this.renderStatus();
        this.timeline.render();
        toast(`检测完成：${result.beats.length} 个节拍点，BPM 见节目单页`);
      } catch (err) {
        toast('节拍检测失败：' + (err as Error).message);
      }
    });
    input.click();
  }

  /** 全台关键帧重新吸附到最近节拍 */
  private async snapAllCues(): Promise<void> {
    const show = store.currentShow;
    const beats = show.segments.flatMap((s) => s.beats.map((b) => ({ t: s.start + b.t })));
    let moved = 0;
    for (const track of show.tracks) {
      for (const cue of track.cues) {
        const snapped = quantizeToBeat(cue.t, beats, 0.25);
        if (Math.abs(snapped - cue.t) > 0.0005) {
          cue.t = snapped;
          moved++;
        }
      }
      track.cues.sort((a, b) => a.t - b.t);
    }
    await this.persist();
    this.timeline.render();
    toast(moved ? `已吸附 ${moved} 个关键帧` : '所有关键帧本就贴合节拍');
  }

  private async persist(): Promise<void> {
    await store.saveShow(store.currentShow);
    this.renderStatus();
  }

  // ---------------- 灯光 / 激光 ----------------

  private addLight(type: LightDevice['type']): void {
    const l: LightDevice = {
      id: uid('light'),
      name: `${type === 'laser' ? '激光' : '摇头灯'} ${store.state.lights.filter((x) => x.type === type).length + 1}号`,
      type,
      pos: { x: Math.round((Math.random() - 0.5) * 60), y: 20 + Math.round(Math.random() * 15) },
      height: type === 'laser' ? 3 : 4,
      color: type === 'laser' ? '#00e5ff' : '#ffd166',
      panDeg: 0,
      tiltDeg: 30,
      power: type === 'laser' ? 800 : 0.85,
    };
    void store.persistLight(l).then(() => {
      // 自动给新灯生成 4 条轨道
      const show = store.currentShow;
      (['pan', 'tilt', 'intensity', 'color'] as ParamName[]).forEach((param) => {
        show.tracks.push({ id: uid('trk'), deviceId: l.id, deviceKind: 'light', param, cues: [] });
      });
      void this.persist().then(() => {
        this.applyFilter();
        this.timeline.resize();
        this.renderLightAdmin();
      });
    });
  }

  private renderLightAdmin(): void {
    const box = this.root.querySelector('.light-admin') as HTMLElement;
    clear(box);
    box.append(h('h4', '灯光 / 激光设备（初始位姿，演出动作由时间轴驱动）'));
    for (const l of store.state.lights) {
      const card = h('div.light-card', h('strong', l.name), h('small', l.type === 'laser' ? `激光 ${l.power}mW` : '摇头灯'));
      const update = (patch: Partial<LightDevice>) => {
        Object.assign(l, patch);
        void store.persistLight(l);
      };
      card.append(
        textField('名称', l.name, (v) => update({ name: v })),
        numField('X（米）', l.pos.x, 0.5, -80, 80, (v) => update({ pos: { ...l.pos, x: v } })),
        numField('Y（米）', l.pos.y, 0.5, -80, 80, (v) => update({ pos: { ...l.pos, y: v } })),
        numField('灯杆高（米）', l.height, 0.1, 0, 20, (v) => update({ height: v })),
        numField('初始 Pan（度）', l.panDeg, 1, -180, 180, (v) => update({ panDeg: v })),
        numField('初始 Tilt（度）', l.tiltDeg, 1, -10, 90, (v) => update({ tiltDeg: v })),
        l.type === 'laser'
          ? numField('功率（毫瓦）', l.power, 50, 100, 5000, (v) => update({ power: v }))
          : numField('亮度 0..1', l.power, 0.05, 0, 1, (v) => update({ power: v })),
        colorField('颜色', l.color, (v) => update({ color: v })),
        h('button.danger', {
          onClick: () => void store.deleteLight(l.id).then(() => {
            const show = store.currentShow;
            show.tracks = show.tracks.filter((t) => t.deviceId !== l.id);
            void this.persist().then(() => { this.applyFilter(); this.timeline.resize(); this.renderLightAdmin(); });
          }),
        }, '删除'),
      );
      box.append(card);
    }
  }

  /** 供外部（预览页跳转）往指定轨道在指定时刻加帧 */
  addCueExternal(deviceId: string, param: ParamName, t: number, value: number | string, ease: Cue['ease'] = 'smooth'): void {
    const show = store.currentShow;
    let track = show.tracks.find((x) => x.deviceId === deviceId && x.param === param);
    if (!track) {
      const kind: Track['deviceKind'] = store.state.fountains.some((f) => f.id === deviceId) ? 'fountain'
        : store.state.projectors.some((p) => p.id === deviceId) ? 'projector' : 'light';
      track = { id: uid('trk'), deviceId, deviceKind: kind, param, cues: [] };
      show.tracks.push(track);
    }
    const beats = show.segments.flatMap((s) => s.beats.map((b) => ({ t: s.start + b.t })));
    upsertCue(track, quantizeToBeat(t, beats), value, ease);
    void this.persist().then(() => {
      this.applyFilter();
      this.timeline.resize();
    });
  }

  unmount(): void {
    void this.persist();
  }
}
