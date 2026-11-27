import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Record every child process (passthrough) so job order and upscaler args can be asserted.
const calls = vi.hoisted(() => [] as Array<{ cmd: string; args: string[] }>);
vi.mock('node:child_process', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:child_process')>();
  const spawn = ((cmd: string, args: readonly string[] = [], opts?: object) => {
    calls.push({ cmd, args: [...args] });
    return mod.spawn(cmd, args, opts as never);
  }) as typeof mod.spawn;
  const { promisify } = await import('node:util');
  const execFile = ((cmd: string, args: readonly string[], ...rest: unknown[]) => {
    calls.push({ cmd, args: [...args] });
    return (mod.execFile as (...a: unknown[]) => unknown)(cmd, args, ...rest);
  }) as typeof mod.execFile;
  // keep execFile's {stdout, stderr} promise form
  Object.assign(execFile, {
    [promisify.custom]: (cmd: string, args: readonly string[], opts?: object) => {
      calls.push({ cmd, args: [...args] });
      return promisify(mod.execFile)(cmd, args, opts ?? {});
    },
  });
  return { ...mod, spawn, execFile, default: { ...mod, spawn, execFile } };
});

const execFileAsync = promisify(execFile);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12-gate-'));
const STUB = path.join(dir, 'realesrgan-stub.mjs');
const STUB_LOG = path.join(dir, 'stub-args.json');
const FIXTURE = path.resolve('tests/fixtures/face_clip.mp4');
const W = 1080;
const H = 1920;
const CROP = { x: 800, y: 0, w: 360, h: 640 }; // 3x zoom into 1080×1920

let fetchCalls = 0;
const realFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('network blocked in R12 gate');
  }) as typeof fetch;
  // Stands in for realesrgan-ncnn-vulkan: logs argv, copies -i frames into -o, or fails like a missing GPU.
  fs.writeFileSync(
    STUB,
    `import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const get = (f) => a[a.indexOf(f) + 1];
fs.writeFileSync(${JSON.stringify(STUB_LOG)}, JSON.stringify(a));
if (process.env.R12_STUB_FAIL) { process.stderr.write('vkCreateInstance failed -9'); process.exit(255); }
fs.mkdirSync(get('-o'), { recursive: true });
for (const f of fs.readdirSync(get('-i'))) fs.copyFileSync(path.join(get('-i'), f), path.join(get('-o'), f));
`,
  );
});

afterAll(() => {
  globalThis.fetch = realFetch;
  delete process.env.R12_STUB_FAIL;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const upscale = () => import('../../server/services/upscale.ts');
const stubProvider = async () =>
  (await upscale()).createRealEsrganNcnn({ command: [process.execPath, STUB], model: 'realesrgan-x4plus', tile: 256 });

describe('R12 upscale stage for deep zooms', () => {
  it('provider default `none` (offline, asserted)', async () => {
    const { config } = await import('../../server/config.ts');
    expect(config.upscaleProvider).toBe('none');
    expect((await upscale()).activeUpscaler()).toBeNull();
  });

  it('zoom factor > 2 with upscale on → crop routed through the upscaler before final scale', async () => {
    const { needsUpscale, prepareDeepZoomClip } = await upscale();
    expect(needsUpscale(CROP.w, W)).toBe(true);
    expect(needsUpscale(600, W)).toBe(false);

    calls.length = 0;
    const res = await prepareDeepZoomClip({
      input: FIXTURE, crop: CROP, sourceStart: 0.5, dur: 1, fps: 30, W, H, workDir: path.join(dir, 'ok'), upscaler: await stubProvider(),
    });
    expect(res.status).toBe('completed');
    const order = calls.map((c) => (c.args.includes(STUB) ? 'upscale' : c.args.some((a) => a.includes('crop=')) ? 'crop' : c.args.some((a) => a.includes(`scale=${W}:${H}`)) ? 'final' : 'other'));
    const job = order.filter((o) => o !== 'other');
    expect(job).toEqual(['crop', 'upscale', 'final']);
    const final = calls[order.indexOf('final')];
    expect(final.args.some((a) => a.includes('crop='))).toBe(false);
  });

  it('adapter contract against a stub: args, tiling flag, output stored, stub failure → failed with reason', async () => {
    const { prepareDeepZoomClip } = await upscale();
    const okDir = path.join(dir, 'contract');
    const res = await prepareDeepZoomClip({
      input: FIXTURE, crop: CROP, sourceStart: 0.5, dur: 1, fps: 30, W, H, workDir: okDir, upscaler: await stubProvider(),
    });
    expect(res.status).toBe('completed');
    const args = JSON.parse(fs.readFileSync(STUB_LOG, 'utf8')) as string[];
    const flag = (f: string) => args[args.indexOf(f) + 1];
    expect(fs.readdirSync(flag('-i')).length).toBeGreaterThanOrEqual(29);
    expect(path.resolve(flag('-o')).startsWith(path.resolve(okDir))).toBe(true);
    expect([flag('-s'), flag('-n'), flag('-t')]).toEqual(['4', 'realesrgan-x4plus', '256']);
    expect(res.status === 'completed' && fs.existsSync(res.file)).toBe(true);
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', (res as { file: string }).file]);
    const probe = JSON.parse(stdout) as { streams: Array<{ width: number; height: number }>; format: { duration: string } };
    expect([probe.streams[0].width, probe.streams[0].height]).toEqual([W, H]);
    expect(Math.abs(Number(probe.format.duration) - 1)).toBeLessThanOrEqual(1 / 30);

    process.env.R12_STUB_FAIL = '1';
    try {
      const failed = await prepareDeepZoomClip({
        input: FIXTURE, crop: CROP, sourceStart: 0.5, dur: 1, fps: 30, W, H, workDir: path.join(dir, 'fail'), upscaler: await stubProvider(),
      });
      expect(failed.status).toBe('failed');
      expect(failed.status === 'failed' && failed.reason).toMatch(/vkCreateInstance failed/);
    } finally {
      delete process.env.R12_STUB_FAIL;
    }
  }, 60_000);

  it('zero real GPU or network calls', () => {
    expect(fetchCalls).toBe(0);
    expect(calls.every((c) => !/realesrgan-ncnn-vulkan/i.test(c.cmd))).toBe(true);
  });
});
