// ============================================================
// 页面 5: 预演 —— WebGPU 实时舞台
//  20 万水滴粒子 / 水幕投影映射 / 风致破碎 / 观众席机位 / 对齐监测
//  无 WebGPU 时自动降级 Canvas2D 兼容渲染器
// ============================================================
import { h, btn, sliderField, toast } from '../dom';
import { store } from '../store';
import { createTransportBar } from '../transportbar';
import { WebGPURenderer, OrbitRig, type CameraPose } from '../../gpu/renderer';
import { Fallback2DRenderer } from '../../gpu/fallback2d';
import { evaluateRuntime, activeCameraCue, alignmentReport } from '../../core/timeline';
import { breakupFromWind, windDirVector } from '../../core/math';
import { transport } from '../../core/transport';
import { rehearsalRegistry } from '../registry';
import type { RuntimeState, WindState } from '../../core/types';
import { formatClock } from '../../core/types';

type AnyRenderer = WebGPURenderer | Fallback2DRenderer;

export function mountRehearsal(host: HTMLElement): () => void {
  const show = store.current!;
  const rig = new OrbitRig();
  rig.flyTo({ eye: { x: 0, y: 20, z: 40 }, target: { x: 0, y: 6, z: -4 }, fovDeg: 55 }, 0.01);

  // ---------------- 舞台 ----------------
  const gpuCanvas = h('canvas', { class: 'stage-canvas' }) as HTMLCanvasElement;
  const fbCanvas = h('canvas', { class: 'stage-canvas', style: { display: 'none' } }) as HTMLCanvasElement;

  const fpsVal = h('span', { class: 'hud-big', id: 'hud-fps' }, ['--']);
  const frameVal = h('span', { class: 'hud-label' }, ['帧时 -- ms']);
  const particleVal = h('span', { class: 'hud-row' }, ['粒子 ', h('b', { style: { color: 'var(--accent)' }, id: 'hud-particles' }, ['200,000'])]);
  const gpuVal = h('span', { class: 'hud-label', id: 'hud-gpu' }, ['初始化中…']);
  const alignVal = h('span', { class: 'hud-row align-readout', id: 'hud-align' }, ['对齐 -- ms']);
  const sectionVal = h('span', { class: 'hud-row' }, ['当前幕次 ', h('b', { id: 'hud-section', style: { color: 'var(--gold)' } }, ['第一幕'])]);
  const breakupBar = h('i', { style: { width: '0%' } });
  const breakupVal = h('span', { class: 'hud-label', id: 'hud-breakup-text' }, ['破碎度 0%']);
  const hud = h('div', { class: 'stage-hud' }, [
    h('div', { class: 'hud-card' }, [
      h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [fpsVal, frameVal]),
      h('div', { style: { height: '6px' } }),
      particleVal,
      h('div', { style: { height: '4px' } }),
      alignVal,
      h('div', { style: { height: '4px' } }),
      sectionVal,
    ]),
    h('div', { class: 'hud-card' }, [
      h('div', { class: 'hud-row', style: { marginBottom: '5px' } }, [h('span', { class: 'hud-label' }, ['风致画面破碎']), breakupVal]),
      h('div', { class: 'hud-bar wind' }, [breakupBar]),
      h('div', { class: 'hud-label', id: 'hud-wind' , style: { marginTop: '5px' } }, ['风 3.2 m/s · 210°']),
    ]),
    h('div', { class: 'hud-card' }, [gpuVal]),
  ]);

  const monCanvasHost = h('div', { class: 'stage-monitor' }, [
    h('div', { class: 'mon-head' }, [h('span', null, ['投影信号源 · 1280×720']), h('span', { class: 'tag accent', style: { padding: '0 6px' } }, ['LIVE'])]),
  ]);
  const loading = h('div', {
    style: { position: 'absolute', inset: 0, zIndex: 20, display: 'grid', placeItems: 'center', background: 'rgba(4,6,13,0.82)', color: 'var(--txt-dim)', flexDirection: 'column', gap: '12px' },
  }, [h('div', { style: { fontSize: '30px' } }, ['🌊']), h('div', { id: 'loading-text' }, ['正在初始化 WebGPU 粒子与水幕…'])]);

  const stage = h('div', { class: 'stage' }, [gpuCanvas, fbCanvas, hud, monCanvasHost, loading]);

  // ---------------- 右侧控制 ----------------
  let camMode: 'cue' | 'manual' = 'cue';
  let currentCueVp: string | null = null;
  const viewGrid = h('div', { class: 'view-grid' });
  const viewBtns: { id: string; el: HTMLElement }[] = [];
  const addViewBtn = (id: string, label: string, onClick: () => void) => {
    const b = h('button', { class: 'view-btn', onClick }, [label]);
    viewGrid.append(b);
    viewBtns.push({ id, el: b });
    return b;
  };
  addViewBtn('free', '🎥 自由环绕', () => { camMode = 'manual'; rig.takeOver(); syncViewBtns('free'); });
  show.venue.viewpoints.forEach((vp) => {
    addViewBtn(vp.id, `📍 ${vp.name}`, () => {
      camMode = 'manual';
      rig.flyTo({ eye: { x: vp.x, y: vp.y, z: vp.z }, target: { x: vp.tx, y: vp.ty, z: vp.tz }, fovDeg: 55 }, 1.6);
      syncViewBtns(vp.id);
      toast(`机位: ${vp.name}`);
    });
  });
  const primaryPj = show.projectors.find((p) => p.primary) ?? show.projectors[0];
  if (primaryPj) {
    addViewBtn('projector', '📽 投影机视角', () => {
      camMode = 'manual';
      rig.flyTo({ eye: { x: primaryPj.x, y: primaryPj.y, z: primaryPj.z }, target: { x: primaryPj.tx, y: primaryPj.ty, z: primaryPj.tz }, fovDeg: primaryPj.fovDeg }, 1.6);
      syncViewBtns('projector');
      toast('投影机机位: 可直接核对投影映射');
    });
  }
  const cueBtn = btn('🎬 跟随时间轴机位编排', () => { camMode = 'cue'; syncViewBtns('cue'); toast('已切换为跟随编排机位'); }, { small: true, primary: true });
  const syncViewBtns = (active: string) => viewBtns.forEach((b) => b.el.classList.toggle('active', b.id === active));

  // 风场控制(拖动即切换手动覆盖)
  const windCtl: WindState = { ...show.wind };
  let manualWind = false;
  const windSpeedRow = sliderField({
    label: '风速', value: windCtl.speed, min: 0, max: 16, step: 0.1, unit: 'm/s',
    onChange: (v) => { windCtl.speed = v; manualWind = true; },
  });
  const windDirRow = sliderField({
    label: '风向(去向)', value: windCtl.dirDeg, min: 0, max: 360, step: 1, unit: '°',
    onChange: (v) => { windCtl.dirDeg = v; manualWind = true; },
  });
  const windGustRow = sliderField({
    label: '阵风系数', value: windCtl.gust, min: 0, max: 1, step: 0.01,
    onChange: (v) => { windCtl.gust = v; manualWind = true; },
  });
  const windPresets = h('div', { class: 'pill-row' }, [
    btn('无风 0', () => { applyWindPreset(0, windCtl.dirDeg, 0); }, { small: true, ghost: true }),
    btn('微风 3', () => { applyWindPreset(3, 210, 0.2); }, { small: true, ghost: true }),
    btn('大风 9', () => { applyWindPreset(9, 300, 0.6); }, { small: true, ghost: true }),
    btn('狂风 13', () => { applyWindPreset(13, 315, 0.9); }, { small: true, danger: true }),
  ]);
  function applyWindPreset(speed: number, dir: number, gust: number): void {
    windCtl.speed = speed; windCtl.dirDeg = dir; windCtl.gust = gust; manualWind = true;
    (windSpeedRow.input as HTMLInputElement).value = String(speed);
    (windDirRow.input as HTMLInputElement).value = String(dir);
    (windGustRow.input as HTMLInputElement).value = String(gust);
    windSpeedRow.valueEl.textContent = `${speed}m/s`;
    windDirRow.valueEl.textContent = `${dir}°`;
    windGustRow.valueEl.textContent = gust.toFixed(2);
  }
  const followWindBtn = btn('↩ 恢复编排联动风场', () => { manualWind = false; toast('风场已恢复为时间轴风场片段驱动'); }, { small: true, ghost: true });

  // 性能设置
  const particleSelect = h('select', { class: 'select', onChange: (e: Event) => {
    const n = Number((e.target as HTMLSelectElement).value);
    show.quality.particleCount = n;
    if (renderer && 'activeCount' in renderer) (renderer as WebGPURenderer).activeCount = n;
    store.commit();
    particleVal.querySelector('b')!.textContent = n.toLocaleString();
    toast(`绘制粒子数切换为 ${n.toLocaleString()}`);
  } }, [
    h('option', { value: 200000, selected: true }, ['200,000 (需求基准)']),
    h('option', { value: 120000 }, ['120,000 (流畅)']),
    h('option', { value: 60000 }, ['60,000 (兼容)']),
  ]);
  const scaleSelect = h('select', { class: 'select', onChange: (e: Event) => {
    show.quality.renderScale = Number((e.target as HTMLSelectElement).value);
    renderer?.resize();
  } }, [
    h('option', { value: '1', selected: true }, ['渲染分辨率 100%']),
    h('option', { value: '0.75' }, ['75% (性能优先)']),
  ]);
  const alignReport = alignmentReport(show);
  const alignCard = h('div', { class: 'music-card' }, [
    h('div', { class: 'section-title', style: { marginTop: 0 } }, ['编排对齐']),
    h('div', { class: 'beat-stat' }, [h('span', null, ['片段-节拍偏差']), h('b', { class: alignReport.pass ? 'align-ok' : 'align-bad' }, [`${alignReport.maxMs.toFixed(2)} ms`])]),
    h('div', { class: 'beat-stat' }, [h('span', null, ['节拍点总数']), h('b', null, [String(alignReport.beatCount)])]),
    h('div', { class: 'beat-stat' }, [h('span', null, ['目标']), h('span', { class: `tag ${alignReport.pass ? 'ok' : 'err'}` }, [alignReport.pass ? '✓ < 1 帧(16.7ms)' : '✗ 未达标'])]),
  ]);

  const side = h('aside', { class: 'reh-side panel' }, [
    h('div', { class: 'panel-head' }, ['预演控制台']),
    h('div', { class: 'panel-body' }, [
      h('div', { class: 'section-title', style: { marginTop: 0 } }, ['观众席视角']),
      viewGrid,
      h('div', { style: { margin: '8px 0' } }, [cueBtn]),
      h('div', { class: 'section-title' }, ['风场 → 画面破碎']),
      windSpeedRow.row, windDirRow.row, windGustRow.row,
      windPresets,
      h('div', { style: { marginTop: '8px' } }, [followWindBtn]),
      h('div', { class: 'section-title' }, ['性能']),
      h('label', { class: 'field' }, [h('span', { class: 'field-label' }, ['水滴粒子数']), particleSelect]),
      h('label', { class: 'field' }, [h('span', { class: 'field-label' }, ['渲染缩放']), scaleSelect]),
      alignCard,
      h('div', { class: 'music-card', style: { marginTop: '10px' } }, [
        h('div', { class: 'section-title', style: { marginTop: 0 } }, ['操作']),
        h('div', { style: { fontSize: '12px', color: 'var(--txt-dim)', lineHeight: 1.9 } }, [
          '• 左键拖拽: 环绕旋转\n• 滚轮: 推拉距离\n• 右键/Shift+拖拽: 平移\n• 空格: 播放/暂停\n• 切换机位可模拟观众席视角',
        ].map((t) => h('div', null, [t]))),
      ]),
    ]),
  ]);

  const transportBar = createTransportBar({ segmentJumps: true });
  const root = h('div', { class: 'page active reh-page' }, [transportBar.root, h('div', { class: 'reh-main' }, [stage, side])]);
  host.append(root);

  // ---------------- 相机交互 ----------------
  const activeCanvas = () => (rendererKind === 'webgpu' ? gpuCanvas : fbCanvas);
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchDist = 0;
  gpuCanvas.addEventListener('pointerdown', onPointerDown);
  fbCanvas.addEventListener('pointerdown', onPointerDown);
  function onPointerDown(e: PointerEvent): void {
    const c = e.currentTarget as HTMLCanvasElement;
    c.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    camMode = 'manual'; syncViewBtns('free');
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    c.addEventListener('pointermove', onPointerMove);
    c.addEventListener('pointerup', onPointerUp);
    c.addEventListener('pointercancel', onPointerUp);
  }
  function onPointerMove(e: PointerEvent): void {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      rig.zoom((pinchDist - d) * 2.2);
      pinchDist = d;
    } else if (e.button === 2 || e.shiftKey) {
      rig.pan(dx, dy);
    } else {
      rig.rotate(dx, dy);
    }
  }
  function onPointerUp(e: PointerEvent): void {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    const c = e.currentTarget as HTMLCanvasElement;
    c.removeEventListener('pointermove', onPointerMove);
    c.removeEventListener('pointerup', onPointerUp);
    c.removeEventListener('pointercancel', onPointerUp);
  }
  const wheelHandler = (e: WheelEvent) => { e.preventDefault(); rig.zoom(e.deltaY); };
  gpuCanvas.addEventListener('wheel', wheelHandler, { passive: false });
  fbCanvas.addEventListener('wheel', wheelHandler, { passive: false });
  const ctxMenu = (e: Event) => e.preventDefault();
  gpuCanvas.addEventListener('contextmenu', ctxMenu);
  fbCanvas.addEventListener('contextmenu', ctxMenu);

  // ---------------- 渲染器初始化 ----------------
  let renderer: AnyRenderer | null = null;
  let rendererKind: 'webgpu' | 'canvas2d' = 'webgpu';
  let raf = 0;
  let lastNow = performance.now();
  let hudTimer = 0;
  let firstFrame = false;
  let disposed = false;

  async function initRenderer(): Promise<void> {
    try {
      const r = new WebGPURenderer(gpuCanvas, show);
      await r.init();
      renderer = r;
      rendererKind = 'webgpu';
      gpuVal.textContent = `⚡ ${r.gpuName}`;
      particleVal.querySelector('b')!.textContent = r.activeCount.toLocaleString();
    } catch (e) {
      console.warn('WebGPU 初始化失败, 降级 Canvas2D:', e);
      rendererKind = 'canvas2d';
      gpuCanvas.style.display = 'none';
      fbCanvas.style.display = 'block';
      const f = new Fallback2DRenderer(fbCanvas, show);
      await f.init();
      renderer = f;
      gpuVal.textContent = `🖌 ${f.gpuName}`;
      particleVal.querySelector('b')!.textContent = f.particleCount.toLocaleString();
      toast('当前环境无 WebGPU，已启用 Canvas2D 兼容预演', 'info');
    }
    monCanvasHost.append(renderer.painter.canvas);
    renderer.painter.canvas.style.width = '100%';
    renderer.painter.canvas.style.display = 'block';
    (document.getElementById('loading-text') ?? loading).textContent = '渲染器就绪';
    loading.style.display = 'none';
    rehearsalRegistry.current = {
      fps: renderer.fps, particleCount: show.quality.particleCount, activeCount: (renderer as WebGPURenderer).activeCount ?? renderer.particleCount,
      gpuName: (renderer as WebGPURenderer).gpuName ?? 'Canvas2D', rendererKind, maxAlignMs: 0, breakup: 0, time: 0,
    };
    startLoop();
  }

  function startLoop(): void {
    const loop = (nowMs: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastNow) / 1000));
      lastNow = nowMs;
      const t = transport.now();
      transport.trackAlign(t);

      const state: RuntimeState = evaluateRuntime(show, t);

      // 机位编排跟随
      if (camMode === 'cue') {
        const cue = activeCameraCue(show, t);
        const vpId = cue?.viewpointId ?? null;
        if (vpId !== currentCueVp) {
          currentCueVp = vpId;
          const vp = show.venue.viewpoints.find((v) => v.id === vpId);
          if (vp) rig.flyTo({ eye: { x: vp.x, y: vp.y, z: vp.z }, target: { x: vp.tx, y: vp.ty, z: vp.tz }, fovDeg: 55 }, cue?.duration ?? 2.5);
        }
      }

      // 手动风场覆盖
      if (manualWind) {
        const gustEff = clamp01(windCtl.gust * (0.65 + 0.35 * Math.sin(t * 0.9) * Math.sin(t * 0.37 + 1.3)));
        const wv = windDirVector(windCtl.dirDeg);
        state.wind.speed = windCtl.speed;
        state.wind.dirDeg = windCtl.dirDeg;
        state.wind.gust = gustEff;
        state.wind.dirX = wv.x; state.wind.dirZ = wv.z;
        state.wind.breakup = breakupFromWind(windCtl.speed, gustEff, true);
      }

      rig.update(dt);
      renderer?.render(state, rig.getPose(), dt);
      transport.setFps(renderer?.fps ?? 60);
      if (!firstFrame) { firstFrame = true; loading.style.display = 'none'; }

      // HUD 节流刷新
      hudTimer += dt;
      if (hudTimer > 0.2) {
        hudTimer = 0;
        const fps = renderer?.fps ?? 60;
        fpsVal.textContent = String(fps);
        fpsVal.style.color = fps >= 50 ? 'var(--ok)' : fps >= 30 ? 'var(--warn)' : 'var(--err)';
        frameVal.textContent = `帧时 ${(1000 / Math.max(1, fps)).toFixed(1)} ms · ${rendererKind === 'webgpu' ? 'WebGPU' : 'Canvas2D'}`;
        const a = transport.align;
        alignVal.innerHTML = `对齐过冲 <b class="${a.maxOverShootMs < 16.7 ? 'align-ok' : 'align-bad'}">${a.maxOverShootMs.toFixed(1)}ms</b> <span class="hud-label">/ 帧 16.7ms</span>`;
        const secNames = ['第一幕 · 水墨江南', '第二幕 · 灯火市集', '第三幕 · 龙腾水舞'];
        sectionVal.querySelector('b')!.textContent = secNames[state.sectionIndex] ?? '';
        breakupBar.style.width = `${Math.round(state.wind.breakup * 100)}%`;
        breakupVal.textContent = `破碎度 ${Math.round(state.wind.breakup * 100)}%`;
        document.getElementById('hud-wind')!.textContent =
          `风 ${state.wind.speed.toFixed(1)} m/s · ${Math.round(state.wind.dirDeg)}°${manualWind ? ' · 手动' : ' · 编排'}`;
        if (rehearsalRegistry.current) {
          rehearsalRegistry.current.fps = fps;
          rehearsalRegistry.current.maxAlignMs = a.maxOverShootMs;
          rehearsalRegistry.current.breakup = state.wind.breakup;
          rehearsalRegistry.current.time = t;
          rehearsalRegistry.current.activeCount = (renderer as WebGPURenderer)?.activeCount ?? (renderer as Fallback2DRenderer | null)?.particleCount ?? 0;
        }
      }
    };
    raf = requestAnimationFrame(loop);
  }

  void formatClock;
  void toast;
  void btn;

  initRenderer().catch((e) => {
    console.error(e);
    loading.innerHTML = `<div style="color:var(--err);padding:20px;text-align:center">渲染器初始化失败: ${String(e)}</div>`;
  });

  const onResize = () => { renderer?.resize(); };
  window.addEventListener('resize', onResize);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', onResize);
    gpuCanvas.removeEventListener('wheel', wheelHandler);
    fbCanvas.removeEventListener('wheel', wheelHandler);
    gpuCanvas.removeEventListener('contextmenu', ctxMenu);
    fbCanvas.removeEventListener('contextmenu', ctxMenu);
    transportBar.destroy();
    rehearsalRegistry.current = null;
    try { renderer?.dispose(); } catch { /* noop */ }
  };
}

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }
