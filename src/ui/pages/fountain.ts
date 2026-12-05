// ============================================================
// 页面 2: 喷泉设备 —— 直流 / 摇摆 / 雾化 / 水幕 喷头布置与参数
// ============================================================
import { h, btn, sliderField, selectField, textField, toast, confirmDialog } from '../dom';
import { store } from '../store';
import { SiteMap, type MapTool, type MapSelection } from '../mapview';
import { FOUNTAIN_TYPE_LABEL, type FountainDevice, type FountainType } from '../../core/types';

const GROUPS: { value: string; label: string }[] = [
  { value: 'fg_direct', label: '直流主喷组' },
  { value: 'fg_swing', label: '摇摆组' },
  { value: 'fg_mist', label: '雾化组' },
  { value: 'fg_curtain', label: '水幕组' },
];
const COLORS = ['#bfe9ff', '#7fd4ff', '#eaf7ff', '#9fc4ff', '#ffd27a', '#ff6b6b', '#c79bff', '#8affc1', '#e8fbff'];

export function mountFountain(host: HTMLElement): () => void {
  const show = store.current!;
  let map: SiteMap;
  let sel: MapSelection | null = null;

  const canvas = h('canvas', { class: 'map-canvas' });
  const hint = h('div', { class: 'map-hint' }, ['选择喷头类型后在地图点击放置；拖动可移动；右侧编辑参数']);

  const toolDefs: { id: MapTool; label: string; color: string }[] = [
    { id: 'select', label: '↖ 选择', color: '' },
    { id: 'add-direct', label: '直流喷头', color: '#56c8ff' },
    { id: 'add-swing', label: '摇摆喷头', color: '#7aa2ff' },
    { id: 'add-mist', label: '雾化喷头', color: '#9fe8ff' },
    { id: 'add-curtain', label: '水幕喷头', color: '#39e0c8' },
  ];
  const toolBtns: { id: MapTool; el: HTMLButtonElement }[] = [];
  const toolbar = h('div', { class: 'map-toolbar' }, toolDefs.map((td) => {
    const b = btn(td.label, () => { map.tool = td.id; syncTools(); hint.textContent = td.id === 'select' ? '选择模式：点击/拖动喷头' : `在地图上点击放置「${FOUNTAIN_TYPE_LABEL[td.id.slice(4) as FountainType] ?? td.label}」`; }, { small: true, ghost: true });
    if (td.color) b.style.borderColor = td.color + '66';
    toolBtns.push({ id: td.id, el: b });
    return b;
  }));
  const syncTools = () => toolBtns.forEach((t) => t.el.classList.toggle('btn-primary', map.tool === t.id));

  const mapWrap = h('div', { class: 'map-wrap' }, [canvas, toolbar, hint]);
  const sideBody = h('div', { class: 'panel-body' });
  const countByType = (t: FountainType) => show.fountains.filter((f) => f.type === t).length;
  const side = h('aside', { class: 'panel', style: { width: '340px', flex: '0 0 340px' } }, [
    h('div', { class: 'panel-head' }, ['喷泉设备', h('span', { class: 'spacer' }),
      h('span', { class: 'tag accent' }, [`共 ${show.fountains.length} 个`])]),
    sideBody,
  ]);
  const root = h('div', { class: 'page active' }, [h('div', { class: 'page-body' }, [mapWrap, side])]);
  host.append(root);

  map = new SiteMap(canvas, show);
  map.onSelect = (s) => { sel = s; renderSide(); };
  map.onChange = () => { store.commit(); renderList(); };
  map.start();
  syncTools();

  function selectedDevice(): FountainDevice | undefined {
    return sel?.kind === 'fountain' ? show.fountains.find((f) => f.id === sel!.id) : undefined;
  }

  function renderSide(): void {
    sideBody.replaceChildren();
    // 类型统计 + 快速添加
    const stats = h('div', { class: 'pill-row', style: { marginBottom: '12px' } },
      (Object.keys(FOUNTAIN_TYPE_LABEL) as FountainType[]).map((t) =>
        h('span', { class: 'tag', style: { borderColor: typeColor(t) + '66', color: typeColor(t) } },
          [`${FOUNTAIN_TYPE_LABEL[t]} ${countByType(t)}`])));
    sideBody.append(stats);

    const dev = selectedDevice();
    if (dev) sideBody.append(renderEditor(dev));
    sideBody.append(h('div', { class: 'section-title' }, ['设备列表（点击选中）']));
    renderList();
  }

  function renderList(): void {
    let listEl = sideBody.querySelector<HTMLElement>('.device-list-all');
    if (!listEl) {
      listEl = h('div', { class: 'device-list device-list-all' });
      sideBody.append(listEl);
    }
    listEl.replaceChildren();
    const order: FountainType[] = ['curtain', 'direct', 'swing', 'mist'];
    for (const t of order) {
      const devs = show.fountains.filter((f) => f.type === t);
      if (!devs.length) continue;
      listEl.append(h('div', { class: 'section-title', style: { margin: '8px 0 6px', color: typeColor(t) } }, [FOUNTAIN_TYPE_LABEL[t]]));
      for (const f of devs) {
        listEl.append(h('div', {
          class: `device-item ${sel?.kind === 'fountain' && sel.id === f.id ? 'selected' : ''}`,
          onClick: () => { sel = { kind: 'fountain', id: f.id }; map.selected = sel; renderSide(); },
        }, [
          h('span', { class: 'device-dot', style: { color: f.color, background: f.color } }),
          h('span', { class: 'device-name' }, [f.name]),
          h('span', { class: 'device-meta' }, [`H${f.maxHeight.toFixed(0)}m`]),
          h('button', {
            class: 'mini-btn', title: '删除',
            onClick: (e: Event) => {
              e.stopPropagation();
              confirmDialog('删除喷头？', `删除「${f.name}」？时间轴中针对该设备的片段将不再生效（编组片段不受影响）。`, () => {
                show.fountains = show.fountains.filter((x) => x.id !== f.id);
                if (sel?.id === f.id) { sel = null; map.selected = null; }
                store.commit(); renderSide(); map.redraw(); toast('喷头已删除');
              });
            },
          }, ['✕']),
        ]));
      }
    }
    if (!show.fountains.length) listEl.append(h('div', { class: 'empty-hint' }, ['还没有喷头。使用地图左上角工具在湖面布置。']));
  }

  function renderEditor(f: FountainDevice): HTMLElement {
    const card = h('div', { class: 'music-card', style: { borderColor: 'rgba(70,200,255,0.4)', marginBottom: '12px' } });
    card.append(
      h('div', { class: 'section-title', style: { marginTop: 0, color: typeColor(f.type) } }, [`${FOUNTAIN_TYPE_LABEL[f.type]} · 参数`]),
      textField('名称', f.name, (v) => { f.name = v; store.commit(); renderList(); }),
      h('div', { style: { display: 'flex', gap: '8px' } }, [
        numField('X 坐标', f.x, (v) => { f.x = v; store.commit(); }),
        numField('Z 坐标', f.z, (v) => { f.z = v; store.commit(); }),
        numField('安装高度', f.y, (v) => { f.y = v; store.commit(); }, 'm'),
      ]),
      sliderField({ label: '朝向 yaw', value: f.yaw, min: -Math.PI, max: Math.PI, step: 0.01, format: (v) => `${Math.round(v * 180 / Math.PI)}°`, onChange: (v) => { f.yaw = v; store.commit(); } }).row,
      sliderField({ label: '最大水柱高度', value: f.maxHeight, min: 0.5, max: 20, step: 0.1, unit: 'm', onChange: (v) => { f.maxHeight = v; store.commit(); } }).row,
      sliderField({ label: '水平射程', value: f.reach, min: 0.5, max: 12, step: 0.1, unit: 'm', onChange: (v) => { f.reach = v; store.commit(); } }).row,
      sliderField({ label: '基础流量', value: f.flow, min: 0.1, max: 1, step: 0.01, onChange: (v) => { f.flow = v; store.commit(); } }).row,
    );
    if (f.type === 'swing') {
      card.append(
        sliderField({ label: '摇摆幅度', value: f.swingAmp, min: 0, max: 1.4, step: 0.01, format: (v) => `${Math.round(v * 180 / Math.PI)}°`, onChange: (v) => { f.swingAmp = v; store.commit(); } }).row,
        sliderField({ label: '摇摆频率', value: f.swingFreq, min: 0.05, max: 1.2, step: 0.01, unit: 'Hz', onChange: (v) => { f.swingFreq = v; store.commit(); } }).row,
      );
    }
    if (f.type === 'curtain') {
      card.append(h('p', { style: { fontSize: '11.5px', color: 'var(--txt-faint)', lineHeight: 1.6, margin: '0 0 8px' } },
        ['水幕喷头粒子从顶管高度落下并承载投影映射；位置请沿水幕线均匀布置。']));
    }
    card.append(selectField('时间轴编组', GROUPS, f.groupId, (v) => { f.groupId = v; store.commit(); renderList(); toast(`已归入「${GROUPS.find((g) => g.value === v)?.label}」`); }));
    // 颜色
    const colorRow = h('div', { class: 'field' }, [
      h('span', { class: 'field-label' }, ['受光/水色']),
      h('div', { class: 'pill-row', style: { alignItems: 'center' } }, [
        ...COLORS.map((c) => h('button', {
          class: 'swatch', title: c, style: { width: '22px', height: '22px', borderRadius: '50%', background: c, border: f.color === c ? '2px solid #fff' : '2px solid rgba(255,255,255,0.2)', cursor: 'pointer', padding: 0 },
          onClick: () => { f.color = c; store.commit(); renderSide(); },
        })),
        (() => { const inp = h('input', { type: 'color', value: f.color, style: { width: '30px', height: '24px', padding: 0, border: 'none', background: 'none', cursor: 'pointer' }, onInput: (e: Event) => { f.color = (e.target as HTMLInputElement).value; store.commit(); } }) as HTMLInputElement; return inp; })(),
      ]),
    ]);
    card.append(colorRow);
    return card;
  }

  function numField(label: string, value: number, onCommit: (v: number) => void, unit = ''): HTMLElement {
    const inp = h('input', { class: 'text-input num', type: 'number', step: 0.1, value: value.toFixed(1) }) as HTMLInputElement;
    inp.addEventListener('change', () => { const v = Number(inp.value); if (isFinite(v)) onCommit(v); });
    return h('label', { style: { flex: 1, fontSize: '11.5px', color: 'var(--txt-dim)' } }, [label + (unit ? ` ${unit}` : ''), inp]);
  }

  renderSide();
  const onResize = () => map.resize();
  window.addEventListener('resize', onResize);
  return () => { window.removeEventListener('resize', onResize); map.destroy(); };
}

function typeColor(t: FountainType): string {
  return t === 'curtain' ? '#39e0c8' : t === 'direct' ? '#56c8ff' : t === 'swing' ? '#7aa2ff' : '#9fe8ff';
}
