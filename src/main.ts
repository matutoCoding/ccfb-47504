import './styles.css';
import { store } from './core/store';
import { AppShell } from './ui/appShell';
import { h } from './ui/dom';

async function bootstrap(): Promise<void> {
  const app = document.getElementById('app')!;
  const boot = h('div.boot-screen',
    h('div.boot-logo', '水幕光影 · 夜游编排台'),
    h('div.boot-msg', '正在初始化 IndexedDB…'),
  );
  app.replaceChildren(boot);
  const msg = boot.querySelector('.boot-msg') as HTMLElement;

  store.subscribe((s) => {
    if (!s.ready && s.booting) msg.textContent = s.booting;
  });

  try {
    await store.init();
  } catch (err) {
    msg.textContent = '初始化失败：' + (err as Error).message;
    return;
  }

  const shell = new AppShell(app);
  shell.start();
}

void bootstrap();
