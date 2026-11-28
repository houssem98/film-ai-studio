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

## 2026-11-26T17:34Z · tick 2 · R1
- Test-first: wrote tests/gates/r1.test.ts from 5 asserts. `npx vitest run tests/gates/r1.test.ts` → RED as required (4 fail, 1 pass: escape already holds via escapeXml — kept as regression guard).
- Committed `cinema(R1): gate`. No new failure mode.
- Next: R1 implementation (cinematic_caption template, system serif fallback); fonts esc after.

## 2026-11-26T17:39Z · tick 3 · R1
- Implemented `cinematic_caption` (motionGraphics.ts + MotionTemplateId). Gate `npx vitest run tests/gates/r1.test.ts` GREEN 5/5; tsc 0; full suite 3 files / 9 tests; gate-guard clean; roadmap-check 0. Commit 6620848.
- Eyeballed previews (system fallback fonts): EN serif small-caps one line; AR shaped + joined, correct RTL order, but renders in a sans fallback (no Noto Naskh/Amiri installed). Previews: C:\Users\UNICEN~1\AppData\Local\Temp\claude\56acf49889eb64da\6430a1e2-8ef7-4e54-b3c1-e1d10662927b\scratchpad\r1\{en,ar}.png
- ESCALATE R1: add OFL fonts (e.g. Cinzel + Noto Naskh Arabic) under server/assets/fonts and approve the Arabic golden PNG. state: escalated.
- Next: R2 (test-first).

## 2026-11-26T17:43Z · tick 4 · R2
- Test-first: tests/gates/r2.test.ts — 3 solid-colour clips via API render, transitions centred on the cut (midpoints 2.0s/4.0s), two renders cover zoom_blur, flash_black, whip. Gate RED as required: midpoint PSNR = Infinity (hard cut today); duration check already within 1 frame; renders ~4s each.
- Design pinned by the test: transition window straddles the cut, so clips need source handles (fixture uses sourceIn 0.5 of 3s sources).
- Next: R2 implementation (xfade chain on the main video track).

## 2026-11-26T17:52Z · tick 5 · R2
- Implemented xfade chain: butting clips on one track with zoom_blur/flash_black/whip link via `xfade` (fade+zoompan+gblur / fadeblack / slideleft), window centred on cut, clamped to source handles. Gate `npx vitest run tests/gates/r2.test.ts` GREEN 3/3 (11.7s); tsc 0; full suite 4 files / 12 tests; gate-guard clean; roadmap-check 0. R2 closed.
- Fixed tsc error in r2 gate (`typeof job` narrowed to null) — annotation only, no assertion touched. fadeblack midpoint probed opaque black on yuva420p.
- New failure mode: vitest from Git Bash (`cd /c/...`) dies at collection "Cannot read properties of undefined (reading 'config')" on every suite — run gates from PowerShell.
- Next: R3 (test-first).

## 2026-11-26T18:00Z · tick 6 · R3
- Test-first: tests/gates/r3.test.ts — 7 presets + `none` through the real clip path (`buildVisualColorAndFramingFilters` with `cameraMove`, cover fit, fps), lossless x264 on 2s testsrc2 270×480; asserts exit 0, exact res, 60 frames (uncapped), SSIM vs none < 0.97, none vs source > 0.99.
- Gate `npx vitest run tests/gates/r3.test.ts` RED as required: builder not exported → beforeAll TypeError. No new failure mode.
- Next: R3 implementation (export builder, `CameraMove` type, preset filters).

## 2026-11-26T18:04Z · tick 7 · R3
- Implemented `CameraMove` + `cameraMoveFilters` in the clip filter builder (now exported): push_in/pull_out/crash_zoom/punch_in via fps-normalised zoompan; shake/whip_pan via overscan + time-varying crop (whip adds horizontal gblur in last 0.3s); dutch = 6° rotate with cover overscan. Gate `npx vitest run tests/gates/r3.test.ts` GREEN 8/8 (10.6s); tsc 0; suite 5 files / 20 tests; gate-guard clean; roadmap-check 0. R3 closed.
- Not yet exposed in UI/director (UI needs browser; R8). Look unreviewed by eye → R10. No new failure mode.
- Next: R4 (test-first).

## 2026-11-26T18:07Z · tick 8 · R4
- Test-first: tests/gates/r4.test.ts — pure `buildSpeedRampSegments` exact source ranges; API render of 4s clip (in 0.5, ramp 1.5s→0.4) checked for duration ±1 frame + A/V ≤ 50 ms. Grew one expect: frame at 3.9s must be footage (PSNR vs canvas < 30), because the base canvas pads every timeline to full length and masks a short clip.
- Gate `npx vitest run tests/gates/r4.test.ts` RED as required: builder missing; footage frame = canvas (48.1 dB). A/V sync already within 50 ms (kept as guard).
- Next: R4 implementation (speedRamp segments → per-segment setpts/atempo).

