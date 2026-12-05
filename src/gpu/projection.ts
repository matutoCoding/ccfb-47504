// ============================================================
// 投影内容绘制器: 在 1280x720 Canvas2D 上实时绘制节目画面,
// 该 canvas 同时作为 WebGPU 纹理源(copyExternalImageToTexture),
// 并在预演页作为"投影信号源"监看窗口显示。
// 六类场景: title / ink / lantern / dragon / stars / finale
// ============================================================
import type { ProjectionRuntime } from '../core/types';
import { hash01 } from '../core/math';

interface FWParticle {
  x: number; y: number; vx: number; vy: number;
  life: number; maxLife: number; color: string; size: number;
}

const ACT_TITLES = [
  { main: '水墨江南', sub: '第一幕 · 古镇夜秀 · 水幕三章' },
  { main: '灯火市集', sub: '第二幕 · 千灯映水 · 盛世夜游' },
  { main: '龙腾水舞', sub: '第三幕 · 星河归航 · 龙腾盛世' },
];

export class ProjectionPainter {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private fw: FWParticle[] = [];
  private lastT = 0;
  private w: number;
  private h: number;

  constructor(w = 1280, h = 720) {
    this.w = w; this.h = h;
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas2D 不可用');
    this.ctx = ctx;
  }

  paint(p: ProjectionRuntime, time: number, beatPulse: number, beatIndex: number, sectionIndex: number): void {
    const ctx = this.ctx;
    const dt = Math.min(0.05, Math.max(0.001, time - this.lastT || 0.016));
    this.lastT = time;
    const { w, h } = this;

    ctx.save();
    // 色相 / 强度 / 缩放
    ctx.filter = `hue-rotate(${p.hue}deg) brightness(${Math.min(1.5, 0.72 + p.intensity * 0.28)})`;
    ctx.translate(w / 2, h / 2);
    ctx.scale(p.zoom, p.zoom);
    ctx.translate(-w / 2, -h / 2);

    // 背景
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#05070f');
    bg.addColorStop(0.55, '#0a1428');
    bg.addColorStop(1, '#0d1b33');
    ctx.fillStyle = bg;
    ctx.fillRect(-w * 0.2, -h * 0.2, w * 1.4, h * 1.4);

    switch (p.scene) {
      case 'ink': this.sceneInk(time, beatPulse); break;
      case 'lantern': this.sceneLantern(time, beatPulse, beatIndex, dt); break;
      case 'dragon': this.sceneDragon(time, beatPulse); break;
      case 'stars': this.sceneStars(time, beatPulse); break;
      case 'finale': this.sceneFinale(time, beatPulse, beatIndex, dt); break;
      case 'title':
      default: this.sceneTitle(time, beatPulse, sectionIndex); break;
    }

    // 暗角
    ctx.filter = 'none';
    const vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, h * 0.85);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // 烟花粒子统一更新/绘制(各场景产生的粒子在此结算)
    this.drawFireworks(dt);
  }

  // ---------------- 标题 ----------------
  private sceneTitle(time: number, pulse: number, sectionIndex: number): void {
    const ctx = this.ctx; const { w, h } = this;
    const act = Math.min(2, Math.max(0, sectionIndex));
    const title = ACT_TITLES[act];
    // 光晕月
    const mg = ctx.createRadialGradient(w * 0.78, h * 0.26, 10, w * 0.78, h * 0.26, 190);
    mg.addColorStop(0, `rgba(244,241,224,${0.5 + pulse * 0.2})`);
    mg.addColorStop(0.25, 'rgba(220,230,255,0.18)');
    mg.addColorStop(1, 'rgba(220,230,255,0)');
    ctx.fillStyle = mg;
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); ctx.arc(w * 0.78, h * 0.26, 52, 0, Math.PI * 2);
    ctx.fillStyle = '#f2eedd'; ctx.fill();

    // 远山
    this.ridge(h * 0.62, 90, '#101d31', time * 0.02, 3);
    this.ridge(h * 0.72, 70, '#0b1526', time * 0.03 + 2, 5);

    // 主标题(字卡片段内始终完整显示, 便于任意时刻 scrub 与截图)
    const appear = 1;
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(120,190,255,0.8)';
    ctx.shadowBlur = 30 + pulse * 26;
    ctx.fillStyle = '#f6f1e2';
    ctx.font = 'bold 118px "STKaiti","KaiTi","STSong","SimSun",serif';
    ctx.fillText(title.main, w / 2, h * 0.46);
    ctx.shadowBlur = 0;
    ctx.font = '34px "Microsoft YaHei",sans-serif';
    ctx.fillStyle = 'rgba(210,230,255,0.92)';
    ctx.fillText(title.sub, w / 2, h * 0.56);
    // 印章
    const sx = w / 2 + 210, sy = h * 0.46 - 96;
    ctx.fillStyle = '#c8342b';
    ctx.fillRect(sx, sy, 58, 58);
    ctx.fillStyle = '#ffe9e0';
    ctx.font = 'bold 30px "STKaiti","KaiTi",serif';
    ctx.fillText('夜秀', sx + 29, sy + 40);
    ctx.restore();

    // 底部水纹
    this.waterBands(time, ['rgba(120,180,230,0.10)', 'rgba(120,180,230,0.06)']);
  }

  // ---------------- 水墨江南 ----------------
  private sceneInk(time: number, pulse: number): void {
    const ctx = this.ctx; const { w, h } = this;
    // 月
    const mx = w * 0.72, my = h * 0.24;
    const mg = ctx.createRadialGradient(mx, my, 8, mx, my, 220);
    mg.addColorStop(0, `rgba(240,244,255,${0.55 + pulse * 0.15})`);
    mg.addColorStop(0.3, 'rgba(190,215,255,0.16)');
    mg.addColorStop(1, 'rgba(190,215,255,0)');
    ctx.fillStyle = mg; ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); ctx.arc(mx, my, 46, 0, Math.PI * 2);
    ctx.fillStyle = '#eef2fb'; ctx.fill();
    // 月中淡墨
    ctx.beginPath(); ctx.arc(mx - 12, my - 8, 9, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(160,175,200,0.25)'; ctx.fill();

    // 三层远山
    this.ridge(h * 0.5, 120, 'rgba(38,58,84,0.85)', time * 0.015, 2);
    this.ridge(h * 0.6, 90, 'rgba(22,38,60,0.95)', time * 0.025 + 1.7, 4);
    this.ridge(h * 0.7, 60, '#0c1828', time * 0.04 + 3.1, 7);

    // 拱桥
    const bx = w * 0.3, by = h * 0.72;
    ctx.strokeStyle = '#0a1322'; ctx.lineWidth = 14; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(bx, by, 120, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
    ctx.lineWidth = 6;
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI * 1.08 + (i / 8) * Math.PI * 0.84;
      const px = bx + Math.cos(a) * 120, py = by + Math.sin(a) * 120;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py + 26); ctx.stroke();
    }

    // 孤舟 + 灯笼
    const boatX = w * 0.62 + Math.sin(time * 0.25) * 26;
    const boatY = h * 0.8;
    ctx.fillStyle = '#070d18';
    ctx.beginPath();
    ctx.moveTo(boatX - 70, boatY); ctx.quadraticCurveTo(boatX, boatY + 26, boatX + 70, boatY);
    ctx.quadraticCurveTo(boatX, boatY + 8, boatX - 70, boatY); ctx.fill();
    ctx.strokeStyle = '#070d18'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(boatX, boatY); ctx.lineTo(boatX, boatY - 70); ctx.stroke();
    this.drawLantern(boatX, boatY - 58, 12, '#ffb347', time, pulse);

    // 漂移雾带
    for (let i = 0; i < 5; i++) {
      const y = h * (0.55 + i * 0.07);
      const x = ((time * (8 + i * 3) + i * 360) % (w + 500)) - 250;
      const g = ctx.createRadialGradient(x, y, 10, x, y, 260);
      g.addColorStop(0, 'rgba(205,225,240,0.10)');
      g.addColorStop(1, 'rgba(205,225,240,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y, 280, 34, 0, 0, Math.PI * 2); ctx.fill();
    }
    this.waterBands(time, ['rgba(140,190,235,0.12)', 'rgba(140,190,235,0.07)', 'rgba(140,190,235,0.04)']);
  }

  // ---------------- 灯火市集 ----------------
  private sceneLantern(time: number, pulse: number, beatIndex: number, dt: number): void {
    const ctx = this.ctx; const { w, h } = this;
    // 暖色夜空
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#1a0b1e');
    sky.addColorStop(0.6, '#2a1220');
    sky.addColorStop(1, '#3a1a18');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);

    // 远处古镇屋顶剪影
    ctx.fillStyle = '#12080f';
    for (let i = 0; i < 14; i++) {
      const x = (i / 13) * w;
      const bw = 90 + hash01(i * 7) * 70;
      const bh = 90 + hash01(i * 13) * 120;
      const y = h * 0.78;
      ctx.fillRect(x - bw / 2, y - bh, bw, bh + 40);
      // 飞檐
      ctx.beginPath();
      ctx.moveTo(x - bw / 2 - 16, y - bh);
      ctx.quadraticCurveTo(x, y - bh - 34, x + bw / 2 + 16, y - bh);
      ctx.lineTo(x + bw / 2, y - bh + 8);
      ctx.lineTo(x - bw / 2, y - bh + 8);
      ctx.closePath(); ctx.fill();
      // 窗光
      ctx.fillStyle = `rgba(255,190,90,${0.5 + pulse * 0.3})`;
      for (let wy = 0; wy < 3; wy++) for (let wx = 0; wx < 3; wx++) {
        if (hash01(i * 31 + wy * 7 + wx) > 0.45) ctx.fillRect(x - bw / 3 + wx * (bw / 3), y - bh + 24 + wy * 34, 12, 18);
      }
      ctx.fillStyle = '#12080f';
    }

    // 成排灯笼(悬挂, 摇摆)
    const rows = [
      { y: h * 0.16, n: 9, s: 20, c: '#ff5a4e' },
      { y: h * 0.27, n: 12, s: 15, c: '#ffb347' },
      { y: h * 0.4, n: 14, s: 12, c: '#ff6b6b' },
    ];
    rows.forEach((row, ri) => {
      for (let i = 0; i < row.n; i++) {
        const x = ((i + 0.5) / row.n) * w;
        const sway = Math.sin(time * 1.4 + i * 0.8 + ri) * 10;
        // 挂绳
        ctx.strokeStyle = 'rgba(60,30,20,0.8)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, row.y - 46); ctx.lineTo(x + sway, row.y); ctx.stroke();
        this.drawLantern(x + sway, row.y + row.s, row.s, row.c, time + i, pulse);
      }
    });

    // 节拍烟花
    if (beatIndex % 2 === 0 && this.fw.length < 260) {
      const seed = beatIndex * 12.9898;
      if (hash01(seed) > 0.35) {
        const fx = w * (0.15 + hash01(seed + 1) * 0.7);
        const fy = h * (0.12 + hash01(seed + 2) * 0.3);
        const cols = ['#ffd27a', '#ff6b6b', '#ff9d5c', '#ffe9a8', '#ff7ad9'];
        const col = cols[Math.floor(hash01(seed + 3) * cols.length)];
        const n = 46;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const sp = 60 + hash01(seed + k) * 130;
          this.fw.push({
            x: fx, y: fy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
            life: 1.1 + hash01(k + seed) * 0.5, maxLife: 1.6, color: col, size: 2 + hash01(k) * 2,
          });
        }
      }
    }
    this.waterBands(time, ['rgba(255,170,80,0.14)', 'rgba(255,90,90,0.08)']);
  }

  // ---------------- 龙腾水舞 ----------------
  private sceneDragon(time: number, pulse: number): void {
    const ctx = this.ctx; const { w, h } = this;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#070b1e');
    bg.addColorStop(0.6, '#101a3e');
    bg.addColorStop(1, '#1b1440');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    // 云气
    for (let i = 0; i < 8; i++) {
      const x = ((time * 14 + i * 220) % (w + 400)) - 200;
      const y = h * (0.2 + hash01(i * 3) * 0.55);
      const g = ctx.createRadialGradient(x, y, 10, x, y, 200);
      g.addColorStop(0, 'rgba(150,170,255,0.10)');
      g.addColorStop(1, 'rgba(150,170,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y, 220, 40, 0, 0, Math.PI * 2); ctx.fill();
    }

    // 龙珠
    const pearlX = w * 0.82 + Math.sin(time * 0.8) * 14;
    const pearlY = h * 0.34 + Math.cos(time * 1.1) * 10;
    const pg = ctx.createRadialGradient(pearlX, pearlY, 2, pearlX, pearlY, 90 + pulse * 30);
    pg.addColorStop(0, 'rgba(255,255,220,1)');
    pg.addColorStop(0.25, 'rgba(255,220,120,0.8)');
    pg.addColorStop(1, 'rgba(255,180,60,0)');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(pearlX, pearlY, 90 + pulse * 30, 0, Math.PI * 2); ctx.fill();

    // 龙脊路径
    const pts: { x: number; y: number }[] = [];
    const N = 60;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const x = -120 + u * (w + 240);
      const y = h * 0.52
        + Math.sin(u * Math.PI * 3.2 + time * 1.15) * h * 0.16
        + Math.sin(u * Math.PI * 9 - time * 2.2) * 26;
      pts.push({ x, y });
    }
    // 身体(渐粗 + 渐变描边)
    ctx.lineCap = 'round';
    for (let i = N; i > 0; i--) {
      const u = i / N;
      const p0 = pts[i], p1 = pts[i - 1];
      const width = 8 + u * 46;
      const grad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      const hueShift = Math.sin(time * 0.5) * 20;
      grad.addColorStop(0, `hsl(${190 + hueShift + u * 60}, 85%, ${55 + pulse * 8}%)`);
      grad.addColorStop(1, `hsl(${260 + hueShift}, 80%, 60%)`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    }
    // 鳞片 / 背鳍
    for (let i = 4; i < N - 2; i += 2) {
      const p = pts[i];
      const u = i / N;
      const r = 5 + u * 12;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.10 + 0.12 * pulse})`; ctx.fill();
      // 背鳍
      const dir = i < N - 1 ? Math.atan2(pts[i + 1].y - p.y, pts[i + 1].x - p.x) : 0;
      ctx.save(); ctx.translate(p.x, p.y - widthAt(u) * 0.5); ctx.rotate(dir + Math.PI / 2);
      ctx.fillStyle = '#ffd27a';
      ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(0, -22 - u * 14); ctx.lineTo(7, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // 龙头(前端 = pts[N])
    const head = pts[N];
    const prev = pts[N - 3];
    const ang = Math.atan2(head.y - prev.y, head.x - prev.x);
    ctx.save();
    ctx.translate(head.x, head.y);
    ctx.rotate(ang);
    const hg = ctx.createRadialGradient(10, 0, 6, 10, 0, 70);
    hg.addColorStop(0, '#bff3ff'); hg.addColorStop(0.6, '#4db8ff'); hg.addColorStop(1, '#2b5bd6');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.ellipse(18, 0, 52, 34, 0, 0, Math.PI * 2); ctx.fill();
    // 吻部
    ctx.beginPath(); ctx.ellipse(58, 6, 26, 16, 0, 0, Math.PI * 2); ctx.fill();
    // 角
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(0, -26); ctx.quadraticCurveTo(-14, -60, -34, -66); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(14, -28); ctx.quadraticCurveTo(10, -62, -8, -74); ctx.stroke();
    // 眼
    ctx.fillStyle = '#fff7d6'; ctx.beginPath(); ctx.arc(30, -12, 8 + pulse * 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1a0b2e'; ctx.beginPath(); ctx.arc(32, -12, 4, 0, Math.PI * 2); ctx.fill();
    // 须
    ctx.strokeStyle = 'rgba(255,220,150,0.9)'; ctx.lineWidth = 3;
    const wv = Math.sin(time * 3) * 14;
    ctx.beginPath(); ctx.moveTo(70, 8); ctx.quadraticCurveTo(110, 30 + wv, 150, 10 + wv); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(66, 16); ctx.quadraticCurveTo(100, 60 - wv, 140, 50 - wv); ctx.stroke();
    ctx.restore();

    this.waterBands(time, ['rgba(120,160,255,0.12)', 'rgba(180,120,255,0.08)']);
  }

  // ---------------- 星河 ----------------
  private sceneStars(time: number, pulse: number): void {
    const ctx = this.ctx; const { w, h } = this;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#02030a');
    bg.addColorStop(1, '#0a1030');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    // 银河带
    ctx.save();
    ctx.translate(w * 0.5, h * 0.42); ctx.rotate(-0.5);
    const mw = ctx.createLinearGradient(0, -160, 0, 160);
    mw.addColorStop(0, 'rgba(120,140,255,0)');
    mw.addColorStop(0.5, 'rgba(180,200,255,0.16)');
    mw.addColorStop(1, 'rgba(120,140,255,0)');
    ctx.fillStyle = mw; ctx.fillRect(-w, -160, w * 2, 320);
    ctx.restore();
    // 星
    for (let i = 0; i < 320; i++) {
      const x = hash01(i * 1.7) * w;
      const y = hash01(i * 3.1 + 9) * h * 0.9;
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(time * (0.6 + hash01(i) * 2) + i));
      const r = 0.6 + hash01(i * 7) * 1.8;
      ctx.fillStyle = `rgba(255,255,255,${tw * (0.5 + pulse * 0.3)})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      if (r > 1.9) {
        ctx.strokeStyle = `rgba(200,220,255,${tw * 0.5})`; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - r * 4, y); ctx.lineTo(x + r * 4, y);
        ctx.moveTo(x, y - r * 4); ctx.lineTo(x, y + r * 4); ctx.stroke();
      }
    }
    // 流星
    const shoot = (time % 7);
    if (shoot < 1.2) {
      const sx = w * (0.2 + hash01(42) * 0.6), sy = h * 0.15 + hash01(43) * h * 0.2;
      const k = shoot / 1.2;
      const x2 = sx + k * 260, y2 = sy + k * 120;
      const lg = ctx.createLinearGradient(sx, sy, x2, y2);
      lg.addColorStop(0, 'rgba(255,255,255,0)');
      lg.addColorStop(1, 'rgba(255,255,255,0.9)');
      ctx.strokeStyle = lg; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x2, y2); ctx.stroke();
    }
    // 大行星
    const px = w * 0.8, py = h * 0.72;
    const pg = ctx.createRadialGradient(px - 14, py - 14, 6, px, py, 70);
    pg.addColorStop(0, '#ffe9c4'); pg.addColorStop(0.7, '#d99a5b'); pg.addColorStop(1, '#7a4a2b');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, 46, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,170,0.5)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.ellipse(px, py, 78, 18, -0.35, 0, Math.PI * 2); ctx.stroke();
    this.waterBands(time, ['rgba(140,170,255,0.10)']);
  }

  // ---------------- 终章 ----------------
  private sceneFinale(time: number, pulse: number, beatIndex: number, dt: number): void {
    const ctx = this.ctx; const { w, h } = this;
    const bg = ctx.createRadialGradient(w / 2, h / 2, 60, w / 2, h / 2, w * 0.7);
    bg.addColorStop(0, '#3a1f12');
    bg.addColorStop(0.5, '#1c1030');
    bg.addColorStop(1, '#070512');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

    // 旋转放射光
    ctx.save();
    ctx.translate(w / 2, h * 0.46);
    ctx.rotate(time * 0.12);
    for (let i = 0; i < 24; i++) {
      ctx.rotate((Math.PI * 2) / 24);
      const rg = ctx.createLinearGradient(0, 0, w * 0.7, 0);
      rg.addColorStop(0, `rgba(255,210,120,${0.16 + pulse * 0.12})`);
      rg.addColorStop(1, 'rgba(255,210,120,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w * 0.7, -26); ctx.lineTo(w * 0.7, 26); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    // 中心光球
    const cg = ctx.createRadialGradient(w / 2, h * 0.46, 4, w / 2, h * 0.46, 200 + pulse * 60);
    cg.addColorStop(0, `rgba(255,255,255,${0.9})`);
    cg.addColorStop(0.2, `rgba(255,224,150,${0.7 + pulse * 0.3})`);
    cg.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = cg;
    ctx.beginPath(); ctx.arc(w / 2, h * 0.46, 200 + pulse * 60, 0, Math.PI * 2); ctx.fill();

    // 密集烟花(每拍)
    if (this.fw.length < 420) {
      const seed = beatIndex * 7.77 + time;
      for (let b = 0; b < 2; b++) {
        const fx = w * (0.12 + hash01(seed + b * 3) * 0.76);
        const fy = h * (0.1 + hash01(seed + b * 5) * 0.4);
        const cols = ['#ffd27a', '#ff6b6b', '#7fd4ff', '#c79bff', '#8affc1', '#ffffff'];
        const col = cols[Math.floor(hash01(seed + b * 9) * cols.length)];
        for (let k = 0; k < 40; k++) {
          const a = (k / 40) * Math.PI * 2 + hash01(k) * 0.2;
          const sp = 70 + hash01(seed + k * 2) * 150;
          this.fw.push({ x: fx, y: fy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1.2, maxLife: 1.5, color: col, size: 2 + hash01(k) * 2.5 });
        }
      }
    }

    // 飘金屑
    for (let i = 0; i < 90; i++) {
      const x = (hash01(i * 3) * w + time * (20 + hash01(i) * 40)) % w;
      const y = (hash01(i * 7) * h + time * (30 + hash01(i * 2) * 60)) % h;
      ctx.fillStyle = `rgba(255,220,140,${0.5 + 0.5 * Math.sin(time * 3 + i)})`;
      ctx.fillRect(x, y, 3, 6);
    }
    this.waterBands(time, ['rgba(255,210,120,0.16)', 'rgba(180,140,255,0.10)']);
  }

  // ---------------- 共用绘制 ----------------
  private ridge(baseY: number, amp: number, color: string, phase: number, seed: number): void {
    const ctx = this.ctx; const { w, h } = this;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-20, h);
    for (let x = -20; x <= w + 20; x += 18) {
      const y = baseY
        - Math.abs(Math.sin(x * 0.006 + phase + seed)) * amp
        - Math.sin(x * 0.021 + phase * 2 + seed * 2) * amp * 0.25;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 20, h);
    ctx.closePath();
    ctx.fill();
  }

  private drawLantern(x: number, y: number, r: number, color: string, time: number, pulse: number): void {
    const ctx = this.ctx;
    const glow = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 3.2);
    glow.addColorStop(0, color + 'cc');
    glow.addColorStop(1, color + '00');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(x, y, r * 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.ellipse(x, y, r * 0.85, r, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,240,200,0.85)';
    ctx.beginPath(); ctx.ellipse(x, y - r * 0.1, r * 0.4, r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#7a2b1e'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - r * 0.7, y - r * 0.8); ctx.lineTo(x + r * 0.7, y - r * 0.8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - r * 0.7, y + r * 0.8); ctx.lineTo(x + r * 0.7, y + r * 0.8); ctx.stroke();
    // 穗
    ctx.strokeStyle = `rgba(255,200,90,${0.7 + pulse * 0.3})`; ctx.lineWidth = 2;
    const sw = Math.sin(time * 2.4) * 3;
    ctx.beginPath(); ctx.moveTo(x, y + r); ctx.lineTo(x + sw, y + r * 2.1); ctx.stroke();
  }

  private waterBands(time: number, colors: string[]): void {
    const ctx = this.ctx; const { w, h } = this;
    colors.forEach((col, ci) => {
      ctx.strokeStyle = col; ctx.lineWidth = 2 + ci;
      for (let i = 0; i < 14; i++) {
        const y = h * (0.82 + ci * 0.05) + i * 7;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 24) {
          const yy = y + Math.sin(x * 0.02 + time * (1.2 + ci) + i) * 4;
          if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
    });
  }

  private drawFireworks(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.fw) {
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += 90 * dt;
      p.vx *= 0.985;
      const a = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.5 + a * 0.5), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.fw = this.fw.filter((p) => p.life > 0);
    if (this.fw.length > 600) this.fw.splice(0, this.fw.length - 600);
  }

  /** 供外部在画布上叠加文字(可选) */
  get size(): { w: number; h: number } { return { w: this.w, h: this.h }; }
}

function widthAt(u: number): number { return 8 + u * 46; }
