import { describe, expect, it } from 'vitest';

type Ask = { question: string; frameA: string; frameB: string; trial: number };
const FRAMES = ['f0.png', 'f1.png', 'f2.png', 'f3.png'];
const Y = true;
const N = false;

// Scripted judge: answers[pair][question] = 5 trial answers; default all yes.
function scriptedJudge(modelId: string, script: Record<number, Record<number, boolean[]>>, questions: string[]) {
  const calls: Ask[] = [];
  return {
    calls,
    judge: {
      modelId,
      ask: async (q: Ask) => {
        calls.push(q);
        const pair = FRAMES.indexOf(q.frameA);
        return script[pair]?.[questions.indexOf(q.question)]?.[q.trial] ?? true;
      },
    },
  };
}

const mod = () => import('../../server/services/gen/continuity.ts');

describe('C2 continuity QC (judged)', () => {
  it('binary questions per shot pair, n = 5, majority verdict', async () => {
    const { CONTINUITY_QUESTIONS, DEFAULT_JUDGE_MODEL, checkContinuity } = await mod();
    const { calls, judge } = scriptedJudge(DEFAULT_JUDGE_MODEL, {}, CONTINUITY_QUESTIONS);
    const out = await checkContinuity(FRAMES, judge);
    const perPair = (i: number) => calls.filter((c) => c.frameA === FRAMES[i] && c.frameB === FRAMES[i + 1]);
    expect(CONTINUITY_QUESTIONS.length >= 3 && CONTINUITY_QUESTIONS.every((q) => /^(Is|Are|Does|Do) .+\?$/.test(q))).toBe(true);
    expect(out.map((r) => r.pair)).toEqual([[0, 1], [1, 2], [2, 3]]);
    expect([0, 1, 2].map((i) => perPair(i).length)).toEqual([0, 1, 2].map(() => 5 * CONTINUITY_QUESTIONS.length));
    expect(new Set(perPair(0).map((c) => `${c.question}#${c.trial}`)).size).toBe(5 * CONTINUITY_QUESTIONS.length);
  });

  it('judge model id ≠ generator and director ids', async () => {
    const { CONTINUITY_QUESTIONS, DEFAULT_JUDGE_MODEL, checkContinuity } = await mod();
    const { GEMINI_MODELS } = await import('../../server/services/gemini.ts');
    const { VEO_DEFAULT_MODEL } = await import('../../server/services/gen/veo.ts');
    const taken = [GEMINI_MODELS.analysis, VEO_DEFAULT_MODEL, 'mock'];
    const rejected = await Promise.all(
      taken.map((id) =>
        checkContinuity(FRAMES, scriptedJudge(id, {}, CONTINUITY_QUESTIONS).judge).then(
          () => false,
          () => true,
        ),
      ),
    );
    expect([taken.includes(DEFAULT_JUDGE_MODEL), ...rejected]).toEqual([false, true, true, true]);
  });

  it('mocked judge answers → expected verdicts', async () => {
    const { CONTINUITY_QUESTIONS, DEFAULT_JUDGE_MODEL, checkContinuity } = await mod();
    const { judge } = scriptedJudge(
      DEFAULT_JUDGE_MODEL,
      {
        1: { 1: [Y, N, Y, N, Y] }, // 3/5 yes → that question passes
        2: { 0: [N, Y, N, N, Y] }, // 2/5 yes → pair fails
      },
      CONTINUITY_QUESTIONS,
    );
    const out = await checkContinuity(FRAMES, judge);
    expect(out.map((r) => [r.verdict, r.yes])).toEqual([
      ['pass', CONTINUITY_QUESTIONS.map(() => 5)],
      ['pass', CONTINUITY_QUESTIONS.map((_, q) => (q === 1 ? 3 : 5))],
      ['fail', CONTINUITY_QUESTIONS.map((_, q) => (q === 0 ? 2 : 5))],
    ]);
  });
});
