// ============================================================
// StudioStore: 当前节目 + IndexedDB 节目列表, 变更订阅/防抖保存
// ============================================================
import type { Show } from '../core/types';
import { db } from '../core/db';
import { createSeedShow, createBlankShow } from '../core/seed';
import { transport } from '../core/transport';

class StudioStore {
  shows: Show[] = [];
  current: Show | null = null;
  ready = false;
  private listeners = new Set<() => void>();
  private saveTimer: number | null = null;

  async init(): Promise<void> {
    let list = await db.listShows();
    if (list.length === 0) {
      const seed = createSeedShow();
      await db.putShow(seed);
      list = [seed];
    }
    this.shows = list;
    // 优先打开内置测试节目, 否则最近更新的
    this.current = list.find((s) => s.builtin) ?? list[0];
    transport.setShow(this.current);
    this.ready = true;
    this.emit();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(): void {
    this.listeners.forEach((f) => f());
  }

  /** 数据被页面修改后调用: 立即通知 UI, 防抖落盘 */
  commit(): void {
    this.emit();
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => { void this.saveNow(); }, 600);
  }

  async saveNow(): Promise<void> {
    if (!this.current) return;
    this.current.updatedAt = Date.now();
    await db.putShow(this.current);
    this.shows = await db.listShows();
  }

  async open(id: string): Promise<void> {
    const s = await db.getShow(id);
    if (!s) return;
    await this.saveNow().catch(() => undefined);
    this.current = s;
    transport.setShow(s);
    transport.stop();
    this.emit();
  }

  async createBlank(title: string): Promise<Show> {
    const s = createBlankShow(title || '未命名节目');
    await db.putShow(s);
    this.shows = await db.listShows();
    this.current = s;
    transport.setShow(s);
    transport.stop();
    this.emit();
    return s;
  }

  async duplicate(id: string): Promise<Show | null> {
    const src = await db.getShow(id);
    if (!src) return null;
    const copy: Show = JSON.parse(JSON.stringify(src));
    copy.id = `show_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    copy.title = `${src.title} · 副本`;
    copy.builtin = false;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    await db.putShow(copy);
    this.shows = await db.listShows();
    return copy;
  }

  async remove(id: string): Promise<void> {
    await db.deleteShow(id);
    this.shows = await db.listShows();
    if (this.current?.id === id) {
      this.current = this.shows[0] ?? null;
      if (this.current) transport.setShow(this.current);
    }
    this.emit();
  }

  async ingestImported(s: Show): Promise<void> {
    await db.putShow(s);
    this.shows = await db.listShows();
    this.current = s;
    transport.setShow(s);
    transport.stop();
    this.emit();
  }
}

export const store = new StudioStore();
