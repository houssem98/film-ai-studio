# CINEMA ROADMAP — ledger + loop graph

The ledger **is** the graph. `CINEMA_LOOP.md` reads it every tick; `node scripts/roadmap-check.mjs`
validates it (ids, deps, cycles, closed-task file/symbol refs, approvals), regenerates the mermaid
block, and prints the next task. Exit non-zero = drift = fix before any other work.

Task line format (parsed — keep exact):
`- [ ] ID · title · deps: A1, B2 | — · gate: \`command\` | \`human\``
Sub-lines: `files:` (path or path#symbol, verified once closed) · `assert:` (pre-registered, verbatim
into the gate test) · `esc:` (act the loop never performs) · `state: escalated` (loop wrote it) ·
`approved:` (human wrote it). Ledger order = priority.

## North star

FrameForge produces an MMA "cinematic athlete edit" matching the reference
(`~/Downloads/WhatsApp Video 2026-11-10 at 22.11.52.mp4`): brief + fighter ref photo + hook clip +
music → verified 1080×1920 30fps ~37s MP4. Hero shots come from swappable generation providers
(`mock` → Veo → ComfyUI/Wan 2.2). Milestone 1 (R*) ships the edit with shots made by hand elsewhere.

## Ref format spec (pre-registered targets)

- 1080×1920, 30fps, 37s ±0.5, h264+aac, −14 LUFS ±1 (existing `loudnorm`)
- Hook 0–3s: real clip + native-language hook text (Arabic RTL must render shaped)
- 8–10 hero shots, 2–4s each; cuts snap to music beats ±1 frame
- 8 caption lines ≈ 1 per 3.5s: serif small-caps, white, no box, soft shadow, centre-y ∈ [0.62H, 0.74H], 0.3s fade
- Transitions: zoom-blur, black flash, whip, hard cut. Camera: crash zoom, impact shake, punch-in on beat, speed ramp on strikes
- Grade: crushed blacks, teal shadows, warm skin, film grain. Small watermark
- MMA shot list: hand-wrap macro → hooded walkout → feet on canvas low-angle → sweat stare-down → slow-mo glove through light → black flash → corner/crowd → belt raise

## Decisions vs roadmap.md

- **Keep:** ComfyUI as a separate HTTP service behind our API (GPL-3.0, never linked or bundled); Wan 2.2 as first open model; provider gateway; character references; AI director; exit-code QC.
- **Reject:** monorepo rewrite (apps/services/packages) — no user value, breaks the working e2e; Temporal — SQLite queue in `renderWorker.ts` is enough single-node; MinIO — local storage until multi-node; Remotion — license terms + SVG→PNG+FFmpeg already works; copying OpenMontage (AGPL) / AI Video Production Editor (GPL) code — ideas only.
- **Unverified:** repo names, licenses, model sizes in roadmap.md came from a chat. L1 verifies before any adoption.
- **Hardware:** local GPU is MX110 2 GB → no local Wan/LTX/Hunyuan. Real generation = rented GPU or cloud API = spend = human gate. Everything else is built and gated offline against `mock`.
- **Env facts:** `bun` absent (use `npm install --no-package-lock`, keep `bun.lock`); ffmpeg 8.1.2 local; ffmpeg `drawtext` segfaults here (no fontconfig) → text stays on the SVG→PNG path.

## Graph

