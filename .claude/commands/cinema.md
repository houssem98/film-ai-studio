---
description: run one iteration of CINEMA_LOOP.md
---
<!-- generated from CINEMA_LOOP.md · regenerate: node ~/.claude/scripts/loop-prompt.mjs cinema --install -->
# CINEMA LOOP — one iteration of the FrameForge cinematic-engine ledger

Goal (restate every tick): FrameForge produces an MMA "cinematic athlete edit" like the reference — brief + fighter ref photo + hook clip + music → verified 1080×1920 30fps ~37s MP4 — with hero shots from swappable providers (mock → Veo → ComfyUI/Wan 2.2). Ledger, graph, format spec, decisions: docs/CINEMA_ROADMAP.md. Journal: docs/CINEMA_JOURNAL.md.

Each tick, in order:
1. Health: read the last journal entry. Under 100 s old and not written by you → another instance is running → stop the loop. Ticks used = journal entries headed `tick`.
2. Schedule: run `node scripts/roadmap-check.mjs`. Non-zero → repairing the drift is this tick's task. Else take the first `next:` line. No `next:` → journal "blocked on human: <ids>", stop the loop.
3. Read that task's block (files, assert, esc) plus Ref format spec + Decisions. Read only code the task names or calls. Task id `K*` → run docs/CINEMA_COUNCIL.md in place of steps 4–5.
4. Test first: gate test file missing → write it from the `assert:` lines, one expect per assert, thresholds verbatim. Run it: it must FAIL (proves it bites). Commit `cinema(<ID>): gate`. Go to 8.
5. Else make the smallest change that turns the gate green. Reuse repo patterns (renderWorker queue, SVG→PNG graphics, withRetry, ffprobe helpers). No refactors outside the task.
6. Verify, stop at first non-zero: task gate → `npx tsc --noEmit` → `npx vitest run` (only the open task's own gate files may be red) → `node ~/.claude/scripts/gate-guard.mjs` → `node scripts/roadmap-check.mjs`. Failure → journal it, go to 8.
7. Green → mark `[x]`, run `node scripts/roadmap-check.mjs --write-graph`, commit locally `cinema(<ID>): <title>`. Never push.
8. Journal (append, dated `## <ISO> · tick <n> · <ID>`): gate cmd · verdict · new failure mode? · next. ≤ 5 lines; "no change" when nothing moved.
9. Schedule the next wakeup in 120 s.

Hard rules:
- Gates grow, never shrink: never edit tests/holdout/** after creation, never loosen a pre-registered threshold, never add skip/only. Removing an assertion is an escalation naming it and why.
- `esc:` acts are never done by the loop. Do the $0 reversible prep, add `  - state: escalated` under the task, journal `ESCALATE <ID>: <act>`, move on. An `esc:` task closes only after a human adds `  - approved:`.
- Escalate, never decide alone: push/PR/deploy/post; any file entering the repo you did not write (fonts, weights, downloaded workflows); any paid call (Gemini, Veo, GPU rental) — spend cap is $0 until H1 is approved with a cap; license decisions; UI claims not exercised in a browser; anything unverifiable this tick.
- Generation defaults to the `mock` provider; a test asserts it.
- A gate over 8 min is a design error: shrink the fixture, never raise the timeout. Long renders run in background; no sleep loops.

Stop, checked every tick:
- Target: every task is `[x]` or waiting on a human, and the R9 gate ran green this tick.
- Budget: 80 ticks total; 4 ticks on one task without its gate going green → `state: escalated` (reason: stuck), move on.
- Stall: 3 consecutive ticks with no ledger change and no new failure mode → journal it, stop the loop.
A failed gate is a result. If every remaining path is red or human-blocked, say so and stop — do not invent work.
