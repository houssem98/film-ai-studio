// Runs a command with FONTCONFIG_FILE already in its environment (see server/fonts.ts).
import { spawn } from 'node:child_process';
import '../server/fonts.ts';

spawn(process.argv.slice(2).join(' '), { stdio: 'inherit', shell: true }).on('exit', (code, signal) =>
  process.exit(code ?? (signal ? 1 : 0)),
);
