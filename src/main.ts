// ============================================================
// 水幕光影编排工作室 —— 应用入口 / 哈希路由 / 顶栏
// ============================================================
import './styles.css';
import { h, ICONS, toast } from './ui/dom';
import { store } from './ui/store';
import { transport } from './core/transport';
import { mountVenue } from './ui/pages/venue';
import { mountFountain } from './ui/pages/fountain';
import { mountProjector } from './ui/pages/projector';
import { mountTimeline } from './ui/pages/timeline';
import { mountRehearsal } from './ui/pages/rehearsal';
import { mountPlaylist } from './ui/pages/playlist';
import { rehearsalRegistry } from './ui/registry';

type RouteId = 'venue' | 'fountain' | 'projector' | 'timeline' | 'rehearsal' | 'playlist';

const NAV: { id: RouteId; label: string; icon: string; hint: string }[] = [
  { id: 'venue', label: '湖面场地', icon: ICONS.venue, hint: '录岸线与观众席' },
  { id: 'fountain', label: '喷泉设备', icon: ICONS.fountain, hint: '四类喷头布置' },
  { id: 'projector', label: '投影机', icon: ICONS.projector, hint: '亮度/镜头/角度' },
  { id: 'timeline', label: '节目编排', icon: ICONS.timeline, hint: '时间轴与节拍' },
  { id: 'rehearsal', label: '预演', icon: ICONS.preview, hint: 'WebGPU 实时预演' },
  { id: 'playlist', label: '节目单', icon: ICONS.playlist, hint: 'IndexedDB 节目库' },
];

const host = h('main', { id: 'page-host' });
let cleanup: (() => void) | null = null;
let currentRoute: RouteId = 'venue';

const showTitleEl = h('span', { class: 'save-state', id: 'current-show-title' }, ['']);
const gpuBadge = h('div', { class: 'gpu-badge', id: 'gpu-badge' }, [
  h('span', { class: 'gpu-dot', id: 'gpu-dot' }),
  h('span', { id: 'gpu-badge-text' }, ['检测 WebGPU…']),
]);

function renderShell(): void {
  const nav = h('nav', { class: 'nav' }, NAV.map((n) =>
    h('button', {
      class: 'nav-item', 'data-route': n.id, title: n.hint,
      onClick: () => { window.location.hash = `#/${n.id}`; },
    }, [h('span', { html: n.icon }), h('span', null, [n.label])])));

  const topbar = h('header', { class: 'topbar' }, [
    h('div', { class: 'brand' }, [
      h('div', { class: 'brand-logo', html: ICONS.preview }),
      h('div', null, [
        h('div', { class: 'brand-title' }, ['水幕光影编排工作室']),
        h('div', { class: 'brand-sub' }, ['WATER CURTAIN · LIGHT · SHOW STUDIO']),
      ]),
    ]),
    nav,
    h('div', { class: 'topbar-right' }, [
      showTitleEl,
      gpuBadge,
      h('button', {
        class: 'btn btn-sm btn-ghost', title: '立即保存到 IndexedDB',
        onClick: async () => {
          await store.saveNow();
          toast('节目已保存到本地 IndexedDB', 'ok');
        },
      }, ['💾 保存']),
    ]),
  ]);

  const app = document.getElementById('app')!;
  app.append(topbar, host);
}

function syncNav(): void {
  document.querySelectorAll<HTMLElement>('.nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.route === currentRoute);
  });
}

function parseRoute(): RouteId {
  const r = (window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'venue') as RouteId;
  return NAV.some((n) => n.id === r) ? r : 'venue';
}

function navigate(route: RouteId): void {
  currentRoute = route;
  syncNav();
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  host.replaceChildren();
  const mount = {
    venue: mountVenue, fountain: mountFountain, projector: mountProjector,
    timeline: mountTimeline, rehearsal: mountRehearsal, playlist: mountPlaylist,
  }[route];
  cleanup = mount(host) ?? null;
  // 滚动到顶
  host.scrollTop = 0;
}

function updateShowTitle(): void {
  if (store.current) showTitleEl.textContent = `当前节目: ${store.current.title}`;
}

async function boot(): Promise<void> {
  renderShell();
  store.subscribe(updateShowTitle);
  await store.init();
  updateShowTitle();

  // WebGPU 能力徽标
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        gpuBadge.querySelector('#gpu-dot')?.classList.add('ok');
        let name = 'WebGPU 可用';
        const info = (adapter as unknown as { info?: { description?: string; device?: string; vendor?: string } }).info;
        if (info) name = `WebGPU · ${info.description || info.device || info.vendor || 'GPU'}`;
        (gpuBadge.querySelector('#gpu-badge-text') as HTMLElement).textContent = name.length > 42 ? name.slice(0, 42) + '…' : name;
      } else {
        gpuBadge.querySelector('#gpu-dot')?.classList.add('err');
        (gpuBadge.querySelector('#gpu-badge-text') as HTMLElement).textContent = 'WebGPU 适配器不可用(将用 Canvas2D 兼容)';
      }
    } catch {
      gpuBadge.querySelector('#gpu-dot')?.classList.add('err');
      (gpuBadge.querySelector('#gpu-badge-text') as HTMLElement).textContent = 'WebGPU 初始化失败';
    }
  } else {
    gpuBadge.querySelector('#gpu-dot')?.classList.add('err');
    (gpuBadge.querySelector('#gpu-badge-text') as HTMLElement).textContent = '浏览器不支持 WebGPU(将用 Canvas2D 兼容)';
  }

  window.addEventListener('hashchange', () => navigate(parseRoute()));
  if (!window.location.hash) window.location.hash = '#/venue';
  navigate(parseRoute());

  // 全局快捷键: 空格播放/暂停, Ctrl+S 保存
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement)?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void store.saveNow().then(() => toast('已保存', 'ok'));
    } else if (e.code === 'Space' && !typing) {
      e.preventDefault();
      void transport.toggle();
    }
  });

  // 调试/自动化冒烟钩子
  (window as unknown as { __WC__: unknown }).__WC__ = {
    store, transport,
    get rehearsalApi(): unknown { return rehearsalRegistry.current; },
  };
}

boot().catch((e) => {
  console.error('启动失败', e);
  document.getElementById('app')!.innerHTML =
    `<div style="padding:40px;color:#ff8fa0;font-family:sans-serif">应用启动失败: ${String(e)}</div>`;
});