<!-- graph:begin -->
```mermaid
flowchart TD
  subgraph T["Bootstrap"]
    T00["T00 · Install deps, baseline green"]:::done
    T01["T01 · Ledger, graph checker, loop spec"]:::done
  end
  subgraph R["Render engine — offline, $0, ships milestone 1"]
    R1["R1 · Cinematic caption template + Arabic RTL ⚑"]:::done
    R2["R2 · Clip-to-clip xfade transitions"]:::done
    R3["R3 · Camera-move presets"]:::done
    R4["R4 · Speed ramp"]:::done
    R5["R5 · mma_cinematic grade + film grain"]:::done
    R6["R6 · Watermark template"]:::done
    R7["R7 · Beat detection"]:::done
    R8["R8 · Fight Edit template + director mode (mocked Gemini)"]:::done
    R9["R9 · E2E fight-edit render from fixtures"]:::done
    R10["R10 · Human ref-parity review ⚑"]:::todo
    R11["R11 · Face tracking + face camera moves (MediaPipe sidecar) ⚑"]:::done
    R12["R12 · Upscale stage for deep zooms (Real-ESRGAN) ⚑"]:::human
    R13["R13 · Generated eye/face macro inserts"]:::done
  end
  subgraph G["Generation gateway — mock-first, $0"]
    L1["L1 · License + repo verification ⚑"]:::done
    G1["G1 · Provider interface + mock provider"]:::done
    G2["G2 · generation_jobs queue + API"]:::done
    G3["G3 · ShotSpec + camera prompt library"]:::done
    G4["G4 · Veo adapter (contract)"]:::done
    G5["G5 · ComfyUI adapter + Wan 2.2 I2V workflow contract"]:::done
    G6["G6 · Spend cap"]:::done
    H1["H1 · Real-provider smoke (Gemini director, 1 Veo shot, 1 Wan shot) ⚑"]:::todo
  end
  subgraph C["Consistency + director"]
    C1["C1 · Character profile injected into every ShotSpec"]:::done
    C2["C2 · Continuity QC (judged)"]:::done
    D1["D1 · Brief → shot list → timeline auto-assembly"]:::done
    D2["D2 · Fight Edit wizard UI"]:::done
  end
  subgraph K["Councils — independent review before every human gate (protocol: docs/CINEMA_COUNCIL.md)"]
    K1["K1 · Council: render engine before ref-parity review ⚑"]:::human
    K2["K2 · Council: generation gateway before real spend ⚑"]:::human
    K3["K3 · Council: full product before ship"]:::todo
  end
  subgraph S["Ship"]
    S1["S1 · Push + PR: render engine (milestone 1) ⚑"]:::todo
    S2["S2 · Push + PR: generation + director ⚑"]:::todo
  end
  T00 --> R1
  T00 --> R2
  T00 --> R3
  T00 --> R4
  T00 --> R5
  T00 --> R6
  T00 --> R7
  R1 --> R8
  R5 --> R8
  R6 --> R8
  R2 --> R9
  R3 --> R9
  R4 --> R9
  R7 --> R9
  R8 --> R9
  K1 --> R10
  R3 --> R11
  R11 --> R12
  G2 --> R12
  R11 --> R13
  G2 --> R13
  G3 --> R13
  C2 --> R13
  T00 --> G1
  G1 --> G2
  G1 --> G3
  G2 --> G4
  G3 --> G4
  G2 --> G5
  G3 --> G5
  G2 --> G6
  L1 --> H1
  K2 --> H1
  R8 --> H1
  G3 --> C1
  C1 --> C2
  G2 --> C2
  R9 --> D1
  C1 --> D1
  G2 --> D1
  D1 --> D2
  R9 --> K1
  G4 --> K2
  G5 --> K2
  G6 --> K2
  D2 --> K3
  C2 --> K3
  R12 --> K3
  R13 --> K3
  R10 --> S1
  H1 --> S2
  K3 --> S2
  classDef done fill:#166534,color:#fff
  classDef next fill:#1d4ed8,color:#fff
  classDef human fill:#b45309,color:#fff
  classDef todo fill:#374151,color:#e5e7eb
```
<!-- graph:end -->

## T · Bootstrap

- [x] T00 · Install deps, baseline green · deps: — · gate: `npx tsc --noEmit && npx vitest run`
  - files: node_modules/.bin/vitest, server/db.ts#export function closeDb, server/services/renderWorker.ts#export function stopRenderWorker
  - assert: tsc exit 0; existing tests/integration/e2ePipeline.test.ts green. Red at baseline → journal each failure, minimal fix, no unrelated refactor
- [x] T01 · Ledger, graph checker, loop spec · deps: — · gate: `node scripts/roadmap-check.mjs --self-check`
  - files: scripts/roadmap-check.mjs#export function next, docs/CINEMA_ROADMAP.md, CINEMA_LOOP.md, docs/CINEMA_JOURNAL.md

