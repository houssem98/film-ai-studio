// Canned @google/genai for the browser golden run: every generateContent returns one fight-edit plan.
import { ThinkingLevel, Type } from '@google/genai';

export { ThinkingLevel, Type };

const moves = ['crash_zoom', 'push_in', 'punch_in', 'shake', 'pull_out', 'dutch', 'push_in', 'whip_pan', 'crash_zoom'];
const plan = {
  hookText: 'He waited his whole life for this night',
  shots: moves.map((cameraMove, i) => ({
    description: `hero shot ${i + 1}: fighter in the cage, hard rim light`,
    captionLine: ['Hands wrapped tight', 'The long walk', 'Feet on canvas', 'Eyes locked', 'Through the light', 'No way back', 'The corner roars', 'One more round', 'Belt raised high'][i],
    duration: 3.5,
    cameraMove,
    transition: ['flash_black', 'zoom_blur', 'cut', 'whip'][i % 4],
  })),
};

export class GoogleGenAI {
  models = { generateContent: async () => ({ text: JSON.stringify(plan) }) };
}
