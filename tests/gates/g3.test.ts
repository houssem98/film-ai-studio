import { describe, expect, it } from 'vitest';
import type { CameraPreset, ShotSpec } from '../../src/types/studio.ts';

const PRESETS: CameraPreset[] = ['crash_zoom', 'dolly_in', 'orbit', 'fpv', 'bullet_time', 'low_angle_push', 'handheld'];

const SPEC: ShotSpec = {
  subject: 'welterweight fighter, shaved head, scar over left brow',
  wardrobe: 'black fight shorts with gold trim, red hand wraps',
  action: 'walks out through haze toward the cage',
  camera: 'low_angle_push',
  aspect: '9:16',
  duration: 3,
  seed: 5,
};

const mod = () => import('../../server/services/gen/cameraPrompts.ts');

describe('G3 ShotSpec + camera prompt library', () => {
  it.each(PRESETS)('%s maps to a non-empty fragment', async (p) => {
    const { CAMERA_PROMPTS } = await mod();
    expect(CAMERA_PROMPTS[p]?.trim().length).toBeGreaterThan(0);
  });

  it('buildShotPrompt includes subject, wardrobe, camera fragment, "9:16"', async () => {
    const { CAMERA_PROMPTS, buildShotPrompt } = await mod();
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    const prompt = buildShotPrompt(SPEC, mockProvider.maxPromptChars);
    expect([SPEC.subject, SPEC.wardrobe, CAMERA_PROMPTS[SPEC.camera], '9:16'].filter((s) => !prompt.includes(s!))).toEqual([]);
  });

  it('length ≤ provider max (oversized subject still keeps camera fragment + aspect)', async () => {
    const { CAMERA_PROMPTS, buildShotPrompt } = await mod();
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    const long: ShotSpec = { ...SPEC, camera: 'crash_zoom', subject: 'sweat-soaked fighter '.repeat(400) };
    const prompt = buildShotPrompt(long, mockProvider.maxPromptChars);
    expect(prompt.length).toBeLessThanOrEqual(mockProvider.maxPromptChars);
    expect([CAMERA_PROMPTS.crash_zoom, '9:16'].filter((s) => !prompt.includes(s))).toEqual([]);
  });
});