## R · Render engine — offline, $0, ships milestone 1

- [x] R1 · Cinematic caption template + Arabic RTL · deps: T00 · gate: `npx vitest run tests/gates/r1.test.ts`
  - files: server/services/motionGraphics.ts#cinematic_caption, src/types/studio.ts#cinematic_caption, tests/gates/r1.test.ts, server/fonts.ts#FONTCONFIG_FILE, server/assets/fonts/fonts.conf
  - assert: SVG contains no `<rect`; first font-family is a serif; PNG at 1080×1920 has alpha bbox centre-y ∈ [0.62H, 0.74H]; Arabic title → SVG has `direction="rtl"`; title `<script>` renders escaped; (grown) Cinzel and Noto Naskh Arabic each render differently from the sans-serif fallback
  - esc: add OFL serif + Arabic .ttf under server/assets/fonts (files entering repo) and approve the Arabic shaping golden PNG by eye
  - state: escalated
  - approved: 2026-11-27 user — "download it by yourself" (Cinzel + Noto Naskh Arabic, OFL-1.1, from github.com/google/fonts) then "complete everything"; golden en/ar previews checked by eye (Naskh joined, RTL, lower third)
- [x] R2 · Clip-to-clip xfade transitions · deps: T00 · gate: `npx vitest run tests/gates/r2.test.ts`
  - files: server/services/renderWorker.ts#xfade, src/types/studio.ts#zoom_blur, tests/gates/r2.test.ts
  - assert: TransitionType gains zoom_blur, flash_black, whip; 3-clip timeline renders with duration == computeTimelineDuration ±1 frame; frame at each transition midpoint has PSNR < 30 dB against both neighbouring clips' frames; e2ePipeline still green
- [x] R3 · Camera-move presets · deps: T00 · gate: `npx vitest run tests/gates/r3.test.ts`
  - files: server/services/renderWorker.ts#cameraMove, src/types/studio.ts#cameraMove, tests/gates/r3.test.ts
  - assert: presets push_in, pull_out, crash_zoom, shake, whip_pan, dutch, punch_in; each renders 2s testsrc2 at 270×480 → exit 0, exact resolution, 60 frames; mean SSIM vs the `none` render < 0.97 for every preset; `none` vs source SSIM > 0.99
- [x] R4 · Speed ramp · deps: T00 · gate: `npx vitest run tests/gates/r4.test.ts`
  - files: server/services/renderWorker.ts#speedRamp, src/types/studio.ts#speedRamp, tests/gates/r4.test.ts
  - assert: pure segment builder: dur 4s, speed 1.0, ramp at 1.5s to 0.4 → source ranges [in, in+1.5] and [in+1.5, in+2.5] exactly; render duration == clip duration ±1 frame; audio and video stream durations within 50 ms
- [x] R5 · mma_cinematic grade + film grain · deps: T00 · gate: `npx vitest run tests/gates/r5.test.ts`
  - files: src/constants/templates.ts#mma_cinematic, server/services/renderWorker.ts#noise=, tests/gates/r5.test.ts
  - assert: static mid-gray input, grain on → consecutive-frame PSNR < 45 dB; grain off → consecutive frames identical; mma_cinematic YAVG < natural YAVG on the same input
- [x] R6 · Watermark template · deps: T00 · gate: `npx vitest run tests/gates/r6.test.ts`
  - files: server/services/motionGraphics.ts#watermark, tests/gates/r6.test.ts
  - assert: PNG alpha bbox area < 2% of frame; bbox inside safe margins; text escaped
- [x] R7 · Beat detection · deps: T00 · gate: `npx vitest run tests/gates/r7.test.ts tests/holdout/r7.holdout.test.ts`
  - files: server/services/beats.ts#detectBeats, tests/gates/r7.test.ts, tests/holdout/r7.holdout.test.ts
  - assert: improvement set — ffmpeg click track 120 BPM 20s → ≥95% true beats matched ±30 ms, ≤5% extra detections; holdout — 97 and 143 BPM with pink-noise bed at −20 dB, same thresholds; holdout file written before beats.ts exists, never edited after
