// ============================================================
// 共享播放传输条(时间轴页 / 预演页使用), 绑定全局 Transport
// ============================================================
import { h, btn, iconBtn, ICONS } from './dom';
import { transport } from '../core/transport';
import { formatTime } from '../core/types';

export function createTransportBar(opts: { showSeek?: boolean; segmentJumps?: boolean } = {}): {
  root: HTMLElement;
  destroy: () => void;
  playBtn: HTMLButtonElement;
} {
  const playBtn = iconBtn(ICONS.play, () => void transport.toggle(), '播放/暂停(空格)');
  const stopBtn = iconBtn(ICONS.stop, () => transport.stop(), '停止');
  const timeLabel = h('span', { class: 'tl-time' }, [formatTime(transport.time)]);
  const seek = h('input', {
    type: 'range', class: 'slider', min: 0, max: transport.duration, step: 0.01, value: 0,
    style: { flex: '1', minWidth: '120px' },
  }) as HTMLInputElement;
  let seeking = false;
  seek.addEventListener('pointerdown', () => { seeking = true; });
  seek.addEventListener('pointerup', () => { seeking = false; });
  seek.addEventListener('input', () => {
    const t = Number(seek.value);
    transport.seek(t);
    timeLabel.textContent = formatTime(t);
  });

  const segButtons = opts.segmentJumps === false ? [] : [
    btn('第一幕 05:00', () => transport.seek(0), { small: true, ghost: true }),
    btn('第二幕 10:00', () => transport.seek(300), { small: true, ghost: true }),
    btn('第三幕 15:00', () => transport.seek(600), { small: true, ghost: true }),
  ];

  const muteBtn = iconBtn('🔊', () => {
    transport.setMuted(!transport.muted);
    muteBtn.innerHTML = transport.muted ? '🔇' : '🔊';
  }, '静音');

  const root = h('div', { class: 'tl-transport' }, [
    stopBtn, playBtn, timeLabel,
    opts.showSeek === false ? null : seek,
    h('span', { class: 'device-meta', style: { fontFamily: 'var(--mono)' } }, [`/ ${formatTime(transport.duration)}`]),
    ...segButtons,
    h('span', { class: 'tl-spacer' }),
    muteBtn,
  ]);

  const syncPlay = () => { playBtn.innerHTML = transport.playing ? ICONS.pause : ICONS.play; };
  const tick = (t: number) => {
    timeLabel.textContent = formatTime(t);
    if (!seeking) seek.value = String(t);
    syncPlay();
  };
  const offTick = transport.addTickListener(tick);
  const offState = transport.addStateListener(syncPlay);
  syncPlay();

  return {
    root, playBtn,
    destroy: () => { offTick(); offState(); },
  };
}
