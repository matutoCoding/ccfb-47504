// 极简 DOM 构建工具（无框架）：h('div.class#id', {props}, children)，props 可省略
export type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, unknown>;

export function h(tag: string, ...args: (Props | Child)[]): HTMLElement {
  const m = tag.match(/^([a-z0-9]+)([#.][\w-]*)*$/i);
  if (!m) throw new Error(`bad tag: ${tag}`);
  const el = document.createElement(m[1]);
  const mods = tag.slice(m[1].length);
  const cls: string[] = [];
  for (const mod of mods.matchAll(/[#.]([\w-]*)/g)) {
    const token = mod[0];
    if (token.startsWith('#')) el.id = token.slice(1);
    else cls.push(token.slice(1));
  }
  if (cls.length) el.className = cls.join(' ');

  const first = args[0];
  const hasProps = first !== null && typeof first === 'object' && !(first instanceof Node);
  const props = (hasProps ? (first as Props) : {}) as Props;
  const children = (hasProps ? args.slice(1) : args) as Child[];

  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class' && typeof v === 'string') el.className += ` ${v}`;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v as CSSStyleDeclaration);
    else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'dataset' && typeof v === 'object') {
      Object.assign(el.dataset, v as DOMStringMap);
    } else if (k === 'html') el.innerHTML = String(v);
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

export function mount(el: HTMLElement, child: Node): void {
  el.replaceChildren(child);
}

export function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function fmtSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** 数字输入框 */
export function numField(label: string, value: number, step: number, min: number, max: number,
  onChange: (v: number) => void): HTMLElement {
  const input = h('input', {
    type: 'number', value: String(value), step: String(step), min: String(min), max: String(max),
  }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(Number(input.value)));
  return h('label.field', h('span', label), input);
}

export function textField(label: string, value: string, onChange: (v: string) => void): HTMLElement {
  const input = h('input', { type: 'text', value }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(input.value));
  return h('label.field', h('span', label), input);
}

export function selectField(label: string, value: string, options: [string, string][],
  onChange: (v: string) => void): HTMLElement {
  const sel = h('select', {},
    ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)),
  ) as HTMLSelectElement;
  sel.addEventListener('change', () => onChange(sel.value));
  return h('label.field', h('span', label), sel);
}

export function colorField(label: string, value: string, onChange: (v: string) => void): HTMLElement {
  const input = h('input', { type: 'color', value }) as HTMLInputElement;
  input.addEventListener('input', () => onChange(input.value));
  return h('label.field', h('span', label), input);
}

export function toast(msg: string): void {
  const t = h('div.toast', msg);
  document.body.append(t);
  setTimeout(() => {
    t.style.opacity = '0';
    setTimeout(() => t.remove(), 400);
  }, 2200);
}
