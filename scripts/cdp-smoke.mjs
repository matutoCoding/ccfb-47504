// CDP 冒烟/验证脚本: 启动本机 Chrome(headless + WebGPU flags),
// 遍历六个页面, 收集控制台错误, 读取预演性能指标并截图。
// 用法: node scripts/cdp-smoke.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'shots');
mkdirSync(SHOT_DIR, { recursive: true });

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9222;
const URL = 'http://127.0.0.1:4180/';
const USER_DATA = path.join(ROOT, '.chrome-smoke-profile');

const args = [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${USER_DATA}`,
  '--enable-unsafe-webgpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-popup-blocking',
  '--window-size=1600,900',
  URL,
];

const chrome = spawn(CHROME, args, { stdio: 'ignore' });
const errors = [];
const logs = [];

async function getJSON(u, opts) {
  const r = await fetch(u, opts);
  return r.json();
}

async function waitForCDP(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await getJSON(`http://127.0.0.1:${PORT}/json/version`);
      if (v.webSocketDebuggerUrl) return v;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error('CDP 未就绪');
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res);
      this.ws.addEventListener('error', rej);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
        this.onEvent?.(msg);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, timeout: 30000 });
    if (r.exceptionDetails) {
      throw new Error('Eval error: ' + JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    }
    return r.result.value;
  }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(SHOT_DIR, `${name}.png`);
    writeFileSync(p, Buffer.from(r.data, 'base64'));
    console.log('📸 截图', p);
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

async function main() {
  await waitForCDP();
  await sleep(1500);
  const targets = await getJSON(`http://127.0.0.1:${PORT}/json`);
  const page = targets.find((t) => t.type === 'page' && t.url.includes('4180')) ?? targets.find((t) => t.type === 'page');
  if (!page) throw new Error('未找到页面 target: ' + JSON.stringify(targets.map((t) => ({ type: t.type, url: t.url }))));
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Log.enable');

  cdp.onEvent = (msg) => {
    if (msg.method === 'Runtime.consoleAPICalled') {
      const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
      logs.push(`[console.${msg.params.type}] ${text}`);
      if (msg.params.type === 'error') errors.push(text);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push('EXCEPTION: ' + (d.exception?.description ?? d.text));
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push('LOG: ' + msg.params.entry.text);
    }
  };

  // 等待应用启动与种子数据
  let info = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      info = await cdp.eval(`(() => {
        const w = window.__WC__;
        if (!w || !w.store.current) return null;
        const s = w.store.current;
        return {
          title: s.title, clips: s.clips.length, fountains: s.fountains.length,
          projectors: s.projectors.length, lights: s.lights.length, beats: s.music.beatMap.beats.length,
          shows: w.store.shows.length, gpu: !!navigator.gpu,
        };
      })()`);
      if (info) break;
    } catch (e) { console.log('wait...', String(e).slice(0, 120)); }
  }
  console.log('应用数据:', JSON.stringify(info, null, 2));
  if (!info) throw new Error('应用未在 20s 内启动');

  // 逐页遍历
  const routes = ['venue', 'fountain', 'projector', 'timeline', 'playlist', 'rehearsal'];
  for (const r of routes) {
    await cdp.eval(`window.location.hash = '#/${r}'`);
    await sleep(r === 'rehearsal' ? 6000 : 1400);
    await cdp.shot(`page-${r}`);
    const errs = errors.length;
    console.log(`页面 ${r}: 累计错误 ${errs}`);
  }

  // 预演页性能与对齐指标(先切走再切回, 确保用最新构建重新挂载渲染器)
  await cdp.eval(`window.location.hash = '#/playlist'`);
  await sleep(1200);
  await cdp.eval(`window.location.hash = '#/rehearsal'`);
  await sleep(9000);
  await cdp.eval(`window.__WC__.transport.seek(560)`);
  await sleep(4000);
  const api = await cdp.eval(`window.__WC__.rehearsalApi ? JSON.parse(JSON.stringify(window.__WC__.rehearsalApi)) : null`);
  console.log('预演指标(第三幕 560s):', JSON.stringify(api, null, 2));
  const monitor = await cdp.eval(`(() => {
    const m = document.querySelector('.stage-monitor');
    const c = m?.querySelector('canvas');
    const r = m?.getBoundingClientRect();
    return { rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
      canvas: c ? { w: c.width, h: c.height, cssW: Math.round(c.getBoundingClientRect().width) } : null,
      stageCanvas: (() => { const s = document.querySelector('.stage-canvas'); return s ? { cw: s.clientWidth, ch: s.clientHeight, bw: s.width, bh: s.height, display: getComputedStyle(s).display } : null; })() };
  })()`);
  console.log('监看窗口/画布:', JSON.stringify(monitor, null, 2));
  await cdp.shot('rehearsal-act3-560');

  await cdp.eval(`window.__WC__.transport.seek(120)`);
  await sleep(2500);
  await cdp.shot('rehearsal-act1-120');

  await cdp.eval(`window.__WC__.transport.seek(430)`);
  await sleep(2500);
  await cdp.shot('rehearsal-act2-430');

  // 播放 3 秒测对齐(不 await play 的音频初始化, 避免 headless 音频策略阻塞)
  await cdp.eval(`window.__WC__.transport.seek(700); window.__WC__.transport.play().catch(e=>console.warn('play err', e)); 'started'`, false);
  await sleep(4000);
  const align = await cdp.eval(`JSON.stringify(window.__WC__.transport.align)`);
  console.log('播放对齐统计:', align);
  await cdp.shot('rehearsal-playing-703');
  await cdp.eval(`window.__WC__.transport.pause()`);

  // 时间轴交互冒烟: 片段数量与对齐报告
  const tl = await cdp.eval(`(() => {
    const s = window.__WC__.store.current;
    const r = (() => { const beats = s.music.beatMap.beats; let max=0; for (const c of s.clips) { if(!c.snapBeat) continue; let best=Infinity; for (const b of beats){const d=Math.abs(c.start-b)*1000; if(d<best)best=d;} max=Math.max(max,best);} return max; })();
    return { clipCount: s.clips.length, maxSnapMs: r, tracks: s.tracks.length };
  })()`);
  console.log('时间轴:', JSON.stringify(tl));

  console.log('\n===== 控制台错误 (' + errors.length + ') =====');
  const uniq = [...new Set(errors)];
  for (const e of uniq.slice(0, 40)) console.log('•', e.slice(0, 300));
  console.log('\n===== 关键日志 =====');
  for (const l of logs.filter((l) => /WebGPU|GPU|error|失败|Canvas2D/i.test(l)).slice(0, 25)) console.log(l.slice(0, 240));

  cdp.close();
  chrome.kill();
  await sleep(500);
  const fatal = uniq.filter((e) => !/swiftshader|SwiftShader|GPU stall|fallback|WebGPU 初始化失败|不支持 WebGPU|Failed to load resource|favicon/i.test(e));
  if (fatal.length) { console.error('❌ 存在未预期错误'); process.exit(1); }
  console.log('✅ 冒烟完成');
  process.exit(0);
}

main().catch((e) => {
  console.error('冒烟脚本失败:', e);
  try { chrome.kill(); } catch { /* noop */ }
  process.exit(2);
});
