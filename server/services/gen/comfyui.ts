import fs from 'node:fs';
import path from 'node:path';
import { withRetry } from '../gemini.ts';
import type { GenerationProvider } from './provider.ts';

const TEMPLATE = JSON.parse(fs.readFileSync(new URL('./workflows/wan22_i2v.json', import.meta.url), 'utf8')) as unknown;
// Wan 2.2 A14B 720p class; both sides multiples of 16.
const SIZE = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [960, 960] } as const;
const WAN_FPS = 16;
// Wan clip length must be 4n + 1 frames.
const wanFrames = (seconds: number) => 4 * Math.max(1, Math.round((seconds * WAN_FPS) / 4)) + 1;

type OutputFile = { filename: string; subfolder: string; type: string };

function fill(node: unknown, vars: Record<string, unknown>): unknown {
  if (typeof node === 'string') {
    const m = /^\{\{(\w+)\}\}$/.exec(node);
    if (!m) return node;
    if (!(m[1] in vars)) throw new Error(`Workflow placeholder {{${m[1]}}} has no value.`);
    return vars[m[1]];
  }
  if (Array.isArray(node)) return node.map((n) => fill(n, vars));
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v, vars)]));
  return node;
}

function findVideo(outputs: Record<string, Record<string, unknown>>): OutputFile | undefined {
  for (const out of Object.values(outputs)) {
    for (const v of Object.values(out)) {
      const hit = Array.isArray(v) && (v as OutputFile[]).find((f) => typeof f?.filename === 'string' && f.filename.endsWith('.mp4'));
      if (hit) return hit;
    }
  }
}

// An abandoned prompt keeps the rented GPU busy: drop it from the queue, and interrupt it only if it is the one
// running (a bare /interrupt would kill whatever runs). Best-effort: the job is already failing.
async function stopPrompt(baseUrl: string, promptId: string): Promise<void> {
  const post = (p: string, body: unknown) =>
    fetch(`${baseUrl}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const q = (await (await fetch(`${baseUrl}/queue`)).json()) as { queue_running?: unknown[][] };
    if (q.queue_running?.some((e) => e[1] === promptId)) await post('/interrupt', { prompt_id: promptId });
    await post('/queue', { delete: [promptId] });
  } catch {
    // ComfyUI unreachable: nothing more to do.
  }
}

// ComfyUI runs as a separate HTTP service (GPL-3.0; never linked or bundled).
export function createComfyProvider({
  baseUrl,
  pollMs = 5000,
  timeoutMs = 30 * 60_000,
}: {
  baseUrl: string;
  pollMs?: number;
  timeoutMs?: number;
}): GenerationProvider {
  return {
    id: 'comfyui',
    maxPromptChars: 2000,
    costPerSecondUsd: 0.1, // rented-GPU estimate per output second, unverified until H1
    billedSeconds: (spec) => wanFrames(spec.duration) / WAN_FPS,
    async submit(spec, outDir, signal) {
      const deadline = Date.now() + timeoutMs;
      if (!spec.refImage) throw new Error('Wan 2.2 I2V needs a reference image (refImage).');
      const call = (p: string, init: () => RequestInit = () => ({})) =>
        withRetry(`comfyui ${p.split('?')[0]}`, async () => {
          const r = await fetch(`${baseUrl}${p}`, { ...init(), signal });
          if (!r.ok) throw new Error(`ComfyUI ${init().method ?? 'GET'} ${p.split('?')[0]} → ${r.status}`);
          return r;
        });

      const refImage = spec.refImage;
      const up = (await (
        await call('/upload/image', () => {
          const form = new FormData();
          form.append('image', new Blob([fs.readFileSync(refImage)]), path.basename(refImage));
          form.append('overwrite', 'true');
          return { method: 'POST', body: form };
        })
      ).json()) as { name: string; subfolder?: string };

      const [width, height] = SIZE[spec.aspect];
      const graph = fill(TEMPLATE, {
        prompt: spec.prompt,
        image: up.subfolder ? `${up.subfolder}/${up.name}` : up.name,
        seed: spec.seed,
        frames: wanFrames(spec.duration),
        width,
        height,
      });
      const queued = (await (
        await call('/prompt', () => ({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: graph, client_id: 'frameforge' }),
        }))
      ).json()) as { prompt_id: string; node_errors?: Record<string, unknown> };
      if (queued.node_errors && Object.keys(queued.node_errors).length) {
        throw new Error(`ComfyUI rejected workflow: ${JSON.stringify(queued.node_errors).slice(0, 500)}`);
      }

      type History = { status?: { status_str?: string; messages?: unknown }; outputs?: Record<string, Record<string, unknown>> };
      let entry: History | undefined;
      try {
        for (;;) {
          if (signal?.aborted) throw new Error('Generation cancelled');
          if (Date.now() > deadline) throw new Error(`ComfyUI job timed out after ${Math.round(timeoutMs / 1000)} s.`);
          entry = ((await (await call(`/history/${queued.prompt_id}`)).json()) as Record<string, History>)[queued.prompt_id];
          if (entry) break;
          await new Promise((r) => setTimeout(r, pollMs));
        }
      } catch (err) {
        await stopPrompt(baseUrl, queued.prompt_id);
        throw err;
      }
      if (entry.status?.status_str === 'error') {
        throw new Error(`ComfyUI execution failed: ${JSON.stringify(entry.status.messages ?? '').slice(0, 500)}`);
      }
      const video = findVideo(entry.outputs ?? {});
      if (!video) throw new Error('ComfyUI finished without an mp4 output.');

      const q = new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type });
      const bytes = Buffer.from(await (await call(`/view?${q}`)).arrayBuffer());
      fs.mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, `comfy-${spec.seed}.mp4`);
      fs.writeFileSync(file, bytes);
      return { file };
    },
  };
}
