import { GEMINI_MODELS } from '../gemini.ts';
import { VEO_DEFAULT_MODEL } from './veo.ts';

export const CONTINUITY_QUESTIONS = [
  'Is it the same person in both frames (face, build, skin tone)?',
  'Is the person wearing the same outfit in both frames?',
  'Is the color grade and lighting style consistent between the frames?',
  'Are both frames free of distorted faces, extra limbs and garbled text?',
];

// Unverified model id until H1; must stay distinct from director + generators.
export const DEFAULT_JUDGE_MODEL = 'gemini-2.5-pro';
const NOT_A_JUDGE = new Set<string>([GEMINI_MODELS.analysis, VEO_DEFAULT_MODEL, 'mock', 'veo', 'comfyui']);

export interface ContinuityJudge {
  modelId: string;
  ask(q: { question: string; frameA: string; frameB: string; trial: number }): Promise<boolean>;
}

// A single judged call is a biased coin: ask each question n times and take the majority.
export async function checkContinuity(frames: string[], judge: ContinuityJudge, n = 5) {
  if (NOT_A_JUDGE.has(judge.modelId)) {
    throw new Error(`Continuity judge "${judge.modelId}" must differ from the director and generator models.`);
  }
  const out: Array<{ pair: [number, number]; verdict: 'pass' | 'fail'; yes: number[] }> = [];
  for (let i = 0; i + 1 < frames.length; i += 1) {
    const yes = await Promise.all(
      CONTINUITY_QUESTIONS.map(async (question) => {
        const answers = await Promise.all(
          Array.from({ length: n }, (_, trial) => judge.ask({ question, frameA: frames[i], frameB: frames[i + 1], trial })),
        );
        return answers.filter((a) => a === true).length;
      }),
    );
    out.push({ pair: [i, i + 1], verdict: yes.every((y) => y * 2 > n) ? 'pass' : 'fail', yes });
  }
  return out;
}
