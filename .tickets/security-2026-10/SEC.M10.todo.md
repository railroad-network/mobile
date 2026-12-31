# SEC.M10 — run checklist (Feature playbook)

- [x] 1. Trace the affected subsystem. Binding present at station 65ee30a (`VerifiedRecord::EquivocationRecord`, 6-arg `signed_record_open` with `station_key`); fixture `cross_platform_equivocation_jury.json` present. SEC.20 is `todo` → Part B blocked (ticket rule: ship Part A, mark row, stop).
- [x] 2. `architect` for the shape. skip: the ticket's pre-decisions 1-9 fix the shapes; brief names them (VerifiedEquivocation, EquivocationCaseView, basis-label table, gate-error table, juror-action state).
- [x] 3. Throughput checkpoint:
  - Blocking first steps: bump `.station-version` to 65ee30a, regenerate bindings, pass `station_key` at every existing `signedRecordOpen` call, map the new variant. tsc + jest green before Part A.
  - Independent workstreams: n/a — builders → client → verifier → hooks → screens share one type chain.
  - Shared mutable state: delegate owns its own worktree + a station worktree at the pinned SHA for ubrn's `../station`.
  - Smallest safe decomposition: one owner (code-coupled chain; PR #27 conflicts on generated files resolved by whichever merges second).
- [x] 4. Delegate to one owner (opus @high, worktree).
- [x] 5. Verify on the matching surface (jest render tests; app build in CI; live device = human).
- [x] 6. Small ordered commits.
- [x] 7. Independent review (different model from implementer), reviewer prompt items 1-5 from the ticket.
- [x] 8. Opening a PR; board row `PR open (#N) — Part B blocked on SEC.20`.
