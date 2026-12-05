// ============================================================
// 页面 4: 节目编排 —— 多轨时间轴 + 节拍网格 + 片段编辑
// 喷泉/灯光/激光/投影/机位/风场 六类轨道; 支持导入音乐自动标拍
// ============================================================
import { h, btn, sliderField, selectField, textField, toast, confirmDialog, modal } from '../dom';
import { store } from '../store';
import { createTransportBar } from '../transportbar';
import { detectBeats, rebuildGrid, buildProceduralBeatMap } from '../../core/beat';
import { alignmentReport } from '../../core/timeline';
import { db } from '../../core/db';
import { transport } from '../../core/transport';
import {
  CLIP_PARAMS, CLIP_KIND_LABEL, formatTime, uid, clamp,
  type Clip, type ClipKind, type Track,
} from '../../core/types';

const LABEL_W = 168;

export function mountTimeline(host: HTMLElement): () => void {
  const show = store.current!;
  let pxPerSec = 26;
  let snap = true;
  let selectedId: string | null = null;
  let busy = false;

  // ---------- 顶部工具行 ----------
  const snapBtn = btn('🎯 节拍吸附: 开', () => {
    snap = !snap;
    snapBtn.textContent = snap ? '🎯 节拍吸附: 开' : '🎯 节拍吸附: 关';
    snapBtn.classList.toggle('btn-primary', snap);
  }, { small: true, primary: true });
  const zoomOut = btn('－', () => { pxPerSec = clamp(pxPerSec / 1.3, 6, 90); renderTimeline(); }, { small: true, ghost: true, title: '缩小时间轴' });
  const zoomIn = btn('＋', () => { pxPerSec = clamp(pxPerSec * 1.3, 6, 90); renderTimeline(); }, { small: true, ghost: true, title: '放大时间轴' });
  const zoomLabel = h('span', { class: 'device-meta', style: { minWidth: '52px', textAlign: 'center', fontFamily: 'var(--mono)' } }, [`${pxPerSec} px/s`]);
  const followChk = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const alignBadge = h('span', { class: 'tag ok', id: 'tl-align-badge' }, ['对齐自检…']);

  const toolRow = h('div', { class: 'toolbar', style: { flex: '0 0 auto' } }, [
    snapBtn, zoomOut, zoomLabel, zoomIn,
    h('label', { class: 'check-row', style: { margin: 0, marginLeft: '8px' } }, [followChk, '播放跟随']),
    h('span', { class: 'spacer', style: { flex: 1 } }),
    alignBadge,
    btn('全部片段吸附节拍', () => snapAllClips(), { small: true }),
  ]);

  // ---------- 侧栏 ----------
  const sideBody = h('div', { class: 'panel-body' });
  const side = h('aside', { class: 'tl-side panel', style: { padding: 0 } }, [
    h('div', { class: 'panel-head', style: { padding: '10px 12px' } }, ['编排面板']),
    sideBody,
  ]);

  // ---------- 时间轴滚动区 ----------
  const scrollEl = h('div', { class: 'tl-scroll' });
  const inner = h('div', { class: 'tl-inner' });
  scrollEl.append(inner);
  const tlMain = h('div', { class: 'tl-main' }, [side, scrollEl]);

  const transportBar = createTransportBar({ segmentJumps: true });
  const root = h('div', { class: 'page active tl-page' }, [transportBar.root, toolRow, tlMain]);
  host.append(root);

  let playhead: HTMLElement | null = null;

  // ============================================================
  // 节拍工具
  // ============================================================
  function nearestBeatTime(t: number): number {
    const beats = show.music.beatMap.beats;
    let lo = 0, hi = beats.length - 1;
    if (t <= beats[0]) return beats[0];
    if (t >= beats[hi]) return beats[hi];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (beats[mid] <= t) lo = mid + 1; else hi = mid;
    }
    const b1 = beats[lo];
    const b0 = beats[lo - 1];
    return Math.abs(t - b0) <= Math.abs(b1 - t) ? b0 : b1;
  }

  function snapTime(t: number): number {
    if (!snap) return Math.round(t * 100) / 100;
    return Math.round(nearestBeatTime(t) * 1000) / 1000;
  }

  function snapAllClips(): void {
    for (const c of show.clips) {
      c.start = Math.round(nearestBeatTime(c.start) * 1000) / 1000;
      c.snapBeat = true;
    }
    store.commit();
    renderTimeline();
    renderSide();
    const r = alignmentReport(show);
    toast(`已吸附 ${r.count} 个片段，最大偏差 ${r.maxMs.toFixed(2)} ms`, r.pass ? 'ok' : 'err');
  }

  // ============================================================
  // 时间轴渲染
  // ============================================================
  function trackWidth(): number { return show.duration * pxPerSec; }

  function syntheticWaveform(buckets = 900): number[] {
    const out: number[] = [];
    const secs = show.music.sections;
    for (let i = 0; i < buckets; i++) {
      const t = (i / buckets) * show.duration;
      let sec = secs[0];
      for (const s of secs) if (t >= s.start) sec = s;
      const amp = sec.mood === 'calm' ? 0.32 : sec.mood === 'festive' ? 0.62 : 0.9;
      const beatPhase = (t - sec.start) * (sec.bpm / 60);
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(beatPhase * Math.PI * 2), 3);
      const jitter = 0.7 + 0.3 * Math.abs(Math.sin(i * 12.9898));
      out.push(clamp(amp * (0.35 + 0.65 * pulse) * jitter, 0.05, 1));
    }
    return out;
  }

  function drawWaveform(canvas: HTMLCanvasElement, peaks: number[], color: string): void {
    const w = trackWidth();
    const h = 44;
    canvas.width = Math.max(1, Math.floor(w));
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    const n = peaks.length;
    const barW = w / n;
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) {
      const v = peaks[i];
      const bh = Math.max(1.5, v * (h - 4));
      ctx.globalAlpha = 0.55 + v * 0.45;
      ctx.fillRect(i * barW, (h - bh) / 2, Math.max(1, barW * 0.8), bh);
    }
    ctx.globalAlpha = 1;
  }

  function renderTimeline(): void {
    inner.replaceChildren();
    const tw = trackWidth();
    inner.style.width = `${LABEL_W + tw}px`;

    // ---- 标尺行 ----
    const corner = h('div', { class: 'tl-corner' }, [
      h('div', { style: { padding: '8px 10px', fontSize: '11.5px', color: 'var(--txt-dim)', lineHeight: 1.5 } }, [
        h('div', { style: { color: 'var(--txt)', fontWeight: 700 } }, ['时间标尺']),
        '点击/拖动定位播放头',
      ]),
    ]);
    const ruler = h('div', { class: 'tl-ruler' });
    ruler.style.width = `${tw}px`;
    // 幕次分界
    show.music.sections.forEach((s, i) => {
      const mark = h('div', { class: 'tl-tick downbeat', style: { left: `${s.start * pxPerSec}px`, height: '100%', borderLeftWidth: 2 } }, [
        h('span', { class: 'tl-tick-label', style: { color: '#ffd27a', fontWeight: 700 } }, [`${i + 1} ${s.name.replace(/^第.幕 · /, '')} ${formatTime(s.start)}`]),
      ]);
      ruler.append(mark);
    });
    // 小节拍点
    for (const db of show.music.beatMap.downbeats) {
      const tick = h('div', { class: 'tl-tick downbeat', style: { left: `${db * pxPerSec}px` } });
      ruler.append(tick);
    }
    // 标尺拖拽定位
    let scrubbing = false;
    const seekFromEvent = (e: PointerEvent) => {
      const r = ruler.getBoundingClientRect();
      const t = clamp((e.clientX - r.left) / pxPerSec, 0, show.duration);
      transport.seek(snap ? snapTime(t) : t);
    };
    ruler.addEventListener('pointerdown', (e) => {
      scrubbing = true; ruler.setPointerCapture(e.pointerId); seekFromEvent(e);
    });
    ruler.addEventListener('pointermove', (e) => { if (scrubbing) seekFromEvent(e); });
    ruler.addEventListener('pointerup', () => { scrubbing = false; });
    const rulerRow = h('div', { class: 'tl-ruler-row' }, [corner, ruler]);
    inner.append(rulerRow);

    // ---- 音乐轨 ----
    const musicLabel = h('div', { class: 'tl-lane-label' }, [
      h('span', { class: 'ln-name', style: { color: '#ffd27a' } }, ['🎵 音乐 / 节拍']),
      h('span', { class: 'ln-sub' }, [show.music.mode === 'file' ? show.music.name : `内置合成 · ${show.music.sections.map((s) => s.bpm).join('/')} BPM`]),
    ]);
    const musicTrack = h('div', { class: 'tl-lane-track' });
    musicTrack.style.width = `${tw}px`;
    const wave = h('canvas', { class: 'tl-wave' });
    const peaks = show.music.beatMap.waveform?.length ? show.music.beatMap.waveform : syntheticWaveform();
    drawWaveform(wave, peaks, show.music.mode === 'file' ? '#ffd27a' : '#46c8ff');
    musicTrack.append(wave);
    const frag = document.createDocumentFragment();
    for (const b of show.music.beatMap.beats) {
      const isDown = show.music.beatMap.downbeats.some((d) => Math.abs(d - b) < 1e-6);
      frag.append(h('div', { class: `tl-beat-marker ${isDown ? 'down' : ''}`, style: { left: `${b * pxPerSec}px` } }));
    }
    musicTrack.append(frag);
    inner.append(h('div', { class: 'tl-music-lane' }, [musicLabel, musicTrack]));

    // ---- 业务轨道 ----
    for (const track of show.tracks) {
      inner.append(buildLane(track, tw));
    }

    // ---- 播放头 ----
    playhead = h('div', { class: 'tl-playhead', style: { left: `${LABEL_W + transport.time * pxPerSec}px` } });
    inner.append(playhead);

    updateAlignBadge();
  }

  function buildLane(track: Track, tw: number): HTMLElement {
    const label = h('div', { class: 'tl-lane-label' }, [
      h('span', { class: 'ln-name', style: { color: track.color, opacity: track.muted ? 0.45 : 1 } }, [track.name]),
      h('span', { class: 'ln-sub' }, [track.muted ? '已静音' : CLIP_KIND_LABEL[track.kind] + '轨']),
      h('div', { style: { display: 'flex', gap: '4px', marginTop: '3px' } }, [
        h('button', {
          class: 'mini-btn', title: track.muted ? '取消静音' : '静音轨道',
          style: { width: '22px', height: '20px', fontSize: '11px' },
          onClick: (e: Event) => { e.stopPropagation(); track.muted = !track.muted; store.commit(); renderTimeline(); },
        }, [track.muted ? '🔇' : '🔊']),
        h('button', {
          class: 'mini-btn', title: '在播放头处添加片段',
          style: { width: '22px', height: '20px', fontSize: '12px' },
          onClick: (e: Event) => { e.stopPropagation(); addClipAt(track, transport.time); },
        }, ['＋']),
      ]),
    ]);
    const laneTrack = h('div', { class: 'tl-lane-track' });
    laneTrack.style.width = `${tw}px`;

    // 空白处点击/拖动添加
    laneTrack.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.tl-clip')) return;
      const r = laneTrack.getBoundingClientRect();
      const t = clamp((e.clientX - r.left) / pxPerSec, 0, show.duration);
      addClipAt(track, t);
    });

    const clips = show.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
    for (const clip of clips) laneTrack.append(buildClipEl(clip, track));

    return h('div', { class: 'tl-lane' }, [label, laneTrack]);
  }

  function buildClipEl(clip: Clip, track: Track): HTMLElement {
    const left = clip.start * pxPerSec;
    const width = Math.max(30, clip.duration * pxPerSec);
    const sub = `${formatTime(clip.start).slice(0, 5)}–${formatTime(clip.start + clip.duration).slice(0, 5)}`;
    const el = h('div', {
      class: `tl-clip ${selectedId === clip.id ? 'selected' : ''}`,
      'data-clip-id': clip.id,
      style: { left: `${left}px`, width: `${width}px`, '--clip-color': track.color } as Record<string, string>,
      title: `${clip.label}\n${sub}`,
    }, [
      h('div', { class: 'clip-label' }, [clip.label]),
      h('div', { class: 'clip-sub' }, [sub]),
      h('div', { class: 'clip-resize', style: { position: 'absolute', top: 0, right: 0, width: '8px', height: '100%', cursor: 'ew-resize', background: 'rgba(255,255,255,0.25)' } }),
    ]);

    el.addEventListener('pointerdown', (e) => {
      const isResize = (e.target as HTMLElement).classList.contains('clip-resize');
      e.stopPropagation();
      e.preventDefault();
      selectClip(clip.id);
      const startX = e.clientX;
      const origStart = clip.start;
      const origDur = clip.duration;
      el.setPointerCapture(e.pointerId);

      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        if (isResize) {
          let end = origStart + origDur + dx / pxPerSec;
          if (snap) end = nearestBeatTime(end);
          clip.duration = Math.max(0.2, Math.min(show.duration - clip.start, Math.round((end - clip.start) * 1000) / 1000));
          el.style.width = `${Math.max(30, clip.duration * pxPerSec)}px`;
        } else {
          let nt = origStart + dx / pxPerSec;
          nt = snapTime(nt);
          nt = clamp(nt, 0, show.duration - clip.duration);
          clip.start = Math.round(nt * 1000) / 1000;
          el.style.left = `${clip.start * pxPerSec}px`;
        }
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        store.commit();
        renderSide();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
    return el;
  }

  function selectClip(id: string): void {
    selectedId = id;
    inner.querySelectorAll<HTMLElement>('.tl-clip').forEach((c) => c.classList.toggle('selected', c.dataset.clipId === id));
    renderSide();
  }

  function addClipAt(track: Track, t: number): void {
    const start = snapTime(t);
    const dur = track.kind === 'camera' ? 16 : 12;
    const clip: Clip = {
      id: uid('cl'), trackId: track.id, kind: track.kind, targetId: track.targetId,
      start: Math.min(start, show.duration - 0.2),
      duration: Math.min(dur, show.duration - start),
      label: `${CLIP_KIND_LABEL[track.kind]}片段 ${show.clips.filter((c) => c.trackId === track.id).length + 1}`,
      params: defaultParams(track.kind),
      snapBeat: snap,
    };
    show.clips.push(clip);
    selectedId = clip.id;
    store.commit();
    renderTimeline();
    renderSide();
    toast(`已在 ${formatTime(clip.start)} 添加${CLIP_KIND_LABEL[track.kind]}片段`, 'ok');
  }

  function defaultParams(kind: ClipKind): Record<string, number | string> {
    switch (kind) {
      case 'fountain': return { height: 0.7, flow: 0.9, swing: 0.8, color: '#7fd4ff' };
      case 'light': return { intensity: 0.8, color: '#ffd27a' };
      case 'laser': return { intensity: 0.9, speed: 1.2, pattern: 'fan', color: '#00ff9d' };
      case 'projection': return { scene: 'ink', intensity: 1, hue: 0, zoom: 1 };
      case 'camera': return { viewpoint: show.venue.viewpoints[0]?.id ?? '', duration: 2.5 };
      case 'wind': return { speed: 4, dirDeg: 200, gust: 0.3 };
    }
  }

  // ============================================================
  // 侧栏: 片段编辑 / 音乐导入 / 对齐自检
  // ============================================================
  function renderSide(): void {
    sideBody.replaceChildren();
    const clip = selectedId ? show.clips.find((c) => c.id === selectedId) : undefined;
    if (clip) sideBody.append(renderClipEditor(clip));
    sideBody.append(renderMusicCard());
    sideBody.append(renderAlignCard());
  }

  function renderClipEditor(clip: Clip): HTMLElement {
    const track = show.tracks.find((t) => t.id === clip.trackId);
    const card = h('div', { class: 'music-card', style: { borderColor: (track?.color ?? '#46c8ff') + '88', marginBottom: '12px' } });
    card.append(h('div', { class: 'section-title', style: { marginTop: 0, color: track?.color ?? '#46c8ff' } },
      [`编辑 · ${CLIP_KIND_LABEL[clip.kind]}片段`]));
    card.append(textField('片段名称', clip.label, (v) => { clip.label = v; store.commit(); }));
    card.append(h('div', { style: { display: 'flex', gap: '8px' } }, [
      numInput('起点 s', clip.start, 0, show.duration, 0.1, (v) => { clip.start = v; store.commit(); renderTimeline(); }),
      numInput('时长 s', clip.duration, 0.2, show.duration, 0.1, (v) => { clip.duration = v; store.commit(); renderTimeline(); }),
    ]));
    card.append(h('div', { class: 'beat-stat' }, [
      h('span', null, ['目标轨道']), h('b', { style: { color: track?.color } }, [track?.name ?? clip.trackId]),
    ]));
    card.append(h('div', { class: 'beat-stat' }, [
      h('span', null, ['目标设备/组']), h('b', null, [clip.targetId]),
    ]));

    const specs = CLIP_PARAMS[clip.kind];
    for (const spec of specs) {
      if (spec.enum) {
        let options = spec.enum;
        if (clip.kind === 'camera' && spec.key === 'viewpoint') {
          options = show.venue.viewpoints.map((vp) => ({ value: vp.id, label: vp.name }));
        }
        const cur = String(clip.params[spec.key] ?? options[0]?.value ?? '');
        card.append(selectField(spec.label, options, cur, (v) => { clip.params[spec.key] = v; store.commit(); }));
      } else {
        const cur = Number(clip.params[spec.key] ?? (spec.min + spec.max) / 2);
        card.append(sliderField({
          label: spec.label + (spec.unit ? ` (${spec.unit})` : ''),
          value: cur, min: spec.min, max: spec.max, step: spec.step,
          onChange: (v) => { clip.params[spec.key] = v; store.commit(); },
        }).row);
      }
    }
    card.append(h('label', { class: 'check-row' }, [
      h('input', { type: 'checkbox', checked: clip.snapBeat ? true : undefined, onChange: (e: Event) => { clip.snapBeat = (e.target as HTMLInputElement).checked; store.commit(); } }),
      '该片段参与节拍对齐检查',
    ]));
    card.append(h('div', { class: 'pill-row' }, [
      btn('复制片段', () => {
        const copy: Clip = JSON.parse(JSON.stringify(clip));
        copy.id = uid('cl'); copy.start = clip.start + clip.duration;
        if (copy.start + copy.duration > show.duration) copy.start = clip.start;
        show.clips.push(copy); selectedId = copy.id; store.commit(); renderTimeline(); renderSide();
      }, { small: true }),
      btn('删除片段', () => confirmDialog('删除片段？', `删除「${clip.label}」？`, () => {
        show.clips = show.clips.filter((c) => c.id !== clip.id);
        selectedId = null; store.commit(); renderTimeline(); renderSide(); toast('片段已删除');
      }), { small: true, danger: true }),
    ]));
    return card;
  }

  function numInput(label: string, value: number, min: number, max: number, step: number, onCommit: (v: number) => void): HTMLElement {
    const inp = h('input', { class: 'text-input num', type: 'number', min, max, step, value: value.toFixed(1) }) as HTMLInputElement;
    inp.addEventListener('change', () => {
      const v = clamp(Number(inp.value), min, max);
      if (isFinite(v)) onCommit(Math.round(v * 1000) / 1000);
    });
    return h('label', { style: { flex: 1, fontSize: '11.5px', color: 'var(--txt-dim)' } }, [label, inp]);
  }

  // ---------------- 音乐卡片 ----------------
  function renderMusicCard(): HTMLElement {
    const card = h('div', { class: 'music-card', style: { marginBottom: '12px' } });
    const m = show.music;
    card.append(h('div', { class: 'section-title', style: { marginTop: 0, color: '#ffd27a' } }, ['音乐与节拍']));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['音源']), h('b', { style: { maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: m.name }, [m.name])]));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['节拍数']), h('b', null, [String(m.beatMap.beats.length)])]));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['BPM']), h('b', null, [m.beatMap.bpm.toFixed(1)])]));
    if (m.beatMap.confidence != null && m.mode === 'file') {
      card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['检测置信度']), h('b', null, [`${Math.round(m.beatMap.confidence * 100)}%`])]));
    }

    const fileInput = h('input', { type: 'file', accept: 'audio/*', style: { display: 'none' } }) as HTMLInputElement;
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      if (busy) return;
      busy = true;
      const status = h('div', { class: 'progress-line' }, [h('i')]);
      card.append(status);
      toast(`正在解码并检测节拍: ${file.name} …`, 'info');
      try {
        const detected = await detectBeats(file);
        const key = `music_${show.id}_${Date.now()}`;
        await db.putAsset(key, file);
        show.music.mode = 'file';
        show.music.assetKey = key;
        show.music.name = `导入 · ${file.name}`;
        show.music.fileDuration = detected.beatMap.duration;
        show.music.beatMap = detected.beatMap;
        transport.setShow(show);
        transport.stop();
        store.commit();
        renderTimeline(); renderSide();
        toast(`节拍检测完成: ${detected.beatMap.bpm} BPM · ${detected.beatMap.beats.length} 个节拍点`, 'ok');
      } catch (e) {
        console.error(e);
        toast(`节拍检测失败: ${String(e)}`, 'err');
      } finally {
        busy = false;
        fileInput.value = '';
        renderSide();
      }
    });

    const drop = h('div', { class: 'music-drop', onClick: () => fileInput.click() }, [
      h('div', { style: { fontSize: '22px', marginBottom: '6px' } }, ['🎵']),
      h('div', { style: { color: 'var(--txt)', fontWeight: 600, marginBottom: '3px' } }, ['导入音乐(MP3/WAV/OGG)']),
      h('div', { style: { fontSize: '11.5px' } }, ['自动解码 · 能量起音检测 · BPM 与节拍点标记']),
    ]);
    card.append(drop, fileInput);

    if (m.mode === 'file') {
      const bpmIn = h('input', { class: 'text-input num', type: 'number', step: 0.1, value: m.beatMap.bpm }) as HTMLInputElement;
      const offIn = h('input', { class: 'text-input num', type: 'number', step: 0.01, value: m.beatMap.offset.toFixed(2) }) as HTMLInputElement;
      const applyGrid = () => {
        const bpm = Number(bpmIn.value), off = Number(offIn.value);
        if (isFinite(bpm) && bpm > 30) {
          m.beatMap = rebuildGrid(m.beatMap, bpm, isFinite(off) ? off : 0, m.beatMap.duration);
          transport.setShow(show);
          store.commit(); renderTimeline(); renderSide();
        }
      };
      bpmIn.addEventListener('change', applyGrid);
      offIn.addEventListener('change', applyGrid);
      card.append(h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } }, [
        h('label', { style: { flex: 1, fontSize: '11.5px', color: 'var(--txt-dim)' } }, ['BPM 微调', bpmIn]),
        h('label', { style: { flex: 1, fontSize: '11.5px', color: 'var(--txt-dim)' } }, ['首拍偏移 s', offIn]),
      ]));
      card.append(btn('恢复内置三段配乐', () => {
        show.music.mode = 'procedural';
        show.music.assetKey = undefined;
        show.music.name = '内置配乐 · 三幕合成音轨(72/104/126 BPM)';
        show.music.beatMap = buildProceduralBeatMap(show.music.sections);
        transport.setShow(show); transport.stop();
        store.commit(); renderTimeline(); renderSide(); toast('已恢复内置节拍网格', 'ok');
      }, { small: true, ghost: true, style: { marginTop: '8px' } }));
    } else {
      card.append(h('div', { class: 'section-title', style: { marginTop: '12px' } }, ['三段结构(各 5 分钟)']));
      for (const s of m.sections) {
        card.append(h('div', { class: 'act-row', style: { marginBottom: '5px' } }, [
          h('span', null, [s.name]),
          h('span', { class: 'tag' }, [`${s.bpm} BPM`]),
          h('span', { class: 'act-dur' }, [formatTime(s.start), '–', formatTime(s.start + s.duration)]),
        ]));
      }
    }
    return card;
  }

  // ---------------- 对齐自检卡片 ----------------
  const liveAlign = h('div', { class: 'align-readout', style: { marginTop: '6px' } }, ['播放后此处显示帧级对齐过冲']);
  function renderAlignCard(): HTMLElement {
    const r = alignmentReport(show);
    const card = h('div', { class: 'music-card' });
    card.append(h('div', { class: 'section-title', style: { marginTop: 0, color: r.pass ? 'var(--ok)' : 'var(--err)' } }, ['节拍对齐自检']));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['吸附片段数']), h('b', null, [String(r.count)])]));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['起点最大偏差']), h('b', { class: r.pass ? 'align-ok' : 'align-bad' }, [`${r.maxMs.toFixed(2)} ms`])]));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['一帧预算(60Hz)']), h('b', null, [`${r.frameMs.toFixed(1)} ms`])]));
    card.append(h('div', { class: 'beat-stat' }, [h('span', null, ['结论']),
      h('span', { class: `tag ${r.pass ? 'ok' : 'err'}` }, [r.pass ? '✓ 小于一帧' : '✗ 超出一帧'])]));
    card.append(liveAlign);
    card.append(h('p', { style: { fontSize: '11px', color: 'var(--txt-faint)', lineHeight: 1.6, margin: '8px 0 0' } },
      ['播放时渲染循环以音频/性能时钟逐帧求值, 拍点跨越的首帧过冲即动作-节拍对齐误差; 预演页 HUD 实时显示。']));
    return card;
  }

  function updateAlignBadge(): void {
    const r = alignmentReport(show);
    alignBadge.className = `tag ${r.pass ? 'ok' : 'err'}`;
    alignBadge.textContent = `对齐 ${r.maxMs.toFixed(1)}ms / 帧 ${r.frameMs.toFixed(1)}ms ${r.pass ? '✓' : '✗'}`;
  }

  renderTimeline();
  renderSide();

  // 播放头跟随 tick
  const offTick = transport.addTickListener((t) => {
    if (playhead) playhead.style.left = `${LABEL_W + t * pxPerSec}px`;
    if (followChk.checked && transport.playing && playhead) {
      const phX = LABEL_W + t * pxPerSec;
      const viewL = scrollEl.scrollLeft;
      const viewW = scrollEl.clientWidth;
      if (phX > viewL + viewW * 0.72) scrollEl.scrollLeft = phX - viewW * 0.35;
    }
    if (liveAlign.isConnected) {
      const a = transport.align;
      liveAlign.innerHTML = `帧过冲 最近 <b class="${a.lastOverShootMs < 16.7 ? 'align-ok' : 'align-bad'}">${a.lastOverShootMs.toFixed(1)}ms</b> · 最大 <b class="align-ok">${a.maxOverShootMs.toFixed(1)}ms</b> · 跨越 ${a.crossings} 拍`;
    }
  });

  // 暴露给冒烟脚本
  (window as unknown as { __tl?: unknown }).__tl = { addClipAt, renderTimeline };

  return () => {
    offTick();
    transportBar.destroy();
  };
}
