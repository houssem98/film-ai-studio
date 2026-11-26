# CINEMA JOURNAL — append-only, one entry per tick

## 2026-11-26 · design · T01
- Wrote ledger + graph (docs/CINEMA_ROADMAP.md), checker/scheduler (scripts/roadmap-check.mjs), loop spec (CINEMA_LOOP.md).
- Gate: `node scripts/roadmap-check.mjs --self-check` → see verification below.
- Next: T00 (deps not installed; `bun` absent; tsc unavailable). L1 runnable in parallel.

## 2026-11-26T17:27Z · tick 1 · T00
- Gate `npx tsc --noEmit && npx vitest run`: first run RED — 4/4 tests passed but e2e afterAll `rmSync` EPERM (Windows: SQLite WAL handle + render-worker interval never closed).
- Fix: `closeDb()` (server/db.ts), `stopRenderWorker()` (renderWorker.ts), called in e2e afterAll. Re-run GREEN: tsc 0, 2/2 files, 4/4 tests. gate-guard clean. T00 closed.
- New failure mode: Windows file locks on teardown — any future test that opens the DB must close it.
- Next: R1 (needs gate test first). Runnable: R1–R7, L1, G1.

## 2026-11-26 · design · K1–K3
- Added council tasks K1 (after R9, gates R10), K2 (after G4–G6, gates H1), K3 (after D2, C2, R12, R13, gates S2). Protocol: docs/CINEMA_COUNCIL.md (2 Opus reviewers attacker/auditor + Opus chair xhigh, ≤2 convenings, findings count only as red→green tests).
- CINEMA_LOOP.md step 3 routes `K*` to the protocol; /cinema reinstalled. roadmap-check: 2/32 closed, exit 0.
