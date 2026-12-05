// 预演页 WebGPU 视觉回归: 打开预演页, 在指定时刻截图并报告指标/控制台错误
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOT = path.join(ROOT, 'shots');
mkdirSync(SHOT, { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9233;
const URL = 'http://127.0.0.1:4180/#/rehearsal';
const USER_DATA = path.join(ROOT, '.chrome-shoot');

const SCENES = [
  { t: 120, name: 'act1-ink-120' },
  { t: 430, name: 'act2-lantern-430' },
  { t: 560, name: 'act2-fireworks-560' },
  { t: 760, name: 'act3-dragon-760' },
  { t: 880, name: 'act3-finale-880' },
  { t: 0, name: 'title-0' },
];

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${USER_DATA}`,
  '--enable-unsafe-webgpu', '--no-first-run', '--no-default-browser-check',
  '--window-size=1600,900', URL,
], { stdio: 'ignore' });

const consoleIssues = [];
class CDP {
  constructor(u) {
    this.ws = new WebSocket(u); this.id = 0; this.pending = new Map();
    this.ready = new Promise((r, j) => { this.ws.addEventListener('open', r); this.ws.addEventListener('error', j); });
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; }
      if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
        const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        if (/WebGPU|WGSL|GPU|error|失败|Validation/i.test(text)) consoleIssues.push(`[${m.params.type}] ${text.slice(0, 600)}`);
      } else if (m.method === 'Runtime.exceptionThrown') {
        consoleIssues.push('[EXCEPTION] ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)?.slice(0, 600));
      }
    });
  }
  async send(method, params = {}, timeoutMs = 20000) {
    await this.ready; const id = ++this.id;
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, timeoutMs);
      this.pending.set(id, { resolve: (r) => { clearTimeout(to); resolve(r); }, reject: (e) => { clearTimeout(to); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result?.value; }
  async shot(name) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(SHOT, `webgpu-${name}.png`), Buffer.from(r.data, 'base64')); console.log('📸', name); }
  close() { try { this.ws.close(); } catch {} }
}
const getJSON = async (u) => (await fetch(u)).json();

try {
  for (let i = 0; i < 40; i++) { await sleep(500); try { const v = await getJSON(`http://127.0.0.1:${PORT}/json/version`); if (v.webSocketDebuggerUrl) break; } catch {} }
  await sleep(1500);
  const targets = await getJSON(`http://127.0.0.1:${PORT}/json`);
  const page = targets.find((t) => t.type === 'page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  // 等待应用与 WebGPU 渲染器
  let api = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    try { api = await cdp.eval(`window.__WC__?.rehearsalApi ? JSON.stringify(window.__WC__.rehearsalApi) : null`); } catch {}
    if (api && JSON.parse(api).rendererKind === 'webgpu') break;
  }
  console.log('INIT API:', api);
  await sleep(2000);

  for (const s of SCENES) {
    await cdp.eval(`window.__WC__.transport.seek(${s.t})`);
    await sleep(3800);
    const a = await cdp.eval(`JSON.stringify(window.__WC__.rehearsalApi)`).catch(() => null);
    console.log(`t=${s.t}:`, a);
    await cdp.shot(s.name);
  }

  // 播放对齐测量(WebGPU 渲染循环下)
  await cdp.eval(`window.__WC__.transport.seek(700); window.__WC__.transport.play().catch(e=>console.warn(e)); 'ok'`);
  await sleep(4500);
  const align = await cdp.eval(`JSON.stringify(window.__WC__.transport.align)`).catch(() => null);
  console.log('PLAYBACK_ALIGN:', align);
  await cdp.shot('playing-704');
  await cdp.eval(`window.__WC__.transport.pause()`);

  console.log('\n=== 控制台问题 (' + consoleIssues.length + ') ===');
  console.log([...new Set(consoleIssues)].slice(0, 15).join('\n') || '无');
  cdp.close();
} catch (e) {
  console.error('SHOOT FAILED:', e);
} finally {
  chrome.kill();
  await sleep(400);
  process.exit(0);
}
