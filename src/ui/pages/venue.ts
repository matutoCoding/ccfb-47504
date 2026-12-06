// 页面一：湖面场地 —— 岸线多边形编辑 + 观众席录入
import type { Vec2 } from '../../types';
import { uid } from '../../types';
import { store } from '../../core/store';
import { h, clear, toast } from '../dom';
import { Map2D } from '../map2d';

export class VenuePage {
  readonly root: HTMLElement;
  private map!: Map2D;
  private selectedShore = -1;
  private selectedSeat = '';
  private detail: HTMLElement;

  constructor() {
    this.detail = h('div.detail-panel');
    this.root = h('div.page.split',
      h('div.map-wrap',
        h('div.toolbar',
          btn('浏览', () => this.map.setMode('view')),
          btn('编辑岸线', () => this.map.setMode('shore')),
          btn('编辑观众席', () => this.map.setMode('seat')),
          h('span.hint', '空白处点击加点 · 滚轮缩放 · 拖拽平移'),
        ),
        h('div.map-canvas-host'),
      ),
      this.detail,
    );
  }

  mount(): void {
    const host = this.root.querySelector('.map-canvas-host') as HTMLElement;
    this.map = new Map2D(
      () => store.state.venue,
      () => ({ fountains: store.state.fountains, projectors: store.state.projectors, lights: store.state.lights }),
      {
        selectedShore: this.selectedShore,
        selectedId: this.selectedSeat,
        onSelect: (kind, id) => {
          if (kind === 'shore') this.selectedShore = Number(id);
          else if (kind === 'seat') this.selectedSeat = String(id);
          this.renderDetail();
        },
        onAddShorePoint: (p) => {
          const v = store.state.venue;
          // 插到最近的边中间
          let best = 1;
          let bestD = Infinity;
          for (let i = 0; i < v.shoreline.length; i++) {
            const a = v.shoreline[i];
            const b = v.shoreline[(i + 1) % v.shoreline.length];
            const d = pointSegDist(p, a, b);
            if (d < bestD) { bestD = d; best = i + 1; }
          }
          v.shoreline.splice(best, 0, p);
          void store.persistVenue();
          this.map.render();
        },
        onMoveShorePoint: (idx, p) => {
          store.state.venue.shoreline[idx] = p;
          this.map.render();
        },
        onAddSeat: (p) => {
          const seat = { id: uid('seat'), name: `观众席 ${store.state.venue.seats.length + 1}`, pos: p };
          store.state.venue.seats.push(seat);
          this.selectedSeat = seat.id;
          void store.persistVenue();
          this.renderDetail();
          this.map.render();
        },
        onMoveSeat: (id, p) => {
          const seat = store.state.venue.seats.find((s) => s.id === id);
          if (seat) seat.pos = p;
          this.map.render();
        },
      },
    );
    host.replaceChildren(this.map.canvas);
    requestAnimationFrame(() => this.map.resize());
    this.map.setMode('shore');
    this.renderDetail();
  }

  unmount(): void {
    void store.persistVenue();
  }

  private renderDetail(): void {
    const v = store.state.venue;
    clear(this.detail);
    this.detail.append(
      h('h3', '场地信息'),
      h('div.stat', h('span', '场地名称'), h('strong', v.name)),
      h('div.stat', h('span', '岸线顶点'), h('strong', `${v.shoreline.length} 个`)),
      h('div.stat', h('span', '观众席'), h('strong', `${v.seats.length} 处`)),
    );

    const shore = v.shoreline[this.selectedShore];
    if (shore) {
      this.detail.append(
        h('h4', `岸线顶点 #${this.selectedShore}`),
        coordRows(shore, (p) => {
          v.shoreline[this.selectedShore] = p;
          void store.persistVenue();
          this.map.render();
        }),
        h('button.danger', {
          onClick: () => {
            if (v.shoreline.length <= 3) return toast('至少保留 3 个顶点');
            v.shoreline.splice(this.selectedShore, 1);
            this.selectedShore = -1;
            void store.persistVenue();
            this.renderDetail();
            this.map.render();
          },
        }, '删除该顶点'),
      );
    }

    const seat = v.seats.find((s) => s.id === this.selectedSeat);
    if (seat) {
      const nameInput = h('input', { type: 'text', value: seat.name }) as HTMLInputElement;
      nameInput.addEventListener('change', () => {
        seat.name = nameInput.value;
        void store.persistVenue();
      });
      this.detail.append(
        h('h4', '观众席'),
        h('label.field', h('span', '名称'), nameInput),
        coordRows(seat.pos, (p) => {
          seat.pos = p;
          void store.persistVenue();
          this.map.render();
        }),
        h('button.danger', {
          onClick: () => {
            v.seats = v.seats.filter((s) => s.id !== seat.id);
            this.selectedSeat = '';
            void store.persistVenue();
            this.renderDetail();
            this.map.render();
          },
        }, '删除该观众席'),
      );
    }

    this.detail.append(
      h('h4', '全部观众席'),
      ...v.seats.map((s) => h('div.row-item', {
        class: s.id === this.selectedSeat ? 'active' : '',
        onClick: () => { this.selectedSeat = s.id; this.renderDetail(); this.map.render(); },
      }, h('span', s.name), h('small', `(${s.pos.x.toFixed(1)}, ${s.pos.y.toFixed(1)})`))),
      h('button.ghost', { onClick: () => this.map.resize() }, '重置视图缩放'),
    );
  }
}

function btn(label: string, onClick: () => void): HTMLElement {
  return h('button', { onClick }, label);
}

function coordRows(p: Vec2, onCommit: (p: Vec2) => void): HTMLElement {
  const x = h('input', { type: 'number', step: '0.1', value: String(p.x) }) as HTMLInputElement;
  const y = h('input', { type: 'number', step: '0.1', value: String(p.y) }) as HTMLInputElement;
  const commit = () => onCommit({ x: Number(x.value), y: Number(y.value) });
  x.addEventListener('change', commit);
  y.addEventListener('change', commit);
  return h('div.coord-grid',
    h('label.field', h('span', 'X (米)'), x),
    h('label.field', h('span', 'Y (米)'), y),
  );
}

function pointSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
