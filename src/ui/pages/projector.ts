// 页面三：投影机 —— 亮度/镜头/投射角度录入，实时投射几何与告警
import type { Projector } from '../../types';
import { uid } from '../../types';
import { store } from '../../core/store';
import { computeProjectionGeometry } from '../../core/projectorMath';
import { h, clear, numField, selectField, textField } from '../dom';
import { Map2D } from '../map2d';

export class ProjectorPage {
  readonly root: HTMLElement;
  private map!: Map2D;
  private selectedId = '';
  private detail: HTMLElement;

  constructor() {
    this.detail = h('div.detail-panel');
    this.root = h('div.page.split',
      h('div.map-wrap',
        h('div.toolbar',
          h('button.primary', { onClick: () => this.addProjector() }, '+ 新增投影机'),
          h('span.hint', '黄虚线为投影光路，点击投影机选中'),
        ),
        h('div.map-canvas-host'),
      ),
      this.detail,
    );
  }

  private addProjector(): void {
    const screens = store.state.fountains.filter((f) => f.type === 'screen');
    if (!screens.length) return;
    const target = screens[0];
    const p: Projector = {
      id: uid('proj'),
      name: `投影机 ${store.state.projectors.length + 1}号`,
      pos: { x: target.pos.x, y: target.pos.y + 40 },
      lumens: 15000,
      lensMm: 24,
      pitchDeg: 18,
      yawDeg: 0,
      targetScreenId: target.id,
      imageId: store.state.images[0]?.id ?? '',
      brightness: 1,
    };
    void store.persistProjector(p).then(() => {
      this.selectedId = p.id;
      this.renderDetail();
      this.map.render();
    });
  }

  mount(): void {
    const host = this.root.querySelector('.map-canvas-host') as HTMLElement;
    this.map = new Map2D(
      () => store.state.venue,
      () => ({ fountains: store.state.fountains, projectors: store.state.projectors, lights: store.state.lights }),
      {
        selectedId: this.selectedId,
        onSelect: (kind, id) => {
          if (kind === 'projector') {
            this.selectedId = String(id);
            this.renderDetail();
            this.map.render();
          }
        },
        onMoveDevice: (id, p) => {
          const proj = store.state.projectors.find((x) => x.id === id);
          if (proj) {
            proj.pos = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
            void store.persistProjector(proj);
          }
        },
      },
    );
    host.replaceChildren(this.map.canvas);
    requestAnimationFrame(() => this.map.resize());
    this.map.setMode('device');
    this.renderDetail();
  }

  private renderDetail(): void {
    clear(this.detail);
    this.detail.append(
      h('h3', '投影机清单'),
      h('div.device-list',
        ...store.state.projectors.map((p) =>
          h('div.row-item', {
            class: p.id === this.selectedId ? 'active' : '',
            onClick: () => { this.selectedId = p.id; this.renderDetail(); this.map.render(); },
          }, h('span', p.name), h('small', `${p.lumens}lm · ${p.lensMm}mm`))),
      ),
    );
    const p = store.state.projectors.find((x) => x.id === this.selectedId);
    if (!p) {
      this.detail.append(h('p.muted', '新增或点选一台投影机查看光学参数。'));
      return;
    }
    const screens = store.state.fountains.filter((f) => f.type === 'screen');
    const target = screens.find((f) => f.id === p.targetScreenId);

    const update = (patch: Partial<Projector>) => {
      Object.assign(p, patch);
      void store.persistProjector(p).then(() => {
        this.renderDetail();
        this.map.render();
      });
    };

    this.detail.append(
      h('h4', '设备参数'),
      textField('名称', p.name, (v) => update({ name: v })),
      numField('位置 X（米）', p.pos.x, 0.1, -80, 80, (v) => update({ pos: { ...p.pos, x: v } })),
      numField('位置 Y（米）', p.pos.y, 0.1, -80, 80, (v) => update({ pos: { ...p.pos, y: v } })),
      numField('亮度（流明）', p.lumens, 500, 2000, 50000, (v) => update({ lumens: v })),
      numField('镜头焦距（毫米）', p.lensMm, 0.5, 8, 100, (v) => update({ lensMm: v })),
      numField('投射倾角（度）', p.pitchDeg, 1, -60, 60, (v) => update({ pitchDeg: v })),
      numField('水平转角（度）', p.yawDeg, 1, -90, 90, (v) => update({ yawDeg: v })),
      numField('亮度倍率 0..1', p.brightness, 0.05, 0, 1, (v) => update({ brightness: v })),
      selectField('目标水幕', p.targetScreenId,
        screens.map((f) => [f.id, f.name]),
        (v) => update({ targetScreenId: v })),
      selectField('投影画面', p.imageId,
        store.state.images.map((img) => [img.id, img.name]),
        (v) => update({ imageId: v })),
    );

    // 几何实时核算
    if (target) {
      const g = computeProjectionGeometry(p, target);
      this.detail.append(
        h('h4', '投射几何（实时）'),
        h('div.stat', h('span', '投射距离'), h('strong', `${g.distance.toFixed(1)} m`)),
        h('div.stat', h('span', '画面宽 × 高'), h('strong', `${g.imageWidth.toFixed(1)} × ${g.imageHeight.toFixed(1)} m`)),
        h('div.stat', h('span', '视场角 H/V'), h('strong',
          `${(g.fovX * 180 / Math.PI).toFixed(1)}° / ${(g.fovY * 180 / Math.PI).toFixed(1)}°`)),
        h('div.stat', h('span', '照度比例'), h('strong', g.brightnessRatio.toFixed(2))),
        h('div.stat', h('span', '水幕宽'), h('strong', `${target.width} m`)),
        h('div.stat', h('span', '画面/幕宽比'),
          h('strong', (g.imageWidth / target.width).toFixed(2))),
        ...g.warnings.map((w) => h('div.warn', '⚠ ' + w)),
        ...(g.warnings.length === 0 ? [h('div.ok', '✓ 几何参数合理')] : []),
      );
    }

    this.detail.append(
      h('button.danger', {
        onClick: () => void store.deleteProjector(p.id).then(() => {
          this.selectedId = '';
          this.renderDetail();
          this.map.render();
        }),
      }, '删除该投影机'),
    );
  }
}
