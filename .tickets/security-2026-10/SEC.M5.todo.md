# SEC.M5 todo (Feature playbook)

- [x] 1. `how` over the affected subsystem. skip: ticket's "Read first" names every touched function with line hints; the owner reads them before coding.
- [x] 2. `architect` for parallel design exploration. skip: maintainer-recorded pre-decisions fix the FFI surface and failure shapes; merged station PRs win on names; no open shape left.
- [x] 3. Throughput checkpoint:
   - Blocking first steps: SEC.11, SEC.12, SEC.M4 merged; worktree wt/secm5 on mobile origin/main 8f1ff26.
   - Independent workstreams: n/a inside the ticket (FFI regen -> Pairing.ts -> StationClient/stationNonce -> Pair.tsx chain); SEC.23 (station) and the docs-site ADR-0040 regen run in parallel in their own repos.
   - Shared mutable state: one worktree, one owner, own node_modules; SEC.M7 (same stationNonce.ts) held until this merges. Board README edited only by the parent.
   - Smallest safe decomposition: one owner (code-coupled ticket).
- [x] 4. Delegate code-writing (opus @high, own worktree wt/secm5). Done: draft mobile PR #27 at 6561172; lint/tsc/925 tests green; bindings regenerated on both platforms.
- [~] 5. Verify on the matching surface (gate + independent review on a different model: fable). Fable review non-blocking (probes: review27-probes.patch); fix round 1 at 5f85c10 (nonce docs qualified, clearNonce deleted, requestPairing doc corrected). BLOCKED: live pairing against a station (no Android emulator or device attached here).
- [x] 6. Rebase into small, ordered commits. Six ordered commits, each typechecks and passes pairing/channel suites.
- [ ] 7. If the design is contested, `interrogate` before shipping.
- [ ] 8. Opening a PR (ready after review).
- [ ] Board row -> PR open (#N).
