// ============================================================
// 页面 6: 节目单 —— IndexedDB 节目库
//  内置三段五分钟测试节目; 支持新建 / 打开 / 复制 / 导出 JSON / 导入 / 删除
// ============================================================
import { h, btn, toast, confirmDialog, modal } from '../dom';
import { store } from '../store';
import { exportShowJSON, importShowJSON } from '../../core/db';
import { formatClock, type Show } from '../../core/types';

export function mountPlaylist(host: HTMLElement): () => void {
  const grid = h('div', { class: 'pl-grid' });
  const head = h('div', { class: 'pl-head' }, [
    h('div', null, [
      h('h2', { style: { margin: '0 0 4px', fontSize: '20px' } }, ['节目单 / 本地节目库']),
      h('div', { style: { color: 'var(--txt-dim)', fontSize: '12.5px' } }, ['所有节目（场地、设备、时间轴、节拍）均保存在浏览器 IndexedDB，刷新不丢失']),
    ]),
    h('span', { style: { flex: 1 } }),
    btn('＋ 新建节目', () => newShowDialog(), { primary: true }),
    btn('导入 JSON', () => fileInput.click(), { ghost: true }),
  ]);
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } }) as HTMLInputElement;
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      const s = await importShowJSON(f);
      await store.ingestImported(s);
      toast(`已导入节目「${s.title}」`, 'ok');
      window.location.hash = '#/venue';
    } catch (e) {
      toast(`导入失败: ${String(e)}`, 'err');
    } finally {
      fileInput.value = '';
    }
  });

  const root = h('div', { class: 'page active pl-page' }, [head, fileInput, grid]);
  host.append(root);

  function newShowDialog(): void {
    const input = h('input', { class: 'text-input', placeholder: '例如: 元宵灯会水幕秀', value: '' }) as HTMLInputElement;
    modal({
      title: '新建节目',
      body: h('div', null, [
        h('p', { style: { color: 'var(--txt-dim)', margin: '0 0 10px', lineHeight: 1.7 } }, ['将创建含标准三段节拍网格（各 5 分钟）与示例场地的空白节目，设备与片段可自行编排。']),
        input,
      ]),
      actions: [
        { label: '取消' },
        {
          label: '创建并进入场地', primary: true,
          onClick: async (close) => {
            const title = input.value.trim() || `未命名节目 ${new Date().toLocaleString()}`;
            const s = await store.createBlank(title);
            close();
            toast(`已创建「${s.title}」`, 'ok');
            window.location.hash = '#/venue';
          },
        },
      ],
    });
    setTimeout(() => input.focus(), 50);
  }

  function openShow(s: Show, route: string): void {
    void store.open(s.id).then(() => {
      window.location.hash = `#/${route}`;
    });
  }

  function render(): void {
    grid.replaceChildren();
    const shows = store.shows;
    if (!shows.length) {
      grid.append(h('div', { class: 'empty-hint', style: { gridColumn: '1/-1' } }, ['节目库为空，点击右上角「新建节目」开始。']));
      return;
    }
    for (const s of shows) grid.append(card(s));
  }

  function card(s: Show): HTMLElement {
    const updated = new Date(s.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const acts = s.music.sections.length ? s.music.sections : [];
    return h('div', { class: `show-card ${s.builtin ? 'builtin' : ''}` }, [
      s.builtin ? h('span', { class: 'tag accent builtin-flag' }, ['★ 测试节目']) : null,
      h('div', { class: 'show-title' }, [s.title]),
      h('div', { class: 'show-desc' }, [s.description || '暂无描述']),
      h('div', { class: 'act-list' }, acts.map((a, i) =>
        h('div', { class: 'act-row' }, [
          h('span', null, [`${i + 1}. ${a.name.replace(/^第.幕 · /, '')}`]),
          h('span', { class: 'tag' }, [`${a.bpm} BPM`]),
          h('span', { class: 'act-dur' }, ['5:00']),
        ]))),
      h('div', { class: 'show-stats' }, [
        h('span', null, [`🎚 片段 ${s.clips.length}`]),
        h('span', null, [`⛲ 喷头 ${s.fountains.length}`]),
        h('span', null, [`📽 投影机 ${s.projectors.length}`]),
        h('span', null, [`💡 灯光激光 ${s.lights.length}`]),
        h('span', null, [`🎵 节拍 ${s.music.beatMap.beats.length}`]),
        h('span', null, [`⏱ ${formatClock(s.duration)}`]),
      ]),
      h('div', { class: 'show-stats' }, [h('span', null, [`更新于 ${updated}`])]),
      h('div', { class: 'show-card-actions' }, [
        btn('▶ 预演', () => openShow(s, 'rehearsal'), { small: true, primary: true }),
        btn('编排', () => openShow(s, 'timeline'), { small: true }),
        btn('场地', () => openShow(s, 'venue'), { small: true, ghost: true }),
        btn('复制', () => void store.duplicate(s.id).then((c) => { if (c) { render(); toast('已复制节目', 'ok'); } }), { small: true, ghost: true }),
        btn('导出', () => exportShowJSON(s), { small: true, ghost: true }),
        btn('删除', () => confirmDialog('删除节目？', `将从 IndexedDB 永久删除「${s.title}」及其全部编排（导入的音乐资源请在浏览器站点数据中清理）。`, () => {
          void store.remove(s.id).then(() => { render(); toast('节目已删除'); });
        }), { small: true, danger: true }),
      ]),
    ]);
  }

  const off = store.subscribe(render);
  render();

  return () => { off(); };
}
