# CINEMA COUNCIL — independent review protocol for `K*` tasks

Read only on a `K*` tick. Replaces CINEMA_LOOP steps 4–5; steps 6–9 still apply.

## Seats (user ruling: all Opus 5.5, slim, no peer-review stage)

| Seat | Agent call | Stance |
|---|---|---|
| A | `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "high"` | Attacker: break it, prove each break |
| B | `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "high"` | Auditor: map claims to evidence, find gaps |
| Chair | `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "xhigh"` | Verify by running repros, rule, no new hunting |

- Fresh agents only. Never `fork`: it inherits the maker's context and is not independent.
- Spawn A and B in ONE message (parallel). Chair after both return.
- The maker is also Opus 5.5 → every council report states "seats share the maker's model (reduced independence)". Independence rests on fresh context, the anonymised reports to the chair, and findings counting only as reproducible failures.
- Cost: 3 Opus runs per convening, ≤ 2 convenings per K task.

## Member brief (A and B get the same brief, different stance line)

Give, verbatim: repo path, `git diff <base>..HEAD --stat` and the base/head SHAs, the ledger blocks of every task closed in that range, the Ref format spec, the attack list below, the output format below. Do NOT give: the journal, the maker's reasoning, the conversation. Say: "Research only. Do not edit, create, or delete files. Do not commit. Do not call paid APIs or the network."

Attack list:
1. Gate gaming — a test passes without the feature (asserts on mocks or the wrong artifact, thresholds looser than the ledger's pre-registered ones, an `assert:` line with no matching expect).
2. FFmpeg correctness — off-by-one-frame timing, A/V drift, xfade offsets, fps / pix_fmt / SAR mismatches, Windows path escaping inside filter strings.
3. Injection — user text (captions, titles, prompts, filenames) reaching SVG unescaped, filtergraph strings (`:` `,` `'` `;`), or a shell.
4. Authz — another owner's assets, jobs, or downloads reachable.
5. Spend safety — any path to a paid API without the cap; default provider not `mock`.
6. Resources — leaked temp dirs, child processes, DB handles (Windows locks), unbounded queues, cancel that does not stop work.
7. Scope — dead code, features beyond the task, abstractions with one caller.

Output format, one block per finding:
`ID · severity (blocker|major|minor) · file:line · claim · repro (exact command or minimal vitest test body) · confidence (high|med|low)`
End with `NO FINDINGS` if none. Unreproducible claims are allowed but must say `repro: none`.

## Chair brief

Give: A's and B's reports shuffled and labelled "Report 1" / "Report 2" (no seat names), base/head SHAs, the same ledger blocks. Chair may run read-only commands and the repros (tests in a temp file outside the repo, or `npx vitest run` against a scratch copy) — never edit the repo.

Chair returns:
- Each finding → `CONFIRMED` (repro ran and failed as claimed) or `REJECTED` (+ one-line reason). `repro: none` → REJECTED unless the chair reproduces it.
- Dedupe by root cause.
- `CHAIR: pass` (no confirmed blocker/major) or `CHAIR: fail`, plus `RECONVENE` only if a fix will change design, not just code.

## Maker actions after the chair

1. Write `docs/councils/<K>.md`: base..head, seats + models + independence note, each finding with chair ruling, and for each CONFIRMED finding the test file that encodes it.
2. Each CONFIRMED finding → a test (in the owning task's gate file, or `tests/gates/<k>_<n>.test.ts`). Run it: must be red. Fix the code until green. Never delete or loosen a finding test (gate-guard checks).
3. A fix that needs a pre-registered threshold changed, a design decision, or a license/spend call → escalate the K task (`state: escalated`), do not decide.
4. `RECONVENE` and convenings < 2 → convene again on the new head. Second convening still failing → escalate.
5. Only when every CONFIRMED finding's test is green, append the final line `VERDICT: pass` to `docs/councils/<K>.md`. Then CINEMA_LOOP steps 6–7 close the task.

Journal for a K tick: convening n, counts (raised / confirmed / rejected per severity), CHAIR line, independence note, next.
