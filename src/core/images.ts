// 内置投影贴图：Canvas 程序化生成 4 张 512x512 画面（水墨/锦鲤/焰火/古镇），dataURL 存 IDB
import type { ImageAsset } from '../types';
import { rng } from './math';

const SIZE = 512;

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function inkPainting(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  const g = ctx.createLinearGradient(0, 0, 0, SIZE);
  g.addColorStop(0, '#e8ecef');
  g.addColorStop(1, '#b9c4cc');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SIZE, SIZE);
  const rand = rng(11);
  // 远山
  for (let layer = 0; layer < 3; layer++) {
    ctx.fillStyle = `rgba(40,52,64,${0.15 + layer * 0.12})`;
    ctx.beginPath();
    ctx.moveTo(0, SIZE);
    const baseY = 200 + layer * 90;
    for (let x = 0; x <= SIZE; x += 32) {
      ctx.lineTo(x, baseY - Math.sin(x * 0.02 + layer * 2) * 60 - rand() * 40);
    }
    ctx.lineTo(SIZE, SIZE);
    ctx.closePath();
    ctx.fill();
  }
  // 水面波纹
  ctx.strokeStyle = 'rgba(30,45,60,0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    const y = 340 + i * 12;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= SIZE; x += 24) ctx.quadraticCurveTo(x + 12, y - 6, x + 24, y);
    ctx.stroke();
  }
  // 月亮
  ctx.fillStyle = 'rgba(255,250,230,0.9)';
  ctx.beginPath();
  ctx.arc(380, 110, 46, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

function koiFish(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  ctx.fillStyle = '#0b2a4a';
  ctx.fillRect(0, 0, SIZE, SIZE);
  const rand = rng(22);
  // 气泡
  for (let i = 0; i < 60; i++) {
    ctx.strokeStyle = `rgba(150,210,255,${0.15 + rand() * 0.25})`;
    ctx.beginPath();
    ctx.arc(rand() * SIZE, rand() * SIZE, 2 + rand() * 10, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 锦鲤
  const colors = ['#ff6b35', '#f7c59f', '#ef3e36', '#ffd23f'];
  for (let i = 0; i < 7; i++) {
    const x = 80 + rand() * 360;
    const y = 90 + rand() * 340;
    const ang = rand() * Math.PI * 2;
    const len = 60 + rand() * 50;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = colors[i % colors.length];
    ctx.beginPath();
    ctx.ellipse(0, 0, len * 0.5, len * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    // 尾巴
    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.lineTo(-len * 0.85, -len * 0.25);
    ctx.lineTo(-len * 0.85, len * 0.25);
    ctx.closePath();
    ctx.fill();
    // 斑纹
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (let s = 0; s < 3; s++) {
      ctx.beginPath();
      ctx.arc(-len * 0.2 + s * len * 0.2, (rand() - 0.5) * len * 0.2, len * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  return c;
}

function fireworks(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  ctx.fillStyle = '#05060f';
  ctx.fillRect(0, 0, SIZE, SIZE);
  const rand = rng(33);
  const bursts = ['#ff3366', '#ffcc33', '#33ccff', '#9966ff', '#33ff99', '#ff66cc'];
  for (let b = 0; b < 9; b++) {
    const cx = 80 + rand() * (SIZE - 160);
    const cy = 80 + rand() * (SIZE - 160);
    const color = bursts[b % bursts.length];
    const rays = 28;
    for (let r = 0; r < rays; r++) {
      const a = (r / rays) * Math.PI * 2 + rand() * 0.1;
      const l = 50 + rand() * 120;
      const grad = ctx.createLinearGradient(cx, cy, cx + Math.cos(a) * l, cy + Math.sin(a) * l);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2 + rand() * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
      ctx.stroke();
    }
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function oldTown(): HTMLCanvasElement {
  const [c, ctx] = canvas();
  const g = ctx.createLinearGradient(0, 0, 0, SIZE);
  g.addColorStop(0, '#1a1030');
  g.addColorStop(0.6, '#4a2545');
  g.addColorStop(1, '#c75b39');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SIZE, SIZE);
  // 灯笼
  const rand = rng(44);
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 8; i++) {
      const x = 40 + i * 62 + (row % 2) * 20;
      const y = 60 + row * 110;
      ctx.fillStyle = `rgba(255,${90 + rand() * 60},40,0.9)`;
      ctx.beginPath();
      ctx.ellipse(x, y, 16, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,220,150,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y - 22);
      ctx.lineTo(x, y - 40);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,240,180,0.35)';
      ctx.beginPath();
      ctx.arc(x - 4, y - 4, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 屋脊剪影
  ctx.fillStyle = 'rgba(10,8,20,0.85)';
  for (let i = 0; i < 6; i++) {
    const x = i * 96 - 20;
    ctx.beginPath();
    ctx.moveTo(x, SIZE);
    ctx.lineTo(x, 420);
    ctx.quadraticCurveTo(x + 48, 380, x + 96, 420);
    ctx.lineTo(x + 96, SIZE);
    ctx.closePath();
    ctx.fill();
  }
  return c;
}

export function builtinImages(): ImageAsset[] {
  const defs: { id: string; name: string; make: () => HTMLCanvasElement }[] = [
    { id: 'img_ink', name: '水墨远山', make: inkPainting },
    { id: 'img_koi', name: '锦鲤戏水', make: koiFish },
    { id: 'img_fireworks', name: '焰火华章', make: fireworks },
    { id: 'img_town', name: '古镇灯笼', make: oldTown },
  ];
  return defs.map((d) => {
    const c = d.make();
    return { id: d.id, name: d.name, dataUrl: c.toDataURL('image/png'), width: SIZE, height: SIZE, builtin: true };
  });
}

/** 用户上传的图片文件 -> ImageAsset（缩放到 512 上限，避免 IDB 膨胀） */
export async function fileToImageAsset(file: File): Promise<ImageAsset> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const scale = Math.min(1, SIZE / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const [c, ctx] = canvas();
    c.width = w;
    c.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    return {
      id: `img_${Math.random().toString(36).slice(2, 10)}`,
      name: file.name,
      dataUrl: c.toDataURL('image/png'),
      width: w,
      height: h,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
