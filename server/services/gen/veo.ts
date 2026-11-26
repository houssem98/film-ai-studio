import fs from 'node:fs';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import { withRetry } from '../gemini.ts';
import type { GenerationProvider } from './provider.ts';

export type VeoClient = Pick<GoogleGenAI, 'models' | 'operations' | 'files'>;

export const VEO_DEFAULT_MODEL = 'veo-3.0-generate-001';

// Contract-only until G6 (spend cap) + H1: not registered in the worker by default.
export function createVeoProvider(
  client: VeoClient,
  { model = VEO_DEFAULT_MODEL, pollMs = 10_000 }: { model?: string; pollMs?: number } = {},
): GenerationProvider {
  return {
    id: 'veo',
    maxPromptChars: 2000,
    costPerSecondUsd: 0.75, // conservative estimate, unverified until H1
    async submit(spec, outDir, signal) {
      if (spec.aspect === '1:1') throw new Error('Veo supports 16:9 and 9:16 only.');
      let op = await withRetry('veo_generate', () =>
        client.models.generateVideos({
          model,
          prompt: spec.prompt,
          config: {
            numberOfVideos: 1,
            aspectRatio: spec.aspect,
            durationSeconds: Math.min(8, Math.max(4, Math.round(spec.duration))),
            seed: spec.seed,
          },
        }),
      );
      while (!op.done) {
        if (signal?.aborted) throw new Error('Generation cancelled');
        await new Promise((r) => setTimeout(r, pollMs));
        const current = op;
        op = await withRetry('veo_poll', () => client.operations.getVideosOperation({ operation: current }));
      }
      if (op.error) throw new Error(`Veo operation failed: ${String(op.error.message ?? JSON.stringify(op.error))}`);
      const video = op.response?.generatedVideos?.[0]?.video;
      if (!video) {
        const reasons = op.response?.raiMediaFilteredReasons ?? [];
        throw new Error(reasons.length ? `Veo blocked by safety filter: ${reasons.join('; ')}` : 'Veo returned no video.');
      }
      fs.mkdirSync(outDir, { recursive: true });
      const file = path.join(outDir, `veo-${spec.seed}.mp4`);
      await withRetry('veo_download', () => client.files.download({ file: video, downloadPath: file }));
      return { file };
    },
  };
}
