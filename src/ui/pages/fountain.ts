// 页面二：喷泉设备 —— 直流/摇摆/雾化/水幕喷头布置与参数
import type { FountainDevice, FountainType } from '../../types';
import { uid } from '../../types';
import { store } from '../../core/store';
import { h, clear, numField, selectField, textField, toast } from '../dom';
import { Map2D } from '../map2d';

const TYPE_LABEL: Record<FountainType, string> = {
  straight: '直流喷头',
  sway: '摇摆喷头',
  mist: '雾化喷头',
  screen: '水幕喷头',
};

export class FountainPage {
  readonly root: HTMLElement;
  private map!: Map2D;
  private selectedId = '';
  private detail: HTMLElement;

  constructor() {
    this.detail = h('div.detail-panel');
    this.root = h('div.page.split',
      h('div.map-wrap',
        h('div.toolbar',
          ...(['straight', 'sway', 'mist', 'screen'] as FountainType[]).map((t) =>
            h('button.primary', { onClick: () => this.addDevice(t) }, `+ ${TYPE_LABEL[t]}`)),
          h('span.hint', '点击设备选中/拖动，右侧调参数'),
        ),
        h('div.map-canvas-host'),
      ),
      this.detail,
    );
  }

  private addDevice(type: FountainType): void {
    const f: FountainDevice = {
      id: uid('f'),
      name: `${TYPE_LABEL[type]} ${store.state.fountains.filter((x) => x.type === type).length + 1}号`,
      type,
      pos: { x: Math.round((Math.random() - 0.5) * 40), y: Math.round((Math.random() - 0.5) * 30) },
      heading: type === 'screen' ? Math.PI / 2 : 0,
      maxHeight: type === 'screen' ? 22 : type === 'mist' ? 3 : 15,
      swayAmplitude: type === 'sway' ? 0.5 : 0,
      swayRate: type === 'sway' ? 0.5 : 0,
      width: type === 'screen' ? 28 : type === 'mist' ? 8 : 0.5,
    };
    void store.persistFountain(f).then(() => {
      this.selectedId = f.id;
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
          if (kind === 'fountain') {
            this.selectedId = String(id);
            this.renderDetail();
            this.map.render();
          }
        },
        onMoveDevice: (id, p) => {
          const f = store.state.fountains.find((x) => x.id === id);
          if (f) {
            f.pos = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
            void store.persistFountain(f);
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
    const f = store.state.fountains.find((x) => x.id === this.selectedId);
    this.detail.append(h('h3', '喷泉设备清单'));
    this.detail.append(
      h('div.device-list',
        ...store.state.fountains.map((d) =>
          h('div.row-item', {
            class: d.id === this.selectedId ? 'active' : '',
            onClick: () => { this.selectedId = d.id; this.renderDetail(); this.map.render(); },
          }, h('span', d.name), h('small', TYPE_LABEL[d.type])),
        ),
      ),
    );
    if (!f) {
      this.detail.append(h('p.muted', '从上方添加或在地图中点选一个喷头。'));
      return;
    }

    const update = (patch: Partial<FountainDevice>) => {
      Object.assign(f, patch);
      void store.persistFountain(f).then(() => {
        this.renderDetail();
        this.map.render();
      });
    };

    this.detail.append(
      h('h4', '设备参数'),
      textField('名称', f.name, (v) => update({ name: v })),
      selectField('类型', f.type,
        (['straight', 'sway', 'mist', 'screen'] as FountainType[]).map((t) => [t, TYPE_LABEL[t]]),
        (v) => update({ type: v as FountainType })),
      numField('位置 X（米）', f.pos.x, 0.1, -80, 80, (v) => update({ pos: { ...f.pos, x: v } })),
      numField('位置 Y（米）', f.pos.y, 0.1, -80, 80, (v) => update({ pos: { ...f.pos, y: v } })),
      numField('最大喷高（米）', f.maxHeight, 0.5, 1, 40, (v) => update({ maxHeight: v })),
      numField('朝向（度）', Math.round((f.heading * 180) / Math.PI), 1, 0, 360,
        (v) => update({ heading: (v * Math.PI) / 180 })),
    );
    if (f.type === 'sway') {
      this.detail.append(
        numField('摆幅（弧度）', f.swayAmplitude, 0.05, 0, 1.2, (v) => update({ swayAmplitude: v })),
        numField('摇摆频率（Hz）', f.swayRate, 0.05, 0, 3, (v) => update({ swayRate: v })),
      );
    }
    if (f.type === 'screen' || f.type === 'mist') {
      this.detail.append(
        numField(f.type === 'screen' ? '水幕宽度（米）' : '雾盘半径（米）', f.width, 0.5, 1, 60,
          (v) => update({ width: v })),
      );
    }
    if (f.type === 'screen') {
      const linked = store.state.projectors.filter((p) => p.targetScreenId === f.id);
      this.detail.append(
        h('div.note', linked.length
          ? `关联投影机：${linked.map((p) => p.name).join('、')}`
          : '⚠ 尚无投影机对准该水幕'),
      );
    }
    this.detail.append(
      h('button.danger', {
        onClick: () => {
          if (store.state.projectors.some((p) => p.targetScreenId === f.id)) {
            return toast('该水幕被投影机引用，请先改投其他水幕');
          }
          void store.deleteFountain(f.id).then(() => {
            this.selectedId = '';
            this.renderDetail();
            this.map.render();
          });
        },
      }, '删除该喷头'),
    );
  }
}
