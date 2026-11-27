import { fileURLToPath } from 'node:url';

// sharp's fontconfig reads this at the first text render. On Windows the native CRT only sees
// env present at process start, so entry points set it in a parent first (scripts/with-fonts.mjs,
// vite.config.ts for vitest workers); on POSIX setting it here is enough.
process.env.FONTCONFIG_FILE ??= fileURLToPath(new URL('./assets/fonts/fonts.conf', import.meta.url));
