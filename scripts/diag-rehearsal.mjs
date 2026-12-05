// 消息驱动诊断: 打开预演页, 采集并实时打印 WebGPU 初始化错误, 到点退出
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9232;
const URL = 'http://127.0.0.1:4180/#/rehearsal';
const USER_DATA = path.join(ROOT, '.chrome-diag2');
mkdirSync(USER_DATA, { recursive: true });

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${USER_DATA}`,
  '--enable-unsafe-webgpu', '--no-first-run', '--no-default-browser-check',
  '--window-size=1600,900', URL,
], { stdio: 'ignore' });

const out = [];
const log = (s) => { out.push(s); console.log(s); };

class CDP {
  constructor(u) {
    this.ws = new WebSocket(u); this.id = 0; this.pending = new Map();
    this.ready = new Promise((r, j) => { this.ws.addEventListener('open', r); this.ws.addEventListener('error', j); });
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; }
      if (m.method === 'Runtime.consoleAPICalled') {
        const text = m.params.args.map((a) => a.value ?? a.description ?? (a.preview ? JSON.stringify(a.preview.properties) : '')).join(' ');
        if (/WebGPU|WGSL|wgsl|GPU|shader|Error|error|失败|Validation|validation|Canvas2D/i.test(text)) log(`[console.${m.params.type}] ${text.slice(0, 3000)}`);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        log(`[EXCEPTION] ${(d.exception?.description ?? d.text)?.slice(0, 3000)}`);
      } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        log(`[LOG.error] ${m.params.entry.text?.slice(0, 1500)}`);
      }
    });
    this.ws.addEventListener('close', () => log('[cdp] websocket closed'));
  }
  async send(method, params = {}) { await this.ready; const id = ++this.id; return new Promise((res, rej) => { this.pending.set(id, { resolve: res, reject: rej }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  close() { try { this.ws.close(); } catch {} }
}

async function getJSON(u) { return (await fetch(u)).json(); }

let cdp = null;
try {
  for (let i = 0; i < 40; i++) { await sleep(500); try { const v = await getJSON(`http://127.0.0.1:${PORT}/json/version`); if (v.webSocketDebuggerUrl) break; } catch {} }
  await sleep(1000);
  const targets = await getJSON(`http://127.0.0.1:${PORT}/json`);
  const page = targets.find((t) => t.type === 'page');
  cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  log('CDP attached, waiting for app + renderer init...');
  await sleep(20000);
  // 尝试读取注册表(非阻塞, 带超时)
  try {
    const r = await Promise.race([
      cdp.send('Runtime.evaluate', { expression: `window.__WC__?.rehearsalApi ? JSON.stringify(window.__WC__.rehearsalApi) : 'no-api'`, returnByValue: true }),
      sleep(5000).then(() => ({ result: { value: 'eval-timeout' } })),
    ]);
    log('REHEARSAL_API: ' + JSON.stringify(r.result?.value ?? r).slice(0, 800));
  } catch (e) { log('api eval failed: ' + String(e).slice(0, 300)); }
} catch (e) {
  log('DIAG FAILED: ' + String(e));
} finally {
  writeFileSync(path.join(ROOT, 'shots', 'diag-messages.txt'), out.join('\n'), 'utf8');
  cdp?.close();
  chrome.kill();
  await sleep(300);
  process.exit(0);
}
