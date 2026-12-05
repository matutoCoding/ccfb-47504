// ============================================================
// 极简 DOM 构建辅助 + 通用控件
// ============================================================

export type Child = Node | string | number | false | null | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> | null = null,
  children?: Child[],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class' || k === 'className') node.className = String(v);
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v as CSSStyleDeclaration);
      else if (k === 'dataset' && typeof v === 'object') Object.assign(node.dataset, v as Record<string, string>);
      else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'html') node.innerHTML = String(v);
      else if (k === 'value') (node as HTMLInputElement).value = String(v);
      else if (k === 'checked') (node as HTMLInputElement).checked = Boolean(v);
      else if (k === 'disabled') (node as HTMLButtonElement).disabled = Boolean(v);
      else node.setAttribute(k, String(v === true ? '' : v));
    }
  }
  if (children) {
    for (const c of children) {
      if (c === false || c == null) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }
  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

export interface SliderOpts {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  format?: (v: number) => string;
}

export function sliderField(o: SliderOpts): { row: HTMLElement; input: HTMLInputElement; valueEl: HTMLElement } {
  const valueEl = h('span', { class: 'ctl-value' }, [o.format ? o.format(o.value) : `${o.value}${o.unit ?? ''}`]);
  const input = h('input', {
    type: 'range', min: o.min, max: o.max, step: o.step ?? 0.01, value: o.value,
    class: 'slider',
    onInput: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      valueEl.textContent = o.format ? o.format(v) : `${Math.round(v * 100) / 100}${o.unit ?? ''}`;
      o.onChange(v);
    },
    onChange: () => o.onCommit?.(Number(input.value)),
  }) as HTMLInputElement;
  const row = h('label', { class: 'field' }, [
    h('span', { class: 'field-label' }, [o.label]),
    h('span', { class: 'field-ctl' }, [input, valueEl]),
  ]);
  return { row, input, valueEl };
}

export function selectField(
  label: string,
  options: { value: string; label: string }[],
  value: string,
  onChange: (v: string) => void,
): HTMLElement {
  const sel = h('select', {
    class: 'select',
    onChange: (e: Event) => onChange((e.target as HTMLSelectElement).value),
  }, options.map((o) => h('option', { value: o.value, selected: o.value === value ? true : undefined }, [o.label])));
  return h('label', { class: 'field' }, [h('span', { class: 'field-label' }, [label]), sel]);
}

export function textField(
  label: string, value: string, onCommit: (v: string) => void, placeholder = '',
): HTMLElement {
  const input = h('input', {
    class: 'text-input', type: 'text', value, placeholder,
    onChange: (e: Event) => onCommit((e.target as HTMLInputElement).value),
  }) as HTMLInputElement;
  return h('label', { class: 'field' }, [h('span', { class: 'field-label' }, [label]), input]);
}

export function numberField(
  label: string, value: number, min: number, max: number, step: number,
  onCommit: (v: number) => void, unit = '',
): HTMLElement {
  const input = h('input', {
    class: 'text-input num', type: 'number', value, min, max, step,
    onChange: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      if (isFinite(v)) onCommit(v);
    },
  }) as HTMLInputElement;
  return h('label', { class: 'field' }, [h('span', { class: 'field-label' }, [label + (unit ? ` (${unit})` : '')]), input]);
}

export function btn(label: string, onClick: () => void, opts: { primary?: boolean; danger?: boolean; ghost?: boolean; small?: boolean; disabled?: boolean; title?: string; style?: Partial<CSSStyleDeclaration> } = {}): HTMLButtonElement {
  const cls = ['btn', opts.primary ? 'btn-primary' : '', opts.danger ? 'btn-danger' : '', opts.ghost ? 'btn-ghost' : '', opts.small ? 'btn-sm' : ''].join(' ');
  const b = h('button', { class: cls, onClick, disabled: opts.disabled, title: opts.title }, [label]) as HTMLButtonElement;
  if (opts.style) Object.assign(b.style, opts.style);
  return b;
}

export function iconBtn(svg: string, onClick: () => void, title: string, active = false): HTMLButtonElement {
  return h('button', {
    class: `icon-btn ${active ? 'active' : ''}`, title, html: svg,
    onClick,
  }) as HTMLButtonElement;
}

let toastTimer: number | null = null;
export function toast(msg: string, kind: 'info' | 'ok' | 'err' = 'info'): void {
  let box = document.getElementById('toast-box');
  if (!box) {
    box = h('div', { id: 'toast-box' });
    document.body.append(box);
  }
  const t = h('div', { class: `toast toast-${kind}` }, [msg]);
  box.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  window.setTimeout(() => {
    t.classList.remove('show');
    window.setTimeout(() => t.remove(), 300);
  }, 3200);
  if (toastTimer) window.clearTimeout(toastTimer);
}

export function modal(opts: {
  title: string;
  body: Node | string;
  actions?: { label: string; primary?: boolean; danger?: boolean; onClick?: (close: () => void) => void }[];
  width?: number;
}): () => void {
  const overlay = h('div', { class: 'modal-overlay' });
  const close = () => overlay.remove();
  const card = h('div', { class: 'modal-card', style: { width: `${opts.width ?? 520}px` } }, [
    h('div', { class: 'modal-head' }, [
      h('h3', null, [opts.title]),
      iconBtn('✕', close, '关闭'),
    ]),
    h('div', { class: 'modal-body' }, [opts.body instanceof Node ? opts.body : h('p', null, [opts.body])]),
    h('div', { class: 'modal-actions' }, (opts.actions ?? [{ label: '关闭', onClick: (c) => c() }]).map((a) =>
      btn(a.label, () => (a.onClick ? a.onClick(close) : close()), { primary: a.primary, danger: a.danger }))),
  ]);
  overlay.append(card);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  return close;
}

export function confirmDialog(title: string, message: string, onYes: () => void, danger = true): void {
  modal({
    title,
    body: h('p', { class: 'confirm-msg' }, [message]),
    actions: [
      { label: '取消' },
      { label: '确认', danger, primary: !danger, onClick: (c) => { c(); onYes(); } },
    ],
  });
}

/** 简易 SVG 图标库(内联, 无依赖) */
export const ICONS = {
  venue: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 18c3-2 6-2 9 0s6 2 9 0"/><path d="M3 14c3-2 6-2 9 0s6 2 9 0"/><path d="M12 3v8M9 6l3-3 3 3"/></svg>',
  fountain: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 21v-8"/><path d="M12 13c0-4-4-4-4-8M12 13c0-4 4-4 4-8M12 13c-1-3-1-6 0-9M5 21h14"/></svg>',
  projector: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="7" width="13" height="9" rx="2"/><circle cx="13" cy="11.5" r="2.2"/><path d="M16 10l5-2v7l-5-2M7 16v3M12 16v3"/></svg>',
  timeline: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 6h18M3 12h18M3 18h18"/><rect x="7" y="4" width="4" height="4" rx="1"/><rect x="14" y="10" width="4" height="4" rx="1"/><rect x="5" y="16" width="4" height="4" rx="1"/></svg>',
  preview: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M8 5v14l11-7z"/></svg>',
  playlist: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 6h13M4 12h13M4 18h9"/><path d="M17 14v6M17 20l4-2"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>',
  wind: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5"/></svg>',
  gpu: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="9" cy="12" r="2.5"/><path d="M15 10h3M15 14h3"/></svg>',
};
