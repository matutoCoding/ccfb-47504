// 应用外壳：六页导航 + 页面生命周期 + 编排页/预演页时间联动
import { store } from '../core/store';
import { playhead } from '../core/playhead';
import { h, mount } from './dom';
import { VenuePage } from './pages/venue';
import { FountainPage } from './pages/fountain';
import { ProjectorPage } from './pages/projector';
import { ProgramPage } from './pages/program';
import { PreviewPage } from './pages/preview';
import { ShowListPage } from './pages/showList';

type PageKey = 'venue' | 'fountain' | 'projector' | 'program' | 'preview' | 'showlist';

const NAV: [PageKey, string, string][] = [
  ['venue', '湖面场地', '🏞'],
  ['fountain', '喷泉设备', '⛲'],
  ['projector', '投影机', '📽'],
  ['program', '节目编排', '🎼'],
  ['preview', '预演', '🎬'],
  ['showlist', '节目单', '📋'],
];

interface PageLike {
  root: HTMLElement;
  mount(): void | Promise<void>;
  unmount?(): void;
}

export class AppShell {
  private current: PageKey | null = null;
  private pages = new Map<PageKey, PageLike>();
  private content: HTMLElement;
  private navEl: HTMLElement;
  private perfEl: HTMLElement;

  constructor(host: HTMLElement) {
    this.content = h('div.content');
    this.navEl = h('nav.side-nav');
    this.perfEl = h('div.perf-hud', 'FPS -- · 粒子 200000');
    host.append(
      h('div.app-frame',
        h('aside',
          h('div.brand', h('h1', '水幕光影'), h('small', '夜游编排台 · WebGPU')),
          this.navEl,
          h('div.nav-footer', this.perfEl),
        ),
        this.content,
      ),
    );
  }

  start(): void {
    this.renderNav();
    this.go('venue');
    // 全局 FPS/粒子读数
    store.subscribe((s) => {
      this.perfEl.textContent = `FPS ${s.fps || '--'} · 粒子 ${s.particleCount.toLocaleString()}`;
      this.perfEl.classList.toggle('low', s.fps > 0 && s.fps < 30);
    });
  }

  private renderNav(): void {
    mount(this.navEl, h('div.nav-list',
      ...NAV.map(([key, label, icon]) =>
        h('button.nav-item', {
          'data-key': key,
          onClick: () => this.go(key),
        }, h('span.icon', icon), h('span', label))),
    ));
  }

  private async go(key: PageKey): Promise<void> {
    if (key === this.current) return;
    const old = this.current ? this.pages.get(this.current) : null;
    old?.unmount?.();
    if (!this.pages.has(key)) this.pages.set(key, this.create(key));
    const page = this.pages.get(key)!;
    this.current = key;
    this.navEl.querySelectorAll('.nav-item').forEach((b) =>
      b.classList.toggle('active', (b as HTMLElement).dataset.key === key));
    mount(this.content, page.root);
    await page.mount();
  }

  private create(key: PageKey): PageLike {
    switch (key) {
      case 'venue': return new VenuePage();
      case 'fountain': return new FountainPage();
      case 'projector': return new ProjectorPage();
      case 'program': {
        const p = new ProgramPage();
        // 编排页 seek 同步到共享播放头，切到预演页即从该时刻起播
        p.bindTransport(
          () => {
            playhead.wantsPlay = true;
            void this.go('preview');
          },
          (t) => { playhead.time = t; },
        );
        return p;
      }
      case 'preview': return new PreviewPage();
      case 'showlist': return new ShowListPage();
    }
  }
}