- [x] R8 · Fight Edit template + director mode (mocked Gemini) · deps: R1, R5, R6 · gate: `npx vitest run tests/gates/r8.test.ts`
  - files: src/constants/templates.ts#fight_edit, server/services/gemini.ts#athlete_edit, tests/gates/r8.test.ts
  - assert: mocked Gemini JSON → 8–10 shots; every captionLine ≤ 7 words; hookText non-empty; out-of-enum cameraMove/transition coerced to defaults; total 37s ±0.5; no network call made
- [x] R9 · E2E fight-edit render from fixtures · deps: R2, R3, R4, R7, R8 · gate: `npx vitest run tests/gates/r9.test.ts`
  - files: tests/gates/r9.test.ts
  - assert: 10 testsrc2 clips + synthetic 120 BPM music + 8 captions → 1080×1920, 30fps, 37s ±0.1, h264+aac; −14 ±1 LUFS; every cut within 1 frame of a detected beat; ≥ 8 caption overlays; render wall time < 8 min (else shrink fixture — never raise timeout)
- [ ] R10 · Human ref-parity review · deps: K1 · gate: `human`
  - esc: human renders an MMA edit from own clips (made in Higgsfield/Kling) and compares to the reference; verdict in journal
- [x] R11 · Face tracking + face camera moves (MediaPipe sidecar) · deps: R3 · gate: `npx vitest run tests/gates/r11.test.ts`
  - files: scripts/face_track.py, server/services/faceTrack.ts#trackFaces, server/services/renderWorker.ts#track_face, src/types/studio.ts#punch_in_face, tests/fixtures/face_clip.mp4, tests/gates/r11.test.ts
  - assert: on tests/fixtures/face_clip.mp4 face detected on ≥ 90% of frames; smoothed path frame-to-frame jump < 2% of frame width; `track_face` render → face re-detected on output has centre within 10% of frame centre on ≥ 90% of frames; `punch_in_face` → face bbox ≥ 35% of output width at peak; source crop width never < 360 px (≤ 3x, no mush); clip with no face → falls back to centre push, exit 0; python or mediapipe missing → error names the missing piece; helper runs as `python -I`
  - esc: human supplies tests/fixtures/face_clip.mp4 (own gym footage, file entering repo) and approves `pip install mediapipe` + the face_landmarker.task model download
  - state: escalated
  - approved: 2026-11-27 user "complete everything" → face_clip.mp4 may be a public-domain / CC0 clip (Wikimedia Commons, license recorded next to the file) in place of own gym footage; mediapipe installed into a project-local gitignored .venv (not global); face_landmarker.task from storage.googleapis.com/mediapipe-models (Apache-2.0)
- [ ] R12 · Upscale stage for deep zooms (Real-ESRGAN) · deps: R11, G2 · gate: `npx vitest run tests/gates/r12.test.ts`
  - files: server/services/upscale.ts#UpscaleProvider, tests/gates/r12.test.ts
  - assert: provider default `none` (offline, asserted); zoom factor > 2 with upscale on → crop routed through the upscaler before final scale (filtergraph / job order asserted); adapter contract against a stub (realesrgan-ncnn-vulkan CLI or ComfyUI node): args, tiling flag, output stored, stub failure → `failed` with reason; zero real GPU or network calls
  - esc: downloading the Real-ESRGAN binary + weights (license via L1) and any GPU run
  - state: escalated
- [x] R13 · Generated eye/face macro inserts · deps: R11, G2, G3, C2 · gate: `npx vitest run tests/gates/r13.test.ts`
  - files: server/services/gen/insert.ts#buildEyeInsert, server/services/gen/cameraPrompts.ts#eye_macro, tests/gates/r13.test.ts
  - assert: source frame = the tracked frame with largest face bbox × highest Laplacian variance; ShotSpec uses that frame as refImage, preset eye_macro or face_macro, 2s, 9:16; mock provider → insert placed at the chosen timeline point with a transition; continuity check called with (source frame, insert); no network calls

## G · Generation gateway — mock-first, $0

