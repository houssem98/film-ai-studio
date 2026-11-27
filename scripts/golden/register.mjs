// Dev-only: `node --import ./scripts/golden/register.mjs server.ts` swaps @google/genai for a canned
// director so the browser golden run never calls (or pays for) Gemini.
import { registerHooks } from 'node:module';

const stub = new URL('./genai-stub.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@google/genai' && context.parentURL !== stub) return { url: stub, shortCircuit: true };
    return next(specifier, context);
  },
});
