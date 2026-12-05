// WebGPU headless 参数探针: 依次尝试多组 Chrome flags, 通过 CDP 读取探针结果
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PROBE = 'file:///' + path.join(ROOT, 'scripts', 'gpu-probe.html').replace(/\\/g, '/');

const COMBOS = [
  { name: 'headless-new + unsafe-webgpu', flags: ['--headless=new', '--enable-unsafe-webgpu'] },
  { name: 'headless-new 默认', flags: ['--headless=new'] },
  { name: 'headless-new + swiftshader angle', flags: ['--headless=new', '--enable-unsafe-webgpu', '--use-angle=swiftshader'] },
  { name: 'headless-new + vulkan feature', flags: ['--headless=new', '--enable-unsafe-webgpu', '--enable-features=Vulkan'] },
  { name: 'old-headless + unsafe', flags: ['--headless', '--enable-unsafe-webgpu'] },
];

async function getJSON(u) { const r = await fetch(u); return r.json(); }

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.addEventListener('open', res); this.ws.addEventListener('error', rej); });
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready; const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

async function runCombo(combo, idx) {
  const port = 9300 + idx;
  const userData = path.join(ROOT, `.chrome-probe-${idx}`);
  mkdirSync(userData, { recursive: true });
  const chrome = spawn(CHROME, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userData}`,
    '--no-first-run', '--no-default-browser-check',
    ...combo.flags,
    'about:blank',
  ], { stdio: 'ignore' });

  try {
    let ver = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try { ver = await getJSON(`http://127.0.0.1:${port}/json/version`); if (ver.webSocketDebuggerUrl) break; } catch { /* wait */ }
    }
    if (!ver) return { combo: combo.name, result: 'CDP 未就绪' };
    const targets = await getJSON(`http://127.0.0.1:${port}/json`);
    const page = targets.find((t) => t.type === 'page');
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Page.navigate', { url: PROBE });
    let text = '';
    for (let i = 0; i < 30; i++) {
      await sleep(700);
      text = await cdp.eval(`document.getElementById('out')?.textContent ?? ''`);
      if (text.includes('pipeline=ok') || text.includes('ERROR') || text.includes('adapter=false') || text.includes('navigator.gpu=false')) break;
    }
    cdp.close();
    return { combo: combo.name, result: text.trim() };
  } catch (e) {
    return { combo: combo.name, result: 'SCRIPT ERROR: ' + String(e).slice(0, 400) };
  } finally {
    chrome.kill();
    await sleep(800);
  }
}

const results = [];
for (let i = 0; i < COMBOS.length; i++) {
  const r = await runCombo(COMBOS[i], i);
  results.push(r);
  console.log(`\n===== ${r.combo} =====`);
  console.log(r.result);
}
console.log('\n\n===== 汇总 =====');
for (const r of results) console.log(`${r.combo}: ${r.result.split('\n').filter((l) => /adapter=|device=|pipeline=|ERROR|gpu=/.test(l)).join(' | ').slice(0, 300)}`);
process.exit(0);
