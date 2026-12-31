# SEC.M3 todo (Feature playbook)

- [x] 1. `how` over the affected subsystem. skip: the ticket's "Read first" names every touched function with line hints, and the owner reads them before coding.
- [x] 2. `architect` for parallel design exploration. skip: maintainer pre-decisions 1-10 fix the hook signatures, the verifier module, the error unions and the fail-closed copy. The one open shape (SEC.19's merged FFI names vs the ticket's) is settled by the ticket rule "merged names win".
- [x] 3. Throughput checkpoint:
   - Blocking first steps: SEC.19 merged (7a1edb6, inside dd9830b); mobile main's generated bindings at dd9830b already export signed_record_open, so no .station-version bump or regen (removes the overlap with SEC.M5's regen).
   - Independent workstreams: Part A (charter snapshot) and Part B (verified records) touch mostly disjoint files; both extend the WriteResult union in useLedger.ts. Station #112 runs in parallel in the station repo.
   - Shared mutable state: SEC.M5 (mobile #27, unmerged) also edits ffi.ts, registerNativeFfi.ts, StationClient.ts, useLedger.ts, SECURITY.md, audit-2026-10.md. Separated: SEC.M3 branches from main in its own worktree wt/secm3; whichever merges second rebases. Board README edited only by the parent.
   - Smallest safe decomposition: one owner (code-coupled), two stacked PRs (Part A on main, Part B on Part A) so each lands as a verifiable unit.
- [x] 4. Delegate code-writing (opus @high, worktree wt/secm3). Done: mobile #28 (Part A, head 66ecc29) and #29 (Part B on #28, head 6b34684); gate green (952 tests, TZ=UTC); regressions fail on main, pass on branch.
- [x] 5. Verify on the matching surface (gate + independent review on a different model: fable). fable reviewers PASS+NOTES: #28 (issuecomment-7691823975), #29 (issuecomment-7691896499). Fix round 1 running (opus @high): #28 snapshot above exists-branch + re-read disabled while signing; #29 SECURITY/audit narrowed to the five actions + no retry on method error. Dismissed: trailer (repo allows), grievance text / bigint / spread / created_at (board open items or info). No device run (no emulator here); jest render tests only.
- [x] 6. Rebase into small, ordered commits. #28: fix, docs. #29: core seam + verifier, hooks + screens, docs; each typechecks.
- [x] 7. If the design is contested, `interrogate` before shipping. skip: design fixed by maintainer pre-decisions; no contested choice surfaced in three reviews.
- [x] 8. Opening a PR. #28, #29 ready.
- [x] Board row -> PR open (#N).
- [x] Re-review PASS+NOTES at 6598b14 / e4bbeee. Merged (user-authorized): #28 → 256db46, #29 rebased to d94e7c4 (patch-id and tree identical to e4bbeee) → f341b16. Docs #22 (verifier BLOCK fixed, re-verify PASS+NOTES at 9db3be6) → 45b74de, deployed.