- [x] L1 · License + repo verification · deps: — · gate: `npx vitest run tests/gates/l1.test.ts`
  - files: docs/LICENSES.md, tests/gates/l1.test.ts
  - assert: docs/LICENSES.md has one row each for ComfyUI, Wan 2.2, LTX weights, HunyuanVideo, OpenMontage, IV Studio, MediaPipe + face_landmarker model, Real-ESRGAN code + weights; every row has an https source fetched this tick, a license id, and commercial ∈ {yes, no, review}
  - esc: adoption decisions per component (legal)
  - state: escalated
  - approved: 2026-11-27 user "complete everything" → conservative default, revisit any time: adopt ComfyUI (separate HTTP service only, never linked), Wan 2.2, MediaPipe + face_landmarker; NOT adopted pending legal review: LTX weights, HunyuanVideo, Real-ESRGAN weights; OpenMontage ideas only, IV Studio reference only
- [x] G1 · Provider interface + mock provider · deps: T00 · gate: `npx vitest run tests/gates/g1.test.ts`
  - files: server/services/gen/provider.ts#GenerationProvider, server/services/gen/mock.ts, tests/gates/g1.test.ts
  - assert: mock.submit(spec) → mp4 at spec aspect + duration (ffprobe exact); same spec + seed → same sha256; config default provider === 'mock'
- [x] G2 · generation_jobs queue + API · deps: G1 · gate: `npx vitest run tests/gates/g2.test.ts`
  - files: server/db.ts#generation_jobs, server/services/gen/worker.ts, server/routes/generation.ts, tests/gates/g2.test.ts
  - assert: POST 3 shots → all `completed`; outputs ingested as media_assets with ffprobe metadata; cancel mid-job → `cancelled`; restart recovery → interrupted jobs `failed`; another owner's job id → 404
- [x] G3 · ShotSpec + camera prompt library · deps: G1 · gate: `npx vitest run tests/gates/g3.test.ts`
  - files: src/types/studio.ts#ShotSpec, server/services/gen/cameraPrompts.ts, tests/gates/g3.test.ts
  - assert: every preset (crash_zoom, dolly_in, orbit, fpv, bullet_time, low_angle_push, handheld) maps to a non-empty fragment; buildShotPrompt includes subject, wardrobe, camera fragment, "9:16"; length ≤ provider max
- [x] G4 · Veo adapter (contract) · deps: G2, G3 · gate: `npx vitest run tests/gates/g4.test.ts`
  - files: server/services/gen/veo.ts, tests/gates/g4.test.ts
  - assert: stubbed @google/genai: submit → poll → download stored; 429 retried via withRetry; safety-blocked → job `failed` with reason surfaced; zero real network calls
- [x] G5 · ComfyUI adapter + Wan 2.2 I2V workflow contract · deps: G2, G3 · gate: `npx vitest run tests/gates/g5.test.ts`
  - files: server/services/gen/comfyui.ts, server/services/gen/workflows/wan22_i2v.json, tests/gates/g5.test.ts
  - assert: local stub server: POST /prompt → poll /history/{id} → GET /view → mp4 stored; every placeholder (prompt, image, seed, frames, width, height) substituted, no `{{` left; stub 500 → retried then `failed`
- [x] G6 · Spend cap · deps: G2 · gate: `npx vitest run tests/gates/g6.test.ts`
  - files: server/services/gen/worker.ts#spendCap, tests/gates/g6.test.ts
  - assert: per-owner cap from config; submit exceeding cap → 402 and zero provider calls; one usage event per completed job with provider + seconds
- [ ] H1 · Real-provider smoke (Gemini director, 1 Veo shot, 1 Wan shot) · deps: L1, K2, R8 · gate: `npx vitest run tests/gates/h1.test.ts`
  - files: scripts/smoke-real.mjs, tests/gates/h1.test.ts
  - assert: smoke-real.mjs exits non-zero without SPEND_CAP_USD and provider creds; with them it prints per-call cost and stops at the cap
  - esc: running it — API spend + GPU rental; human sets cap, keys, endpoint

## C · Consistency + director

- [x] C1 · Character profile injected into every ShotSpec · deps: G3 · gate: `npx vitest run tests/gates/c1.test.ts`
  - files: server/services/gen/character.ts, tests/gates/c1.test.ts
  - assert: profile → every shot prompt contains wardrobe text and refImageAssetId; missing ref image → 400
