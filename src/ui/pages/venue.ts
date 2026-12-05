// ============================================================
// 页面 1: 湖面场地 —— 岸线录入 / 观众席区域与机位 / 水幕线
// ============================================================
import { h, btn, sliderField, textField, toast, confirmDialog } from '../dom';
import { store } from '../store';
import { SiteMap, type MapTool, type MapSelection } from '../mapview';
import { defaultVenue } from '../../core/seed';
import type { Viewpoint } from '../../core/types';

export function mountVenue(host: HTMLElement): () => void {
  const show = store.current!;
  const venue = show.venue;
  let map: SiteMap;
  let sel: MapSelection | null = null;

  const hint = h('div', { class: 'map-hint' }, ['选择工具后在地图上操作；拖动顶点/标记可调整位置']);
  const canvas = h('canvas', { class: 'map-canvas' });

  const toolBtn = (id: MapTool, label: string, title: string) =>
    btn(label, () => { map.tool = id; syncTools(); hint.textContent = TOOL_HINT[id]; }, { small: true, ghost: true, title });
  const tools: { id: MapTool; el: HTMLButtonElement }[] = [];
  const mkTool = (id: MapTool, label: string, title: string) => {
    const b = toolBtn(id, label, title);
    tools.push({ id, el: b });
    return b;
  };
  const syncTools = () => tools.forEach((t) => t.el.classList.toggle('btn-primary', map.tool === t.id));
  const TOOL_HINT: Record<MapTool, string> = {
    select: '选择模式：拖动岸线顶点 / 观众区顶点 / 水幕端点 / 机位标记',
    'shore-add': '岸线加点：在地图上点击，沿湖岸顺序追加顶点（可连续点击）',
    'audience-rect': '观众区绘制：在地图上按住左键拖出矩形观众区',
    'viewpoint-add': '机位添加：点击地图放置一个观众席视角机位',
    'add-direct': '', 'add-swing': '', 'add-mist': '', 'add-curtain': '',
  };

  const toolbar = h('div', { class: 'map-toolbar' }, [
    mkTool('select', '↖ 选择/拖动', '选择与拖动'),
    mkTool('shore-add', '＋ 岸线点', '录入岸线'),
    mkTool('audience-rect', '▭ 观众区', '绘制观众席区域'),
    mkTool('viewpoint-add', '● 加机位', '添加观众席视角'),
    btn('撤销岸线点', () => {
      if (venue.shore.length > 3) { venue.shore.pop(); store.commit(); renderSide(); map.redraw(); toast('已删除最后一个岸线点'); }
      else toast('岸线至少保留 3 个点', 'err');
    }, { small: true, ghost: true }),
  ]);

  const mapWrap = h('div', { class: 'map-wrap' }, [canvas, toolbar, hint]);

  const sideBody = h('div', { class: 'panel-body' });
  const side = h('aside', { class: 'panel', style: { width: '330px', flex: '0 0 330px' } }, [
    h('div', { class: 'panel-head' }, ['场地档案', h('span', { class: 'spacer' }),
      h('span', { class: 'tag accent' }, [`岸线 ${venue.shore.length} 点`])]),
    sideBody,
    h('div', { class: 'panel-foot' }, [
      btn('恢复示例场地', () => confirmDialog('恢复示例场地？', '将用内置古镇湖岸线、观众区与 6 个机位覆盖当前场地（设备不受影响）。', () => {
        const d = defaultVenue();
        venue.shore = d.shore; venue.audienceZones = d.audienceZones; venue.viewpoints = d.viewpoints;
        venue.curtainA = d.curtainA; venue.curtainB = d.curtainB; venue.curtainTopY = d.curtainTopY;
        sel = null; map.selected = null; map.resize(); renderSide(); store.commit(); toast('已恢复示例场地', 'ok');
      }, false), { small: true, ghost: true }),
    ]),
  ]);

  const root = h('div', { class: 'page active' }, [h('div', { class: 'page-body' }, [mapWrap, side])]);
  host.append(root);

  map = new SiteMap(canvas, show);
  map.onSelect = (s) => { sel = s; renderSide(); };
  map.onChange = () => { store.commit(); renderSide(); syncTools(); };
  map.start();
  syncTools();

  // ---------------- 侧栏 ----------------
  function renderSide(): void {
    sideBody.replaceChildren();
    sideBody.append(
      textField('场地名称', venue.name, (v) => { venue.name = v; store.commit(); }),
      sliderField({
        label: '水幕顶高', value: venue.curtainTopY, min: 8, max: 22, step: 0.5, unit: 'm',
        onChange: (v) => { venue.curtainTopY = v; store.commit(); },
      }).row,
      h('div', { class: 'kv-grid', style: { marginBottom: '12px' } }, [
        h('span', { class: 'k' }, ['湖中心 X/Z']), h('span', { class: 'v' }, [`${venue.lakeCenter.x.toFixed(1)} / ${venue.lakeCenter.z.toFixed(1)} m`]),
        h('span', { class: 'k' }, ['水幕宽度']), h('span', { class: 'v' }, [`${Math.hypot(venue.curtainB.x - venue.curtainA.x, venue.curtainB.z - venue.curtainA.z).toFixed(1)} m`]),
        h('span', { class: 'k' }, ['观众区 / 机位']), h('span', { class: 'v' }, [`${venue.audienceZones.length} 区 / ${venue.viewpoints.length} 视点`]),
      ]),
    );

    // 选中对象编辑
    if (sel) {
      const editor = h('div', { class: 'music-card', style: { marginBottom: '12px', borderColor: 'rgba(70,200,255,0.4)' } });
      if (sel.kind === 'viewpoint') {
        const vp = venue.viewpoints.find((p) => p.id === sel!.id) as Viewpoint | undefined;
        if (vp) {
          editor.append(
            h('div', { class: 'section-title', style: { marginTop: 0 } }, ['选中机位']),
            textField('机位名称', vp.name, (v) => { vp.name = v; store.commit(); }),
            coordEdit(vp.x, vp.z, (x, z) => { vp.x = x; vp.z = z; store.commit(); }),
            h('div', { class: 'pill-row' }, [
              btn('删除机位', () => confirmDialog('删除机位？', `删除「${vp.name}」？时间轴中引用它的机位片段将失效（可重新选择）。`, () => {
                venue.viewpoints = venue.viewpoints.filter((p) => p.id !== vp.id);
                sel = null; map.selected = null; renderSide(); store.commit(); toast('机位已删除');
              }), { small: true, danger: true }),
            ]),
          );
        }
      } else if (sel.kind === 'shore') {
        const i = Number(sel.id);
        const p = venue.shore[i];
        if (p) {
          editor.append(
            h('div', { class: 'section-title', style: { marginTop: 0 } }, [`岸线顶点 #${i + 1}`]),
            coordEdit(p.x, p.z, (x, z) => { p.x = x; p.z = z; store.commit(); }),
            btn('删除该顶点', () => { venue.shore.splice(i, 1); sel = null; map.selected = null; renderSide(); store.commit(); }, { small: true, danger: true }),
          );
        }
      } else if (sel.kind === 'audience') {
        const az = venue.audienceZones.find((z) => z.id === sel!.id);
        if (az) {
          editor.append(
            h('div', { class: 'section-title', style: { marginTop: 0 } }, ['观众区']),
            textField('区域名称', az.name, (v) => { az.name = v; store.commit(); }),
            h('div', { class: 'beat-stat' }, [h('span', null, ['顶点数']), h('b', null, [String(az.polygon.length)])]),
            btn('删除观众区', () => { venue.audienceZones = venue.audienceZones.filter((z) => z.id !== az.id); sel = null; map.selected = null; renderSide(); store.commit(); }, { small: true, danger: true }),
          );
        }
      } else if (sel.kind === 'curtain') {
        editor.append(
          h('div', { class: 'section-title', style: { marginTop: 0 } }, ['水幕线端点']),
          h('p', { style: { color: 'var(--txt-dim)', fontSize: '12px', lineHeight: 1.7, margin: '0 0 8px' } },
            ['在地图上直接拖动青色方块调整水幕起止位置；水幕投影映射与粒子幕面均以此线为准。']),
          sliderField({ label: '水幕顶高', value: venue.curtainTopY, min: 8, max: 22, step: 0.5, unit: 'm', onChange: (v) => { venue.curtainTopY = v; store.commit(); } }).row,
        );
      }
      sideBody.append(editor);
    }

    // 观众区列表
    sideBody.append(h('div', { class: 'section-title' }, ['观众席区域']));
    const zoneList = h('div', { class: 'device-list' });
    venue.audienceZones.forEach((az) => {
      zoneList.append(h('div', {
        class: `device-item ${sel?.kind === 'audience' && sel.id === az.id ? 'selected' : ''}`,
        onClick: () => { sel = { kind: 'audience', id: az.id }; map.selected = sel; renderSide(); },
      }, [
        h('span', { class: 'device-dot', style: { color: '#ffd27a', background: '#ffd27a' } }),
        h('span', { class: 'device-name' }, [az.name]),
        h('span', { class: 'device-meta' }, [`${az.polygon.length} 点`]),
      ]));
    });
    sideBody.append(zoneList);

    // 机位列表
    sideBody.append(h('div', { class: 'section-title' }, ['观众席视角机位（预演镜头）']));
    const vpList = h('div', { class: 'device-list' });
    venue.viewpoints.forEach((vp) => {
      vpList.append(h('div', {
        class: `device-item ${sel?.kind === 'viewpoint' && sel.id === vp.id ? 'selected' : ''}`,
        onClick: () => { sel = { kind: 'viewpoint', id: vp.id }; map.selected = sel; renderSide(); },
      }, [
        h('span', { class: 'device-dot', style: { color: '#8affc1', background: '#8affc1' } }),
        h('span', { class: 'device-name' }, [vp.name]),
        h('span', { class: 'device-meta' }, [`${vp.x.toFixed(0)},${vp.z.toFixed(0)}`]),
      ]));
    });
    sideBody.append(vpList);
  }

  function coordEdit(x: number, z: number, apply: (x: number, z: number) => void): HTMLElement {
    const xIn = h('input', { class: 'text-input num', type: 'number', step: 0.5, value: x.toFixed(1) }) as HTMLInputElement;
    const zIn = h('input', { class: 'text-input num', type: 'number', step: 0.5, value: z.toFixed(1) }) as HTMLInputElement;
    const commit = () => {
      const nx = Number(xIn.value), nz = Number(zIn.value);
      if (isFinite(nx) && isFinite(nz)) apply(nx, nz);
    };
    xIn.addEventListener('change', commit); zIn.addEventListener('change', commit);
    return h('div', { style: { display: 'flex', gap: '8px', marginBottom: '10px' } }, [
      h('label', { style: { flex: 1, fontSize: '12px', color: 'var(--txt-dim)' } }, ['X (东) m', xIn]),
      h('label', { style: { flex: 1, fontSize: '12px', color: 'var(--txt-dim)' } }, ['Z (南) m', zIn]),
    ]);
  }

  renderSide();

  const onResize = () => map.resize();
  window.addEventListener('resize', onResize);

  return () => {
    window.removeEventListener('resize', onResize);
    map.destroy();
  };
}