## 2026-11-26T18:11Z · tick 9 · R4
- Implemented `SpeedRamp` + exported `buildSpeedRampSegments` (≤2 segments). Video: piecewise `setpts` over the handle-extended window (R2 links use the last segment's speed for tail room). Audio: asplit → atrim → per-segment atempo → concat. Gate `npx vitest run tests/gates/r4.test.ts` GREEN 3/3 (14.8s); tsc 0; suite 6 files / 23 tests; gate-guard clean; roadmap-check 0. R4 closed.
- Gap: A/V ≤ 50 ms is padded by anullsrc/canvas, so audio ramp timing is only proven to build, not to land; R9 e2e should catch drift. No new failure mode.
- Next: R5 (test-first).

## 2026-11-26T18:15Z · tick 10 · R5
- Test-first: tests/gates/r5.test.ts — static mid-gray (lossless) through the real clip filter path with `colorGrade` + `filmGrain`; first two luma frames compared.
- Gate `npx vitest run tests/gates/r5.test.ts` RED as required: grain on PSNR = Infinity; mma_cinematic YAVG 128 == natural 128 (unknown preset falls back). Grain-off identity already holds (guard). No new failure mode.
- Next: R5 implementation (mma_cinematic preset in templates.ts, temporal `noise=` when filmGrain).

## 2026-11-26T18:19Z · tick 11 · R5
- Implemented `mma_cinematic` preset (contrast 1.22, sat 0.92, bright −0.05, teal shadows / warm mids) + `filmGrain` → luma temporal `noise=c0s=12:c0f=t+u`. Gate `npx vitest run tests/gates/r5.test.ts` GREEN 3/3 (2.5s); tsc 0; suite 7 files / 26 tests; gate-guard clean; roadmap-check 0. R5 closed.
- Preset auto-lists in editor/storyboard grade selects (data-driven) — not exercised in a browser; grain toggle has no UI yet; Gemini grade list untouched (R8). No new failure mode.
- Next: R6 (test-first).

## 2026-11-26T18:26Z · tick 12 · R6
- Test-first: tests/gates/r6.test.ts — `watermark` template at 1080×1920: alpha bbox area < 2%, bbox inside 8% safe margins, title escaped. RED as required: area 278460 ≥ 41472 (unknown id falls back to a big template), left 85 < margin 86. Escape already holds (guard).
- Human input: GEMINI_API_KEY stored in gitignored .env (tests don't load it; loop stays mock, cap $0). Free models.list → 200, 65 models, Gemini 2.5–3.8 + TTS + image models, **no veo-*** → G4/H1 may need billing or an image-model provider. L1 descoped to Gemini-only per user ("don't worry it's all about gemini" / "do whatever you find convenient"), `approved:` recorded.
- Next: R6 implementation.

## 2026-11-26T18:28Z · tick 13 · R6
- Implemented `watermark` template: escaped title, 0.7-opacity sans at 2.4% of the short side, top-right anchored inside safe margins. Gate `npx vitest run tests/gates/r6.test.ts` GREEN 3/3; tsc 0; suite 8 files / 29 tests; gate-guard clean; roadmap-check 0. R6 closed.
- Not in MOTION_TEMPLATES picker (same as cinematic_caption) — R8 wires both. No new failure mode.
- Next: R7 (test-first; gate + holdout).

## 2026-11-26T18:31Z · design · L1
- User reversed the tick-12 waiver: "make license check like original one with ComfyUI, Wan, LTX, Hunyuan, OpenMontage, IV Studio". L1 assert restored verbatim, `approved:` line removed; esc (per-component legal adoption) stands. G5/ComfyUI path unchanged.

## 2026-11-26T18:40Z · tick 14 · R7
- Test-first: tests/gates/r7.test.ts (120 BPM clicks, 20s) + tests/holdout/r7.holdout.test.ts (97/143 BPM over seeded pink noise amp 0.1 = −20 dB re click peak). Interface pinned: `detectBeats(file) → Promise<seconds[]>`; one-to-one greedy match ±30 ms; matched ≥ 0.95, extra/truth ≤ 0.05. Holdout written before beats.ts exists — frozen now.
- Fixture check before freezing found `adelay`+`atrim` shifted clicks to 0.047s and cut 120 BPM to 19.80s → offset moved into the aevalsrc expression; truth cutoff `< DUR−0.01` so the real 19.97s click at 143 BPM isn't scored as an extra. Re-verified: clicks at 0.250/0.750…, all files 20.000s.
- Gate `npx vitest run tests/gates/r7.test.ts tests/holdout/r7.holdout.test.ts` RED as required: module missing. New failure mode: adelay/atrim on lavfi aevalsrc drops leading samples — verify generated fixtures by sample, not by filter intent.
- Next: R7 implementation (server/services/beats.ts#detectBeats).

## 2026-11-26T18:45Z · tick 15 · R7
- Implemented server/services/beats.ts `detectBeats`: ffmpeg → mono 22.05 kHz f32 → 11.6 ms log-energy frames → positive flux → peaks above local (±1.5 s) mean + 2σ, 100 ms min gap. Tuned only on a scratch dev set (88/131/171 BPM noise amp 0.1, 110/150 BPM amp 0.2, other seeds): 100% matched, 0 extras, max err 11 ms.
- Gate `npx vitest run tests/gates/r7.test.ts tests/holdout/r7.holdout.test.ts` GREEN 3/3 — holdout looked at once, after dev tuning. tsc 0; suite 10 files / 32 tests; gate-guard clean; roadmap-check 0. R7 closed.
- Limits: onset-based, no tempo grid — real music with off-beat transients will over-detect; R9/D1 should snap to a grid if needed. No new failure mode.
- Next: scheduler says R11 (MediaPipe, esc-heavy) — R8 still blocked on R1 fonts.

## 2026-11-26T18:39Z · tick 16 · R11
- ESCALATE R11: human supplies tests/fixtures/face_clip.mp4 (own footage, ≤ 10 s, one face visible ≥ 90% of frames and moving across frame) + approves `python -m pip install mediapipe` (py 3.12.10 present, mediapipe absent) and the face_landmarker.task download.
- Gate deliberately not written yet: without the fixture it is red only for "file missing" (proves nothing) and would sit red in every later `npx vitest run`. Write it test-first the tick the fixture lands. Planned interface: `trackFaces(file, {python?}) → {width, height, isolated, frames: (box|null)[], path: {cx,cy}[]}`.
- No new failure mode. Next: L1.

## 2026-11-26T18:43Z · tick 17 · L1
- Test-first: tests/gates/l1.test.ts parses the docs/LICENSES.md table (Component | Source | Fetched | License | Commercial): exactly one row per 8 named components; per row https source, `Fetched` UTC stamp not in future ("fetched this tick" is a process claim — stamp is the checkable half), license id = SPDX token or `LicenseRef-*`, commercial ∈ {yes, no, review}.
- Gate `npx vitest run tests/gates/l1.test.ts` RED as required: 9/9 fail (file missing). tsc 0; gate-guard clean. No new failure mode.
- Next: L1 fill (fetch each source, $0), then escalate adoption decisions.

## 2026-11-26T18:47Z · tick 18 · L1
- Filled docs/LICENSES.md from GitHub/HF APIs + raw license files: ComfyUI GPL-3.0 (Comfy-Org), Wan 2.2 Apache-2.0, LTX-2 weights community licence (≥ $10M revenue → paid), HunyuanVideo Tencent community (no EU/UK/KR, > 100M MAU), OpenMontage AGPL-3.0 (OpenMontageInc canonical; look-alike repos flagged), IV Studio MIT (hollisorg, young), MediaPipe + Face Mesh V2 card Apache-2.0, Real-ESRGAN BSD-3 (weights terms unverified).
- Gate `npx vitest run tests/gates/l1.test.ts` GREEN 9/9; tsc 0; suite 11 files / 41 tests; gate-guard clean; roadmap-check 0. ESCALATE L1: adoption decision per component (legal) — esc task, not closed.
- New failure mode: journal stamps for ticks 16–17 were local time (UTC+1) labelled Z → future stamps would trip step-1 health check; corrected to 18:39Z / 18:43Z. Stamp from `(Get-Date).ToUniversalTime()` only.
- Next: G1 (test-first).

## 2026-11-26T18:50Z · tick 19 · G1
- Test-first: tests/gates/g1.test.ts pins `GenSpec {prompt, aspect, duration, seed}` + `mockProvider.submit(spec, outDir) → {file}`; 9:16·2s and 16:9·1.5s → mp4, w·den == h·num, stream duration === spec; same spec+seed twice → equal sha256; `config.generationProvider` === 'mock' with GENERATION_PROVIDER unset.
- Gate `npx vitest run tests/gates/g1.test.ts` RED as required: 4/4 (mock.ts missing; config field undefined). tsc red until provider.ts exists (type import) — same as R7's one-tick window. No new failure mode.
- Next: G1 implementation.

## 2026-11-26T18:55Z · tick 20 · G1
- Implemented server/services/gen/provider.ts (`GenSpec`, `GenerationProvider`) + gen/mock.ts: testsrc2 at 540×960 / 960×540 / 720×720, hue tinted by seed, single-thread bitexact x264, metadata stripped; `config.generationProvider` = GENERATION_PROVIDER or 'mock'.
- Gate `npx vitest run tests/gates/g1.test.ts` GREEN 4/4 (1.2s); tsc 0; suite 12 files / 45 tests; gate-guard clean; roadmap-check 0. G1 closed.
- No new failure mode. Next: per scheduler (G2/G3 unblocked).

## 2026-11-26T18:59Z · tick 21 · G2
- Test-first: tests/gates/g2.test.ts pins `POST /api/projects/:id/generations {shots}` → 202 `{jobs}`, `GET /api/generations/:id` → `{job: {id, status, assetId, error}}`, `POST /api/generations/:id/cancel`, `initGenerationWorker/stopGenerationWorker`, table `generation_jobs(id, status)`. 3 shots → completed; assets via /api/media carry 9:16 dims, 2 s, h264; 30 s shot cancelled once running and still cancelled 2 s later with no asset; row forced to running + worker restart → failed; other owner GET + cancel → 404.
- Gate `npx vitest run tests/gates/g2.test.ts` RED as required: suite fails at beforeAll (gen/worker.ts missing), 5/5 not run. tsc red until worker.ts exists. No new failure mode.
- Next: G2 implementation.

## 2026-11-26T19:04Z · tick 22 · G2
- Implemented generation_jobs table (db.ts), gen/worker.ts (sequential SQLite queue, claim queued→running, AbortController per job → execFile signal kills ffmpeg, ingest into media_assets via probeMedia + thumbnail + sha256, restart marks running → failed), routes/generation.ts (POST/GET/cancel, owner-scoped 404, shot validation, rate-limited), wired in app.ts + server.ts.
- Gate `npx vitest run tests/gates/g2.test.ts` GREEN 5/5 (4.6s); tsc 0; suite 13 files / 50 tests; gate-guard clean; roadmap-check 0. G2 closed.
- New failure mode: gate's second owner came from a cookieless /api/auth/me, which always falls back to the shared default user → "another owner" was the same owner. Setup fixed to POST /api/auth/switch; assertions unchanged (stronger, not looser).
- Next: G3 (test-first).

## 2026-11-26T19:08Z · tick 23 · G3
- Test-first: tests/gates/g3.test.ts pins `CameraPreset` + `ShotSpec {subject, wardrobe, action, camera, aspect, duration, seed}` (studio.ts), `CAMERA_PROMPTS` + `buildShotPrompt(spec, maxChars)` (gen/cameraPrompts.ts), `GenerationProvider.maxPromptChars`. 7 presets → non-empty fragment; prompt contains subject, wardrobe, fragment, "9:16"; 8 k-char subject → ≤ mock max and still keeps fragment + aspect.
- Gate `npx vitest run tests/gates/g3.test.ts` RED as required: 9/9 (cameraPrompts.ts missing). tsc red until types land. No new failure mode.
- Next: G3 implementation.

## 2026-11-26T19:12Z · tick 24 · G3
- Implemented `CameraPreset` + `ShotSpec` (studio.ts), gen/cameraPrompts.ts (7 fragments; `buildShotPrompt` trims subject/wardrobe/action, never the camera fragment or aspect), `maxPromptChars` on GenerationProvider (mock 2000, matches G2 route cap).
- Gate `npx vitest run tests/gates/g3.test.ts` GREEN 9/9; tsc 0; suite 14 files / 59 tests; gate-guard clean; roadmap-check 0. G3 closed.
- No new failure mode. Next: per scheduler.

## 2026-11-26T19:16Z · tick 25 · G4
- Test-first: tests/gates/g4.test.ts pins `createVeoProvider(client, {pollMs})` (gen/veo.ts, client injected) + `registerGenerationProvider` (worker.ts). Stub mirrors @google/genai 3.6.1: models.generateVideos → operations.getVideosOperation (done on 2nd poll) → files.download({downloadPath}). Asserts call order, model veo-*, aspectRatio 9:16, durationSeconds 6, prompt passed, file stored in outDir; one 429 → 2 generate calls; RAI-filtered op → job failed with reason in error (via API); fetch wrapper refuses + records any non-loopback URL → [].
- Gate `npx vitest run tests/gates/g4.test.ts` RED as required: 3/4 (veo.ts missing); zero-network check green by construction. No new failure mode.
- Next: G4 implementation (export withRetry from gemini.ts).

## 2026-11-26T19:20Z · tick 26 · G4
- Implemented gen/veo.ts `createVeoProvider(client)`: generateVideos (veo-3.0-generate-001 default, aspect, duration clamped 4–8 s, seed) → poll getVideosOperation → files.download into outDir; every call wrapped in now-exported gemini.ts `withRetry`; RAI-filtered → error names the reasons; 1:1 rejected. `registerGenerationProvider` seam in worker.ts. Veo is NOT registered by default — no paid path exists before G6 cap + H1.
- Gate `npx vitest run tests/gates/g4.test.ts` GREEN 4/4 (2.2s); tsc 0; suite 15 files / 63 tests; gate-guard clean; roadmap-check 0. G4 closed.
- Unverified: model id + 4–8 s range from SDK docs, not a live call (H1). No new failure mode. Next: per scheduler.

## 2026-11-26T19:24Z · tick 27 · G5
- Test-first: tests/gates/g5.test.ts pins `createComfyProvider({baseUrl, pollMs})` (gen/comfyui.ts), `GenSpec.refImage` (local path → POST /upload/image), template gen/workflows/wan22_i2v.json. Local node:http ComfyUI stub: exact call order upload → /prompt → /history ×2 → /view, mp4 bytes stored in outDir; walks template ∥ posted graph → exactly the 6 placeholders, none left, values = prompt, uploaded name, seed, w·16 == h·9, frames = 4n+1 (Wan length rule); /prompt 500 → >1 attempts and job failed (worker enqueue direct, refImage not API-exposed yet).
- Gate `npx vitest run tests/gates/g5.test.ts` RED as required: 3/3 (comfyui.ts + workflow missing). tsc red until refImage lands. No new failure mode.
- Next: G5 implementation.

## 2026-11-26T19:28Z · tick 28 · G5
- Implemented gen/comfyui.ts `createComfyProvider`: multipart /upload/image → template fill by tree walk (numbers stay numbers, unknown placeholder throws) → /prompt (node_errors surfaced) → poll /history/{id} → first .mp4 in outputs → /view → outDir; every HTTP step in withRetry (5xx retried). Workflow gen/workflows/wan22_i2v.json = Wan 2.2 A14B I2V two-stage (high/low noise KSamplerAdvanced, shift 8, 720×1280, 16 fps, length 4n+1, SaveVideo mp4). `GenSpec.refImage` added; not registered in worker by default.
- Gate `npx vitest run tests/gates/g5.test.ts` GREEN 3/3 (8.3s, retries real-delayed); tsc 0; suite 16 files / 66 tests; gate-guard clean; roadmap-check 0. G5 closed.
- Unverified vs a live ComfyUI: node class/model file names (H1). Security note: refImage is a raw local path — API never accepts it (parseShot drops it); C1 must resolve it from an owned asset id only.
- Next: per scheduler.

## 2026-11-26T19:32Z · tick 29 · G6
- Test-first: tests/gates/g6.test.ts pins `config.generationSpendCapUsd` (env GENERATION_SPEND_CAP_USD, default 0), `GenerationProvider.costPerSecondUsd`, usage event `generation_seconds` (amount = seconds, meta.provider). Counting fake `paid` provider (USD 0.5/s), cap USD 5: owner A 2×4 s → completed; +4 s → 402, no jobs, 0 provider calls; owner B (auth/switch) 4 s → completed; exactly 3 usage rows [owner, 4, 'paid'].
- Gate `npx vitest run tests/gates/g6.test.ts` RED as required 3/4: cap undefined; over-cap shot ran (202, 1 call); 0 usage rows. Per-owner check green by construction. tsc red until costPerSecondUsd lands. No new failure mode.
- Next: G6 implementation.

## 2026-11-26T19:37Z · tick 30 · G6
- Implemented spend cap: `config.generationSpendCapUsd` (GENERATION_SPEND_CAP_USD; unset/invalid → 0), `costPerSecondUsd` per provider (mock 0, veo 0.75, comfyui 0.1 — both estimates, unverified until H1), `generation_jobs.cost_usd` (+ guarded ALTER for DBs from G2), worker `spendCap()` sums every enqueued job's cost (any status — a failed paid call may still bill), route 402 before enqueue (sync check+insert → no race), 503 if provider unregistered; `generation_seconds` usage event per completed job (provider, jobId, costUsd).
- Gate `npx vitest run tests/gates/g6.test.ts` GREEN 4/4; tsc 0; suite 17 files / 70 tests; gate-guard clean; roadmap-check 0. G6 closed.
- Knock-on: G4 safety test posts a paid Veo shot via API → now 402 at $0 cap (cap working as intended). Its setup grants USD 100 and restores 0; assertion untouched.
- Next: per scheduler (C1).

## 2026-11-26T19:40Z · tick 31 · C1
- Test-first: tests/gates/c1.test.ts pins `POST /api/projects/:id/character-shots {character: {name?, description?, wardrobe, refImageAssetId}, shots: ShotSpec[]}` → 202 `{jobs}`; job.spec.prompt contains the character wardrobe (overrides a per-shot wardrobe) and job.spec.refImageAssetId === the uploaded PNG asset. Read "prompt contains refImageAssetId" as the submitted spec carrying it — an asset id inside model text is meaningless. Missing id / unknown id / another owner's image → 400 ×3.
- Gate `npx vitest run tests/gates/c1.test.ts` RED as required: 2/2 (route absent → 404). No new failure mode.
- Next: C1 implementation (resolve owned image asset → refImage path server-side; never accept raw paths).

## 2026-11-26T19:44Z · tick 32 · C1
- Implemented gen/character.ts (`resolveCharacterImage`: owner's `image` asset only → resolveSafeStoragePath; `buildCharacterShots`: description + character wardrobe into buildShotPrompt, refImage + refImageAssetId on every GenSpec) and `POST /api/projects/:id/character-shots` (ShotSpec validation, camera ∈ CAMERA_PROMPTS, rate-limited). Generation routes now share one provider/spend/enqueue path. Job JSON no longer exposes the server-side refImage path.
- Gate `npx vitest run tests/gates/c1.test.ts` GREEN 2/2; tsc 0; suite 18 files / 72 tests; gate-guard clean; roadmap-check 0. C1 closed.
- No new failure mode. Next: per scheduler (K2 council / C2).

## 2026-11-26T19:47Z · tick 33 · C2
- Test-first: tests/gates/c2.test.ts pins gen/continuity.ts `CONTINUITY_QUESTIONS` (≥ 3 yes/no questions), `DEFAULT_JUDGE_MODEL`, `checkContinuity(frames, judge{modelId, ask({question, frameA, frameB, trial})}, n = 5)` → per adjacent pair `{pair, verdict, yes[]}`; `VEO_DEFAULT_MODEL` from veo.ts. Asserts 4 frames → 3 pairs, exactly 5 distinct trials per question per pair; default judge ∉ {director GEMINI_MODELS.analysis, Veo default, mock} and each of those ids is rejected; scripted 3/5 → pass, 2/5 → fail, all-yes → pass.
- Gate `npx vitest run tests/gates/c2.test.ts` RED as required: 3/3 (continuity.ts missing). No new failure mode.
- Next: C2 implementation.

## 2026-11-26T19:52Z · tick 34 · C2
- Implemented gen/continuity.ts: 4 binary questions (identity, outfit, grade/light, artefacts); `checkContinuity` asks each n = 5 times per adjacent pair, question passes on strict majority, pair passes only if every question does; judge rejected if its id is the director (GEMINI_MODELS.analysis), Veo default, or a provider id. `VEO_DEFAULT_MODEL` exported. Default judge `gemini-2.5-pro` — unverified id until H1; no live judge adapter yet (YAGNI until H1).
- Gate `npx vitest run tests/gates/c2.test.ts` GREEN 3/3; tsc 0; suite 19 files / 75 tests; gate-guard clean; roadmap-check 0. C2 closed.
- No new failure mode. Next: per scheduler.

## 2026-11-26T20:14Z · tick 35 · K2
- Convening 1 (base 80b16e5, last pre-gateway commit — K1 head does not exist yet; head c572305). Seats A/B fresh Opus 5.5 high, chair Opus 5.5 xhigh; seats share the maker's model (reduced independence).
- Raised 14 · CONFIRMED 13 · REJECTED 1 (R1-7, network trap not vacuous). Groups: blocker 2 (D1 project delete resets cap; D2 Veo bills ≥ 4 s but cap charges requested), major 2 (D3 unlimited identities via /auth/switch — pre-existing; D4 unbounded polls + one owner holds the serial worker), minor 4 (D5 G2 cancel gate blind; D6 orphans on delete/cancel-during-ingest; D7 off-grid durations; D8 Veo drops refImage). CHAIR: fail · RECONVENE.
- tests/gates/k2_1.test.ts: 8/9 red as required; D5 proven by mutation. docs/councils/K2.md written.
- D3 needs a design/product decision (global cap vs auth-switch model) → will escalate after the code fixes land; convening 2 after that ruling.
- Next: fix D1, D2, D4, D6, D7, D8 until k2_1 is green.

## 2026-11-26T20:21Z · tick 36 · K2
- Fixed D1 (append-only generation_spend ledger), D2 (billedSeconds: Veo 4–8 s, Wan frames/16), D4 (poll deadlines; fair owner order via started_at; ≤ 40 active jobs/owner → 429), D6 (delete aborts project jobs; completion + asset row in one transaction while running, else files removed), D7 (30 fps snap; mock renders by frame count), D8 (Veo sends refImage bytes).
- Gate `npx vitest run tests/gates/k2_1.test.ts` GREEN 9/9; tsc 0; suite 20 files / 84 tests (50 s); gate-guard clean; roadmap-check 0. Test-only edit: `shot()` helper aspect typed `as const` (tsc), no assertion touched.
- ESCALATE K2: finding D3 — bound total spend across identities (global cap and/or gate /auth/switch); design decision, not the loop's. Convening 2 after the ruling.
- No new failure mode. Next: scheduler.

## 2026-11-26T20:21Z · stop
- blocked on human: R1 (fonts + Arabic golden), R11 (face clip + mediapipe), L1 (per-component adoption), K2 (D3: total-spend bound across identities). Every other open task depends on one of these. Loop stopped; 36 ticks used of 80.

## 2026-11-27T20:47Z · tick 37 · R1
- Human approved: user downloaded-by-Claude Cinzel + Noto Naskh Arabic (OFL-1.1, github.com/google/fonts) → server/assets/fonts + fonts.conf; "complete everything" → golden approved. Gate grown: bundled fonts render ≠ sans fallback (red before wiring, green after).
- New failure mode: on Windows sharp's fontconfig only sees FONTCONFIG_FILE present at process start (in-process set ignored) → server/fonts.ts sets it; vite.config imports it (vitest forks inherit); npm dev/start go through scripts/with-fonts.mjs.
- `npx vitest run tests/gates/r1.test.ts` 6/6 · tsc 0 · suite 20 files / 85 tests · gate-guard clean · roadmap-check 0. Flake seen once: r4 5 s timeout + EPERM temp rm under load (pre-existing, green on rerun).
- Next: R8.

## 2026-11-27T20:48Z · tick 38 · L1 R11 K2
- User "complete everything" → approvals recorded (conservative defaults, revisitable): L1 adopt ComfyUI-as-service / Wan 2.2 / MediaPipe, defer LTX / Hunyuan / Real-ESRGAN weights; R11 public-domain face clip + project .venv mediapipe + face_landmarker.task; K2 D3 → global all-owner spend cap, /auth/switch unchanged.
- L1 closed ([x]; l1 gate green in suite). Still human-only: R10 (own clips), H1 (paid, needs keys + cap), S1/S2 (push/PR).
- Next: R8, R11, K2 runnable.

## 2026-11-27T20:50Z · tick 39 · R8
- Test-first: wrote tests/gates/r8.test.ts from 6 asserts (mock client injected, fetch trapped). `npx vitest run tests/gates/r8.test.ts` → RED as required (planAthleteEdit is not a function).
- Committed `cinema(R8): gate`. No new failure mode.
- Next: R8 implementation (FIGHT_EDIT_TEMPLATE + planAthleteEdit).

## 2026-11-27T20:55Z · tick 40 · R8
- FIGHT_EDIT_TEMPLATE (templates.ts) + planAthleteEdit (gemini.ts, label athlete_edit, injectable client; shots capped 10, <8 throws, captions cut to 7 words, blank hook → fighter name, enums coerced, durations weighted to fill 34s after 3s hook). `npx vitest run tests/gates/r8.test.ts` GREEN 6/6 · tsc 0 · suite 21 files / 91 tests · gate-guard clean · roadmap-check 0.
- New failure mode: PS 5.1 `Set-Content -Encoding utf8` writes a BOM → roadmap-check parsed 0 tasks, said "ledger closed", and --write-graph deleted 181 ledger lines. Restored from HEAD; ledger edits via sed/Edit only. Checker should reject 0 tasks / strip BOM (drift candidate).
- Next: R9.

## 2026-11-27T21:02Z · tick 41 · R9
- Test-first: wrote tests/gates/r9.test.ts (10 hue-rotated testsrc2 clips cut on detected beats of a synthetic 120 BPM click+bed track, 8 cinematic_caption graphics, mma_cinematic, vertical_social). `npx vitest run tests/gates/r9.test.ts` → RED 1/5: LUFS off by 3.6 LU (single-pass loudnorm on peaky music). Format, cuts-on-beat (frame-diff vs detectBeats(out)), ≥8 caption overlays (spawn argv), wall time (~70 s) already green.
- Committed `cinema(R9): gate`. New failure mode: loudnorm single pass misses −14 on high-crest-factor music.
- Next: R9 implementation (loudness).

## 2026-11-27T21:12Z · tick 42 · R9
- Fix: renderWorker loudnessChain — audio-only measure passes (≤4, via execFile) through the final chain; while loudnorm output < −14.5, raise a pre-gain into an alimiter at −2 dBFS (gain += 2·deficit). Fixture: src −21.3 LUFS / PLR ≈ 20 dB → single pass −17.6, now within ±1.
- `npx vitest run tests/gates/r9.test.ts` GREEN 5/5 (render ~110 s, was ~70 s: measure passes demux all inputs) · tsc 0 · suite 22 files / 96 tests · gate-guard clean · roadmap-check 0.
- Next: R11 / D1 / K1 / K2 runnable.

## 2026-11-27T21:18Z · tick 43 · R11
- Prep (approved esc acts): .venv (py 3.12) + `pip install mediapipe` running in background; .venv/ gitignored. face_landmarker.task (float16, Apache-2.0, sha256 64184e22…) → server/assets/models with provenance README.
- Fixture: public-domain NASA ISS downlinks on Commons (1080p). New failure mode: Wikimedia 429 after ffmpeg HTTP-seek burst (UA flag misplaced) → back off, retry next tick with UA before -i.
- Next: R11 fixture clip, then gate.

## 2026-11-27T21:25Z · tick 44 · R11
- Fixture: Commons still 429 (retry-after 600) → NASA images library instead: jsc2021m000284 (public domain) 45–49 s, 1080p, video-only, 300 KB → tests/fixtures/face_clip.mp4 + LICENSE note. .venv mediapipe 1.2.3 installed.
- Test-first: tests/gates/r11.test.ts from 8 asserts (3 API renders: track_face, punch_in_face, no-face testsrc2; mediapipe-missing via throwaway --without-pip venv). RED: faceTrack.ts missing.
- Committed `cinema(R11): gate`. Next: face_track.py + faceTrack.ts + renderWorker moves.

## 2026-11-27T21:37Z · tick 45 · R11
- scripts/face_track.py (python -I, FaceLandmarker VIDEO mode, exit 3 names mediapipe) + server/services/faceTrack.ts (trackFaces w/ .faces.json cache, smoothFacePath ±7 avg + 0.015/frame rate limit, faceCropWindows ≥360 px, faceMoveFilters keyframed crop + zoompan) + renderWorker framing override; CameraMove += track_face, punch_in_face. Fixture: 120/120 frames detected.
- `npx vitest run tests/gates/r11.test.ts` GREEN 8/8 · tsc 0 · suite 23 files / 104 tests · gate-guard clean (r11 setup rewritten at equal strength: upload dedupe 200→reuse asset; output re-detection moved into beforeAll after 5 s test timeouts under load) · roadmap-check 0.
- Next: R12 / R13 / D1 / K1 / K2 runnable.

## 2026-11-27T21:41Z · tick 46 · R12
- Test-first: tests/gates/r12.test.ts from 4 asserts (stub CLI via process.execPath, child_process recorder for job order, fetch trap). RED 3/4 (upscale.ts missing, config.upscaleProvider undefined).
- ESCALATE R12: downloading the Real-ESRGAN binary + weights and any GPU run (L1 defers the weights). state: escalated. Building the stub-gated adapter as $0 prep so the gate is green when a human approves.
- Next: R12 adapter (same tick), then R13.

## 2026-11-27T21:44Z · tick 46b · R12
- server/services/upscale.ts: UpscaleProvider, createRealEsrganNcnn (args -i -o -s -n -t -f png), activeUpscaler (config.upscaleProvider default none), needsUpscale (>2x), prepareDeepZoomClip (crop→frames → upscaler → scale; failed+reason). Gate setup fix: recorder kept execFile's promisify.custom.
- `npx vitest run tests/gates/r12.test.ts` GREEN 4/4 · tsc 0 · suite 24 files / 108 tests · gate-guard clean · roadmap-check 0. Stays open: escalated (binary + weights + GPU). Gap noted: renderWorker not yet routing static deep crops through prepareDeepZoomClip (no installable upscaler until approval).
- Next: R13.

## 2026-11-27T21:48Z · tick 47 · R13
- Test-first: tests/gates/r13.test.ts from 5 asserts (synthetic blur/sharp testsrc2 videos + synthetic tracks for frame choice; main clip split around a 2 s mock insert; spy judge; fetch trap). RED: insert.ts missing.
- Committed `cinema(R13): gate`. No new failure mode.
- Next: R13 implementation (insert.ts, eye_macro/face_macro presets).

## 2026-11-27T21:54Z · tick 48 · R13
- server/services/gen/insert.ts: pickInsertSourceFrame (face area × Laplacian variance on 480-wide gray decode), buildEyeInsert (select-frame PNG → eye_macro/face_macro ShotSpec 2 s 9:16 refImage → provider → ingest → mid-frame → checkContinuity → split target clip, insert with flash_black, length kept). CameraPreset += eye_macro, face_macro (+ CAMERA_PROMPTS).
- `npx vitest run tests/gates/r13.test.ts` GREEN 5/5 · tsc 0 · suite 25 files / 113 tests · gate-guard clean · roadmap-check 0.
- Next: D1.

## 2026-11-27T21:58Z · tick 49 · D1
- Test-first: tests/gates/d1.test.ts from 3 asserts (mocked planAthleteEdit → 9 shots → mock provider via POST /generations + worker → buildFightEditTimeline with detected beats → vertical_social render; R9 checks: format/duration/LUFS/≥8 caption overlays/wall time; hook at 0; captions on beat-snapped shot starts). RED: buildFightEditTimeline is not a function (director + generation path already ran).
- Committed `cinema(D1): gate`. No new failure mode.
- Next: D1 implementation.

## 2026-11-27T22:10Z · tick 50 · D1
- buildFightEditTimeline (timelineHelpers): hook at 0 → shot starts snapped to nearest detected beat (≥1 s apart) → shots with 0.25 s handles, plan transition/cameraMove, mma_cinematic + grain → cinematic caption per shot on its cut, hook text over hook → music 0–37.
- New failure mode (latent since R1/R9): cinematic_caption + watermark were never in MOTION_TEMPLATES → getMotionTemplate fell back to opening_title, so renders drew title cards; R9's overlay count could not see it. Registered both; D1 gate grown with a template-identity check (red before fix). tests/unit/studio.test.ts count 10 → 12 (equal strength, now rasterizes 2 more).
- `npx vitest run tests/gates/d1.test.ts` GREEN 4/4 (render ~87 s) · tsc 0 · suite 26 files / 117 tests · gate-guard clean · roadmap-check 0. Next: D2 / K1 / K2.

## 2026-11-27T22:14Z · tick 51 · D2
- Test-first: tests/gates/d2.test.ts from 2 asserts (API golden path with @google/genai SDK mocked: upload photo/hook/music → POST fight-edit/plan → character-shots (mock) → fight-edit/assemble → render → download 200; journal must name an existing D2 browser screenshot). RED 2/2 (plan route 404, no screenshot).
- Browser plan: no Playwright in repo; drive installed Edge over CDP (DOM.setFileInputFiles for uploads, Page.captureScreenshot) — real browser, no new dependency.
- Committed `cinema(D2): gate`. Next: routes + fightShotSpecs + FightEditWizard.tsx, then the browser run.

## 2026-11-27T22:23Z · tick 52 · D2
- Built: routes fight-edit/plan + fight-edit/assemble (plan re-clamped server-side; assets must be the caller's in-project video/audio), src/utils/fightEdit.ts fightShotSpecs, FightEditWizard.tsx (3 steps) + "Fight Edit" nav page; AthleteEditPlan/Shot types moved to src/types/studio.ts.
- Real browser: `node scripts/browser-golden.mjs` → headless Edge over CDP typed name/brief, attached photo/hook/music via DOM.setFileInputFiles, clicked plan → generate (mock) → render; download 200. SDK stubbed via node --import resolve hook (scripts/golden/), no Gemini call. browser screenshot: docs/evidence/d2-golden.png
- Next: D2 gate + verify chain.

## 2026-11-27T22:48Z · tick 52b · D2
- `npx vitest run tests/gates/d2.test.ts` GREEN 2/2 · tsc 0 · gate-guard clean. Not closed: full suite red under load.
- New failure mode: 4 full-length E2E renders (R9, D1, D2, R11) + mock generation in parallel saturate 8 cores → unrelated timeouts (R9 cut check 5 s, K2 D7 60 s, R11 no-face render fails in-suite but 8/8 alone). R9 measurements moved into beforeAll (equal strength); vitest maxWorkers 4 added (suite 426 s, still 1 red: R11 no-face).
- Next: capture the R11 in-suite render error, fix root cause, then close D2.

## 2026-11-27T22:57Z · tick 55 · D2
- `npx vitest run` (maxWorkers 4): 117/119, R11 no-face GREEN this run; red = K2 D7 (`Test timed out in 60000ms`) + e2ePipeline (`expected 'verifying' to be 'completed'`). Red set shifts run to run → CPU oversubscription, not code.
- Fix: vite.config.ts `test.maxWorkers` 4 → 2 (no assertion/timeout touched). Full suite re-running.
- Next: suite green → gate-guard → roadmap-check → close D2.

## 2026-11-27T23:04Z · tick 56 · D2
- `npx vitest run` (maxWorkers 2): GREEN 119/119, 27/27 files, 401 s (vs 382 s at 4 workers) · tsc 0 · gate-guard clean · roadmap-check 0.
- D2 closed → 24/32. Failure mode resolved: in-suite load timeouts were CPU oversubscription.
- Next: K1 council.

## 2026-11-27T23:44Z · tick 57 · K1
- Convening 1 on d53dd86..0ea2626: raised 23 (Report 1: 14, Report 2: 9) · CHAIR: 23 CONFIRMED / 0 REJECTED → 13 groups: 1 blocker (G7 unhandled async rejection kills server), 6 major, 6 minor · CHAIR: fail · RECONVENE (G2, G8). Seats share the maker's model (reduced independence).
- Finding tests `npx vitest run tests/gates/k1_1.test.ts tests/gates/k1_2.test.ts tests/holdout/k1_beats.holdout.test.ts`: RED 15/17 + holdout 2/2; G10 ×2 green on correct code, bite proven by mutation. tsc 0.
- New failure mode: upload dedups identical content (returns 200 + existing asset) — fixtures in one test need distinct bytes.
- Next: fix G7 → G1 → G4 → G5 → G6 → G9 → G11 → G12 → G3; then escalate G2/G8/G13 (design).

## 2026-11-28T01:47Z · tick 58 · K1
- Fixes G7 G1 G4 G5 G6 G9 G11 G12 G3: `npx vitest run tests/gates/k1_1.test.ts tests/gates/k1_2.test.ts tests/holdout/k1_beats.holdout.test.ts` GREEN 17/17 + 2/2 · R7 gate + holdout green · full suite 30 files / 138 tests 412 s · tsc 0 · gate-guard clean.
- New failure mode: gen/worker temp rmSync EPERM in `finally` (Windows handle after aborted child) → unhandled rejection fails the run with every test green; now best-effort + retries. Also: scripted edits must handle CRLF sources.
- ESCALATE K1: G2 (shot count/length spec contradiction + caption count), G8 (wire watermark/ramp/face moves/inserts into fight edit), G13 (continuity-fail policy). Convening 2 after rulings.
- Next: K2 convening 2 (D3 approved).

## 2026-11-28T02:02Z · tick 59 · K2
- D3 finding test `npx vitest run tests/gates/k2_2.test.ts` red at 4d703ec (`202,1,1` vs `402,0,0`) → commit 3136876; fix 6c1e61e: spendCap also bounds all-owner total (`GENERATION_TOTAL_SPEND_CAP_USD`, unset → per-owner cap); $0 requests always allowed; G6 setup raises total cap so its per-owner assert still binds (setup only, no expect touched). Full suite 31 files / 139 tests 431 s · tsc 0 · gate-guard clean.
- New failure mode: a total cap below committed spend 402'd free `mock` jobs (k2_1 D4–D7 red) → requestUsd ≤ 0 short-circuits.
- Convening 2 on base 80b16e5 .. head 6c1e61e: raised 10 → 7 CONFIRMED / 3 REJECTED → groups A, B major; C, D minor. `CHAIR: fail` (no RECONVENE; 2nd of 2). Seats share the maker's model (reduced independence).
- Finding tests `npx vitest run tests/gates/k2_3.test.ts` (0034a8e): A, C red; B ×2, D ×2 gate-growth, bite proven by 5 mutations. C fixed (ComfyUI `stopPrompt`: queue delete + targeted interrupt). Full suite 32 files / 145 tests, only k2_3 A red · tsc 0 · gate-guard clean.
- ESCALATE K2: group A — paid submits retried on 5xx but charged once; rule (a) charge every attempt, (b) amend G5 to 429-only retry, or (c) re-send only on proof of non-acceptance. D3 `approved:` moved to `note:` (verbatim) so K2 waits on the new ruling.
- Blocked on human: R10, R12, H1, K1, K2, S1, S2 (K3 behind R12). No `next:` → loop stops.