- [x] C2 · Continuity QC (judged) · deps: C1, G2 · gate: `npx vitest run tests/gates/c2.test.ts`
  - files: server/services/gen/continuity.ts, tests/gates/c2.test.ts
  - assert: binary questions per shot pair, n = 5, majority verdict; judge model id ≠ generator and director ids; mocked judge answers → expected verdicts
- [x] D1 · Brief → shot list → timeline auto-assembly · deps: R9, C1, G2 · gate: `npx vitest run tests/gates/d1.test.ts`
  - files: server/services/timelineHelpers.ts#buildFightEditTimeline, tests/gates/d1.test.ts
  - assert: mocked director + mock provider → render passes every R9 ffprobe assert; hook clip at 0s; captions start on beat-snapped shot starts
- [x] D2 · Fight Edit wizard UI · deps: D1 · gate: `npx tsc --noEmit && npx vitest run tests/gates/d2.test.ts`
  - files: src/components/fightedit/FightEditWizard.tsx, tests/gates/d2.test.ts
  - assert: API flow upload photo + hook + music → shot list → generate (mock) → render → download 200; golden path exercised in a real browser this tick, screenshot path in journal — no browser tool → escalate

## K · Councils — independent review before every human gate (protocol: docs/CINEMA_COUNCIL.md)

- [ ] K1 · Council: render engine before ref-parity review · deps: R9 · gate: `npx tsc --noEmit && npx vitest run`
  - files: docs/councils/K1.md#VERDICT: pass
  - assert: diff base d53dd86..HEAD; every confirmed finding has a test that was red and is now green; ≤ 2 convenings
  - esc: K1 findings G2, G8, G13 (docs/councils/K1.md) need human rulings before convening 2 — G2: 8 shots cannot meet 2–4 s/shot and 37 s (minShots 9, longer hook, or shots > 4 s?) and 1 caption per shot gives 9–11 vs "8 caption lines"; G8: watermark text source, which shots are "strikes" for the speed ramp, whether the director picks face moves and eye/face inserts; G13: on a failed continuity verdict regenerate, drop, or flag the insert
  - state: escalated
- [ ] K2 · Council: generation gateway before real spend · deps: G4, G5, G6 · gate: `npx tsc --noEmit && npx vitest run`
  - files: docs/councils/K2.md#VERDICT: pass
  - assert: diff base = K1 head..HEAD; spend paths and the mock default attacked first; every confirmed finding has a test that was red and is now green; ≤ 2 convenings
  - esc: K2 convening 2 group A (docs/councils/K2.md) — paid submits (ComfyUI POST /prompt, Veo generateVideos) are retried on 5xx but charged once, so real spend can exceed the cap: (a) keep 5xx retry and charge + cap-check every attempt, (b) amend G5's pre-registered "stub 500 → retried then failed" so paid submits retry only on 429 (gate change), or (c) re-send only after proof the earlier attempt was not accepted. Both convenings used; after the fix, VERDICT: pass once every k2_* finding test is green
  - state: escalated
  - note: D3 escalation closed by 6c1e61e under the earlier approval, kept verbatim — "approved: 2026-11-27 user "complete everything" → D3: global all-owner cap (cap check sums generation_spend across every owner, so new identities add no headroom); /auth/switch model unchanged for now (local-studio auth, out of gateway scope; revisit before multi-user deploy). Then convening 2"
- [ ] K3 · Council: full product before ship · deps: D2, C2, R12, R13 · gate: `npx tsc --noEmit && npx vitest run`
  - files: docs/councils/K3.md#VERDICT: pass
  - assert: diff base = K2 head..HEAD; every confirmed finding has a test that was red and is now green; ≤ 2 convenings

## S · Ship

- [ ] S1 · Push + PR: render engine (milestone 1) · deps: R10 · gate: `human`
  - esc: push / PR is outward-facing
- [ ] S2 · Push + PR: generation + director · deps: H1, K3 · gate: `human`
  - esc: push / PR is outward-facing
