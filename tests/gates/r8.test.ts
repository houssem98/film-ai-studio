import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIGHT_EDIT_TEMPLATE } from '../../src/constants/templates.ts';
import { planAthleteEdit, type AthleteEditPlan } from '../../server/services/gemini.ts';

// Model output deliberately off-spec: 12 shots, long caption, blank hook, out-of-enum moves, durations not summing to 37.
const mockJson = {
  hookText: '   ',
  shots: Array.from({ length: 12 }, (_, i) => ({
    description: `shot ${i}`,
    captionLine:
      i === 0 ? 'Reaching the top may be easy but staying there is the real fight' : 'Hands wrapped tight',
    duration: i % 2 ? 5 : 1.2,
    cameraMove: i === 0 ? 'barrel_roll' : 'crash_zoom',
    transition: i === 0 ? 'spin_360' : i === 1 ? 'crossfade' : 'flash_black',
  })),
};

let fetchCalls = 0;
let modelCalls = 0;
const realFetch = globalThis.fetch;
let plan: AthleteEditPlan;

beforeAll(async () => {
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('network blocked in R8 gate');
  }) as typeof fetch;
  const client = {
    models: {
      generateContent: async () => {
        modelCalls += 1;
        return { text: JSON.stringify(mockJson) };
      },
    },
  } as unknown as Parameters<typeof planAthleteEdit>[1];
  plan = await planAthleteEdit({ fighterName: 'Diomande', brief: 'title fight walkout', language: 'en' }, client);
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

describe('R8 fight_edit director (mocked Gemini)', () => {
  it('mocked Gemini JSON → 8–10 shots', () => {
    expect(plan.shots.length).toBeGreaterThanOrEqual(8);
    expect(plan.shots.length).toBeLessThanOrEqual(10);
  });

  it('every captionLine ≤ 7 words', () => {
    for (const s of plan.shots) expect(s.captionLine.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(7);
  });

  it('hookText non-empty', () => {
    expect(plan.hookText.trim().length).toBeGreaterThan(0);
  });

  it('out-of-enum cameraMove/transition coerced to defaults', () => {
    expect(plan.shots[0].cameraMove).toBe(FIGHT_EDIT_TEMPLATE.defaultCameraMove);
    expect(plan.shots[0].transition).toBe(FIGHT_EDIT_TEMPLATE.defaultTransition);
    expect(plan.shots[1].transition).toBe(FIGHT_EDIT_TEMPLATE.defaultTransition);
    expect(plan.shots[2].cameraMove).toBe('crash_zoom');
    expect(plan.shots[2].transition).toBe('flash_black');
  });

  it('total 37s ±0.5', () => {
    const total = plan.hookSeconds + plan.shots.reduce((a, s) => a + s.duration, 0);
    expect(Math.abs(total - 37)).toBeLessThanOrEqual(0.5);
  });

  it('no network call made', () => {
    expect(modelCalls).toBe(1);
    expect(fetchCalls).toBe(0);
  });
});
