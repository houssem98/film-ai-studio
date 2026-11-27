// Drives the Fight Edit wizard end to end in a real headless Edge/Chrome over CDP and saves a screenshot.
// Usage: node scripts/browser-golden.mjs [out.png]   (director stubbed, mock provider, $0)
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 'docs/evidence/d2-golden.png');
const PORT = 3917;
const CDP = 9333;
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browserBin = process.env.BROWSER_BIN || BROWSERS.find((b) => fs.existsSync(b));
if (!browserBin) throw new Error('No Edge/Chrome found; set BROWSER_BIN.');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golden-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const fx = { photo: path.join(dir, 'fighter.png'), hook: path.join(dir, 'hook.mp4'), music: path.join(dir, 'music.wav') };
ff('-f', 'lavfi', '-i', 'testsrc2=s=540x960:d=1', '-frames:v', '1', fx.photo);
ff('-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=30:d=5,hue=h=200', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', fx.hook);
ff('-f', 'lavfi', '-i', "aevalsrc='0.8*if(lt(mod(t,0.5),0.01),sin(2*PI*1000*t),0)+0.05*sin(2*PI*220*t)':s=44100:d=37", fx.music);

const server = spawn(process.execPath, ['--import', './scripts/golden/register.mjs', 'server.ts'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    FRAMEFORGE_DATA_DIR: path.join(dir, 'data'),
    GEMINI_API_KEY: 'golden-run-stub',
    FONTCONFIG_FILE: path.resolve('server/assets/fonts/fonts.conf'),
    DISABLE_HMR: 'true',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let browser;
const cleanup = () => {
  browser?.kill();
  server.kill();
};

try {
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes('listening') && resolve());
    server.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
  browser = spawn(browserBin, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${path.join(dir, 'profile')}`, '--window-size=1280,1800', 'about:blank'], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 50 && !target; i += 1) {
    await sleep(200);
    target = await fetch(`http://127.0.0.1:${CDP}/json/list`).then((r) => r.json()).then((t) => t.find((x) => x.type === 'page')).catch(() => undefined);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  });
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = (seq += 1);
      pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const js = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  const waitFor = async (selector, ms) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(500)) {
      const err = await js(`document.querySelector('#fe-error')?.textContent ?? null`);
      if (err) throw new Error(`wizard error: ${err}`);
      if (await js(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return;
    }
    throw new Error(`timed out waiting for ${selector}`);
  };
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const type = async (selector, text) => {
    await js(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await cdp('Input.insertText', { text });
  };

  await cdp('Page.enable');
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
  for (let i = 0; i < 60 && !(await js(`[...document.querySelectorAll('button,a')].some((b) => b.textContent.trim() === 'Fight Edit')`)); i += 1) await sleep(500);
  await js(`[...document.querySelectorAll('button,a')].find((b) => b.textContent.trim() === 'Fight Edit').click()`);
  await waitFor('#fe-name', 15_000);
  await type('#fe-name', 'Diomande');
  await type('#fe-brief', 'Title fight walkout: years of work, one night');
  const { root } = await cdp('DOM.getDocument');
  for (const key of ['photo', 'hook', 'music']) {
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: `#fe-${key}` });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [fx[key]] });
  }
  await click('#fe-plan');
  await waitFor('#fe-shots', 60_000);
  await click('#fe-generate');
  await waitFor('#fe-render', 180_000);
  await click('#fe-render');
  await waitFor('#fe-download', 8 * 60_000);
  const status = await js(`fetch(document.querySelector('#fe-download').href).then((r) => r.status)`);
  if (status !== 200) throw new Error(`download returned ${status}`);

  const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(data, 'base64'));
  console.log(`golden path ok · download 200 · ${browserBin} · screenshot ${out}`);
  ws.close();
} finally {
  cleanup();
  await sleep(500);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
