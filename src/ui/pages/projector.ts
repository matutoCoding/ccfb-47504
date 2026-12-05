// ============================================================
// 页面 3: 投影机 —— 亮度/镜头/投射角度; 同页管理灯光与激光设备
// ============================================================
import { h, btn, sliderField, selectField, textField, toast, confirmDialog } from '../dom';
import { store } from '../store';
import { SiteMap, type MapSelection } from '../mapview';
import { fovFromLens } from '../../core/math';
import type { ProjectorDevice, LightDevice, LightKind, LaserPattern } from '../../core/types';

const PJ_COLORS = ['#b48bff', '#46c8ff', '#ffffff'];
const LIGHT_COLORS = ['#ffffff', '#ffd27a', '#ff5a5a', '#5aa9ff', '#b06bff', '#5affc8', '#ff7ad9', '#00ff9d', '#ffe14d'];

export function mountProjector(host: HTMLElement): () => void {
  const show = store.current!;
  let map: SiteMap;
  let sel: MapSelection | null = null;
  let tab: 'projector' | 'lights' = 'projector';

  const canvas = h('canvas', { class: 'map-canvas' });
  const hint = h('div', { class: 'map-hint' }, ['拖动投影机机身改机位，拖动紫色目标点改投射方向；右侧录入亮度/镜头/角度']);
  const toolbar = h('div', { class: 'map-toolbar' }, [
    btn('↖ 选择/拖动', () => { map.tool = 'select'; }, { small: true, primary: true }),
    btn('＋ 添加投影机', () => addProjector(), { small: true }),
  ]);
  const mapWrap = h('div', { class: 'map-wrap' }, [canvas, toolbar, hint]);

  const tabBtns = [
    { id: 'projector' as const, label: `投影机 (${show.projectors.length})` },
    { id: 'lights' as const, label: `灯光/激光 (${show.lights.length})` },
  ];
  const tabBar = h('div', { class: 'pill-row', style: { marginBottom: '10px' } },
    tabBtns.map((t) => h('button', {
      class: 'view-btn', 'data-tab': t.id, style: { flex: 1 },
      onClick: () => { tab = t.id; syncTabs(); renderSide(); },
    }, [t.label])));
  const syncTabs = () => tabBar.querySelectorAll<HTMLElement>('.view-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === tab));

  const sideBody = h('div', { class: 'panel-body' });
  const side = h('aside', { class: 'panel', style: { width: '360px', flex: '0 0 360px' } }, [
    h('div', { class: 'panel-head' }, ['投射设备']),
    h('div', { style: { padding: '10px 14px 0' } }, [tabBar]),
    sideBody,
  ]);
  const root = h('div', { class: 'page active' }, [h('div', { class: 'page-body' }, [mapWrap, side])]);
  host.append(root);

  map = new SiteMap(canvas, show);
  map.onSelect = (s) => {
    sel = s;
    if (s?.kind === 'projector') tab = 'projector';
    if (s?.kind === 'light') tab = 'lights';
    syncTabs(); renderSide();
  };
  map.onChange = () => { store.commit(); renderSide(); };
  map.start();
  syncTabs();

  // ---------------- 投影机 ----------------
  function addProjector(): void {
    const id = `pj_${Date.now().toString(36)}`;
    const p: ProjectorDevice = {
      id, name: `投影机 ${show.projectors.length + 1}`,
      x: 0, y: 7, z: 18 + show.projectors.length * 2,
      tx: 0, ty: 7.5, tz: -6,
      lumens: 20000, lensMm: 24, fovDeg: Math.round(fovFromLens(24) * 10) / 10,
      brightness: 0.9, resolution: '1920×1080', primary: show.projectors.length === 0,
    };
    show.projectors.push(p);
    sel = { kind: 'projector', id }; map.selected = sel; tab = 'projector';
    store.commit(); syncTabs(); renderSide(); map.redraw();
    toast('已添加投影机，拖动目标点对准水幕', 'ok');
  }

  function renderProjectors(): void {
    const p = sel?.kind === 'projector' ? show.projectors.find((x) => x.id === sel!.id) : undefined;
    if (p) {
      sideBody.append(h('div', { class: 'music-card', style: { borderColor: 'rgba(180,139,255,0.45)', marginBottom: '12px' } }, [
        h('div', { class: 'section-title', style: { marginTop: 0, color: '#b48bff' } }, ['投影机参数']),
        textField('名称', p.name, (v) => { p.name = v; store.commit(); }),
        h('div', { style: { display: 'flex', gap: '8px' } }, [
          num('机位 X', p.x, (v) => { p.x = v; store.commit(); }),
          num('机位 Y(高)', p.y, (v) => { p.y = v; store.commit(); }),
          num('机位 Z', p.z, (v) => { p.z = v; store.commit(); }),
        ]),
        h('div', { style: { display: 'flex', gap: '8px' } }, [
          num('目标 X', p.tx, (v) => { p.tx = v; store.commit(); }),
          num('目标 Y', p.ty, (v) => { p.ty = v; store.commit(); }),
          num('目标 Z', p.tz, (v) => { p.tz = v; store.commit(); }),
        ]),
        sliderField({ label: '亮度(流明)', value: p.lumens, min: 5000, max: 60000, step: 500, format: (v) => `${(v / 1000).toFixed(0)}k lm`, onChange: (v) => { p.lumens = v; store.commit(); } }).row,
        sliderField({
          label: '镜头焦距', value: p.lensMm, min: 12, max: 120, step: 1, unit: 'mm',
          onChange: (v) => { p.lensMm = v; p.fovDeg = Math.round(fovFromLens(v) * 10) / 10; store.commit(); renderSide(); },
        }).row,
        sliderField({ label: '垂直视场(可修正)', value: p.fovDeg, min: 15, max: 80, step: 0.5, unit: '°', onChange: (v) => { p.fovDeg = v; store.commit(); } }).row,
        sliderField({ label: '输出亮度系数', value: p.brightness, min: 0.2, max: 1.4, step: 0.01, onChange: (v) => { p.brightness = v; store.commit(); } }).row,
        selectField('分辨率', ['1920×1080', '3840×2160', '1280×720'].map((r) => ({ value: r, label: r })), p.resolution, (v) => { p.resolution = v; store.commit(); }),
        h('label', { class: 'check-row' }, [
          h('input', { type: 'checkbox', checked: p.primary ? true : undefined, onChange: (e: Event) => {
            const on = (e.target as HTMLInputElement).checked;
            if (on) show.projectors.forEach((x) => (x.primary = x.id === p.id));
            p.primary = on; store.commit(); renderSide();
          } }),
          '设为主投影机（驱动水幕投影映射）',
        ]),
        h('div', { class: 'kv-grid', style: { marginBottom: '10px' } }, [
          h('span', { class: 'k' }, ['投射距离']), h('span', { class: 'v' }, [`${Math.hypot(p.tx - p.x, p.ty - p.y, p.tz - p.z).toFixed(1)} m`]),
          h('span', { class: 'k' }, ['方位角']), h('span', { class: 'v' }, [`${Math.round(Math.atan2(p.tx - p.x, p.tz - p.z) * 180 / Math.PI)}°`]),
          h('span', { class: 'k' }, ['俯仰角']), h('span', { class: 'v' }, [`${Math.round(Math.asin(Math.max(-1, Math.min(1, (p.ty - p.y) / Math.hypot(p.tx - p.x, p.ty - p.y, p.tz - p.z)))) * 180 / Math.PI)}°`]),
        ]),
        btn('删除该投影机', () => confirmDialog('删除投影机？', `删除「${p.name}」？`, () => {
          show.projectors = show.projectors.filter((x) => x.id !== p.id);
          if (!show.projectors.some((x) => x.primary) && show.projectors[0]) show.projectors[0].primary = true;
          sel = null; map.selected = null; store.commit(); syncTabs(); renderSide(); map.redraw();
        }), { small: true, danger: true }),
      ]));
    }
    sideBody.append(h('div', { class: 'section-title' }, ['投影机列表']));
    const list = h('div', { class: 'device-list' });
    show.projectors.forEach((p) => {
      list.append(h('div', {
        class: `device-item ${sel?.kind === 'projector' && sel.id === p.id ? 'selected' : ''}`,
        onClick: () => { sel = { kind: 'projector', id: p.id }; map.selected = sel; renderSide(); },
      }, [
        h('span', { class: 'device-dot', style: { color: p.primary ? '#b48bff' : '#6b5aa8', background: p.primary ? '#b48bff' : '#6b5aa8' } }),
        h('span', { class: 'device-name' }, [p.name]),
        h('span', { class: 'device-meta' }, [`${p.lumens / 1000}k lm · ${p.lensMm}mm${p.primary ? ' · 主' : ''}`]),
      ]));
    });
    sideBody.append(list);
  }

  // ---------------- 灯光 / 激光 ----------------
  function addLight(kind: LightKind): void {
    const id = `lt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const n = show.lights.filter((l) => l.kind === kind).length + 1;
    const l: LightDevice = {
      id, name: `${kind === 'laser' ? '激光发射器' : kind === 'beam' ? '光束灯' : 'LED 染色灯'} ${n}`,
      kind, x: -10 + Math.random() * 20, y: kind === 'laser' ? 2.6 : 1.2, z: 16 + Math.random() * 3,
      tx: 0, ty: kind === 'laser' ? 12 : 5, tz: -6,
      color: kind === 'laser' ? '#00ff9d' : '#ffd27a',
      intensity: 0.6, beamAngle: kind === 'beam' ? 10 : 45,
      groupId: kind === 'laser' ? 'lg_laser' : kind === 'beam' ? 'lg_beam' : 'lg_wash',
      pattern: kind === 'laser' ? 'fan' : undefined, speed: 1,
    };
    show.lights.push(l);
    sel = { kind: 'light', id }; map.selected = sel;
    store.commit(); renderSide(); map.redraw();
    toast('已添加灯光设备', 'ok');
  }

  function renderLights(): void {
    sideBody.append(h('div', { class: 'toolbar', style: { marginBottom: '12px' } }, [
      btn('＋ 染色灯', () => addLight('wash'), { small: true }),
      btn('＋ 光束灯', () => addLight('beam'), { small: true }),
      btn('＋ 激光', () => addLight('laser'), { small: true, primary: true }),
    ]));
    const l = sel?.kind === 'light' ? show.lights.find((x) => x.id === sel!.id) : undefined;
    if (l) {
      const card = h('div', { class: 'music-card', style: { borderColor: 'rgba(57,224,139,0.4)', marginBottom: '12px' } });
      card.append(
        h('div', { class: 'section-title', style: { marginTop: 0, color: '#39e08b' } }, ['灯光/激光参数']),
        textField('名称', l.name, (v) => { l.name = v; store.commit(); }),
        selectField('类型', [
          { value: 'wash', label: 'LED 染色(洗墙)' }, { value: 'beam', label: '光束灯' }, { value: 'laser', label: '激光发射器' },
        ], l.kind, (v) => {
          l.kind = v as LightKind;
          l.groupId = l.kind === 'laser' ? 'lg_laser' : l.kind === 'beam' ? 'lg_beam' : 'lg_wash';
          store.commit(); renderSide();
        }),
        h('div', { style: { display: 'flex', gap: '8px' } }, [
          num('X', l.x, (v) => { l.x = v; store.commit(); }),
          num('高度', l.y, (v) => { l.y = v; store.commit(); }),
          num('Z', l.z, (v) => { l.z = v; store.commit(); }),
        ]),
        sliderField({ label: '强度/功率', value: l.intensity, min: 0, max: 1, step: 0.01, onChange: (v) => { l.intensity = v; store.commit(); } }).row,
        sliderField({ label: '光束角', value: l.beamAngle, min: 3, max: 80, step: 1, unit: '°', onChange: (v) => { l.beamAngle = v; store.commit(); } }).row,
        selectField('编组轨道', [
          { value: 'lg_wash', label: 'LED 染色组' }, { value: 'lg_beam', label: '光束组' }, { value: 'lg_laser', label: '激光阵列组' },
        ], l.groupId, (v) => { l.groupId = v; store.commit(); }),
        h('div', { class: 'field' }, [
          h('span', { class: 'field-label' }, ['颜色']),
          h('div', { class: 'pill-row' }, LIGHT_COLORS.map((c) => h('button', {
            title: c, style: { width: '20px', height: '20px', borderRadius: '50%', background: c, border: l.color === c ? '2px solid #fff' : '2px solid rgba(255,255,255,0.2)', cursor: 'pointer', padding: 0 },
            onClick: () => { l.color = c; store.commit(); renderSide(); },
          }))),
        ]),
      );
      if (l.kind === 'laser') {
        card.append(
          selectField('激光图案', [
            { value: 'fan', label: '扇形扫描' }, { value: 'scan', label: '直线扫描' },
            { value: 'wave', label: '波浪' }, { value: 'grid', label: '网格' }, { value: 'burst', label: '拍点迸发' },
          ], l.pattern ?? 'fan', (v) => { l.pattern = v as LaserPattern; store.commit(); }),
          sliderField({ label: '扫描速度', value: l.speed ?? 1, min: 0.1, max: 4, step: 0.1, unit: '×', onChange: (v) => { l.speed = v; store.commit(); } }).row,
        );
      }
      card.append(btn('删除设备', () => confirmDialog('删除设备？', `删除「${l.name}」？`, () => {
        show.lights = show.lights.filter((x) => x.id !== l.id);
        sel = null; map.selected = null; store.commit(); syncTabs(); renderSide(); map.redraw();
      }), { small: true, danger: true }));
      sideBody.append(card);
    }
    sideBody.append(h('div', { class: 'section-title' }, ['设备列表']));
    const list = h('div', { class: 'device-list' });
    show.lights.forEach((l) => {
      const icon = l.kind === 'laser' ? '⚡' : l.kind === 'beam' ? '🔦' : '💡';
      list.append(h('div', {
        class: `device-item ${sel?.kind === 'light' && sel.id === l.id ? 'selected' : ''}`,
        onClick: () => { sel = { kind: 'light', id: l.id }; map.selected = sel; renderSide(); },
      }, [
        h('span', { style: { fontSize: '15px' } }, [icon]),
        h('span', { class: 'device-name' }, [l.name]),
        h('span', { class: 'device-meta' }, [l.kind === 'laser' ? (l.pattern ?? 'fan') : `${l.beamAngle}°`]),
      ]));
    });
    sideBody.append(list);
  }

  function renderSide(): void {
    sideBody.replaceChildren();
    if (tab === 'projector') renderProjectors();
    else renderLights();
  }

  function num(label: string, value: number, onCommit: (v: number) => void): HTMLElement {
    const inp = h('input', { class: 'text-input num', type: 'number', step: 0.1, value: value.toFixed(1) }) as HTMLInputElement;
    inp.addEventListener('change', () => { const v = Number(inp.value); if (isFinite(v)) onCommit(v); });
    return h('label', { style: { flex: 1, fontSize: '11.5px', color: 'var(--txt-dim)' } }, [label, inp]);
  }

  renderSide();
  const onResize = () => map.resize();
  window.addEventListener('resize', onResize);
  void PJ_COLORS;
  return () => { window.removeEventListener('resize', onResize); map.destroy(); };
}
