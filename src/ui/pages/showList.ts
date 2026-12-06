// 页面六：节目单 —— 节目与三段段落信息、节拍点/BPM、导出归档与恢复
import { store } from '../../core/store';
import { db } from '../../core/db';
import { h, clear, fmtSec, fmtTime, toast } from '../dom';

export class ShowListPage {
  readonly root: HTMLElement;
  private body: HTMLElement;

  constructor() {
    this.body = h('div.showlist-body');
    this.root = h('div.page.showlist',
      h('div.toolbar',
        h('button.primary', { onClick: () => this.exportJson() }, '⬇ 导出节目单 JSON'),
        h('button', { onClick: () => this.importJson() }, '⬆ 导入节目单 JSON'),
        h('span.hint', '全部数据本地保存在 IndexedDB，导出文件可用于现场备份/换机迁移'),
      ),
      this.body,
    );
  }

  mount(): void {
    this.render();
  }

  private render(): void {
    clear(this.body);
    for (const show of store.state.shows) {
      const card = h('div.show-card');
      const cueCount = show.tracks.reduce((n, t) => n + t.cues.length, 0);
      const beatCount = show.segments.reduce((n, s) => n + s.beats.length, 0);
      card.append(
        h('div.show-head',
          h('h3', show.name),
          h('span.badge', `总时长 ${fmtSec(show.duration)}`),
          h('span.badge', `${show.segments.length} 段`),
          h('span.badge', `${show.tracks.length} 轨`),
          h('span.badge', `${cueCount} 关键帧`),
          h('span.badge', `${beatCount} 节拍点`),
        ),
      );
      for (const seg of show.segments) {
        const bpm = seg.synth?.bpm ?? estimateBpm(seg.beats.map((b) => b.t));
        const barCount = Math.floor(seg.beats.length / 4);
        card.append(
          h('div.seg-row',
            h('div.seg-main',
              h('strong', seg.name),
              h('span', `开始 ${fmtTime(seg.start)} · 时长 ${fmtSec(seg.duration)}`),
              h('span', `BPM ${bpm} · ${seg.beats.length} 拍 · 约 ${barCount} 小节`),
              h('span', seg.audioId
                ? (seg.synth ? '内置合成音乐' : '外部导入音乐')
                : '无音乐（仅节拍网格）'),
            ),
            h('div.beat-strip', this.beatDots(seg)),
          ),
        );
      }
      card.append(
        h('div.show-actions',
          h('button.danger', { onClick: () => this.deleteShow(show.id) }, '删除该节目'),
        ),
      );
      this.body.append(card);
    }

    // 资源占用
    this.body.append(
      h('div.show-card',
        h('h3', '本地资源（IndexedDB）'),
        h('div.stat', h('span', '投影贴图'), h('strong', `${store.state.images.length} 张`)),
        h('div.stat', h('span', '喷泉设备'), h('strong', `${store.state.fountains.length} 台`)),
        h('div.stat', h('span', '投影机'), h('strong', `${store.state.projectors.length} 台`)),
        h('div.stat', h('span', '灯光/激光'), h('strong', `${store.state.lights.length} 台`)),
      ),
    );
  }

  private beatDots(seg: { beats: { t: number; strength: number }[] }): HTMLElement {
    // 每 16 拍压成一个格子，颜色随强度
    const wrap = h('div.beat-dots');
    const chunk = 16;
    for (let i = 0; i < seg.beats.length; i += chunk) {
      const slice = seg.beats.slice(i, i + chunk);
      const avg = slice.reduce((s, b) => s + b.strength, 0) / slice.length;
      wrap.append(h('span.dot', {
        style: { opacity: String(0.35 + avg * 0.65), title: `${fmtTime(i * (60 / 120))} 附近` },
      }));
    }
    return wrap;
  }

  private async deleteShow(id: string): Promise<void> {
    if (store.state.shows.length <= 1) return toast('至少保留一个节目');
    await store.saveShow(store.currentShow); // 先落盘未保存编辑
    await db.deleteShow(id);
    store.state.shows = store.state.shows.filter((s) => s.id !== id);
    if (store.state.currentShowId === id) store.state.currentShowId = store.state.shows[0].id;
    store.emit();
    this.render();
    toast('节目已删除');
  }

  private async exportJson(): Promise<void> {
    const payload = {
      app: 'water-show-studio',
      version: 1,
      exportedAt: new Date().toISOString(),
      venue: store.state.venue,
      fountains: store.state.fountains,
      projectors: store.state.projectors,
      lights: store.state.lights,
      shows: store.state.shows,
      images: store.state.images,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `水幕秀节目单-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('节目单已导出');
  }

  private importJson(): void {
    const input = h('input', { type: 'file', accept: 'application/json' }) as HTMLInputElement;
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (data.app !== 'water-show-studio') throw new Error('文件格式不匹配');
        if (data.venue) await db.saveVenue(data.venue);
        for (const f of data.fountains ?? []) await db.saveFountain(f);
        for (const p of data.projectors ?? []) await db.saveProjector(p);
        for (const l of data.lights ?? []) await db.saveLight(l);
        for (const s of data.shows ?? []) await db.saveShow(s);
        for (const img of data.images ?? []) await db.saveImage(img);
        toast('导入成功，刷新后生效');
        setTimeout(() => location.reload(), 800);
      } catch (err) {
        toast('导入失败：' + (err as Error).message);
      }
    });
    input.click();
  }
}

/** 由节拍间隔估算 BPM（导入音乐无 synth 参数时用） */
function estimateBpm(times: number[]): number {
  if (times.length < 2) return 0;
  const gaps: number[] = [];
  for (let i = 1; i < Math.min(times.length, 64); i++) gaps.push(times[i] - times[i - 1]);
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  return median > 0 ? Math.round(60 / median) : 0;
}
