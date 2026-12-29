# Chronex codebase audit

Reviewed commit `c05de61` across the Rust market-data, simulator, and server crates, the React chart and replay UI, drawing persistence, results and exports, desktop lifecycle, and release tooling. The audit used code inspection, the repository's tests, and synthetic fixtures in temporary directories.

## Findings

### 1. High · Historical backfills can make saved sessions unreadable

The session stores orders and user actions, then rebuilds account state against the current history. Fetching prices can fill historical gaps and rebuild the server with the updated history. A newly available minute can trigger a stop before a saved manual close, making the close invalid. The same change can also alter historical fills and results without changing the session revision, which contains only the current replay time and last action ID.

**Verified with a synthetic session.** The account endpoint returned 200 with the original history. After a candle was added to the gap and the app was restarted, the same account returned 400 with “There is no open position 1.” This blocks reopening the affected session through the UI.

Preserve the price history used by existing sessions or retain enough versioned market and execution data to rebuild their original state. Provide an explicit migration path for sessions that should use corrected history. Include the data version in cache and revision checks.

[Session reconstruction](crates/server/src/sessions.rs#L145) · [Session revision](crates/server/src/sessions.rs#L600) · [Server reload](crates/server/src/fetch.rs#L206) · [Gap detection](crates/server/src/download.rs#L439)

### 2. Medium · Edits to the same drawing can silently overwrite each other

Each tab loads its own copy of a symbol's drawings. The drawing book sends entire objects, and the server replaces rows without checking which version the edit was based on. A later save from a stale tab can overwrite an unrelated field or bring back a drawing deleted in another tab.

**Verified with two drawing books and a shared persistence stub.** Tab A renamed a drawing, then tab B changed its color. Both saves succeeded and the persisted name reverted.

Give drawing writes and deletes a revision precondition. On conflict, reload and merge disjoint changes or let the user resolve competing edits.

[Drawing sync](web/src/drawings/Book.ts#L106) · [SQLite write](crates/server/src/drawings.rs#L102)

### 3. Medium · Rewinding can delete order actions without a warning

The confirmation check counts fills after the destination time. The subsequent transaction deletes every action after that time. A rewind across a pending-order placement, cancellation, or stop edit can therefore discard the action even when there were zero fills.

Distinguish discarded actions from undone trades in the confirmation, and keep the existing revision check on the confirmation request.

[Confirmation check](crates/server/src/sessions.rs#L434) · [Action deletion](crates/server/src/sessions.rs#L458) · [Fill count](crates/sim/src/trading.rs#L356)

### 4. Medium · Trade CSVs can pass notes and tags to spreadsheets as formulas

The CSV includes free-text notes and tags. Its serializer escapes field delimiters and quotes, which preserves CSV structure. It leaves spreadsheet formula interpretation enabled for those text fields. A recipient who opens a shared export in a spreadsheet can get a formula where the report showed plain text. The standalone HTML includes the same CSV for later download.

Serialize free-text fields for spreadsheet use and verify the round trip in the supported spreadsheet apps. Keep monetary and quantity columns numeric.

[Export fields and escaping](crates/server/src/results.rs#L155) · [CSV embedded in saved reports](web/src/report/SessionReport.tsx#L42) · [OWASP guidance](https://community.owasp.org/attacks/CSV_Injection)

### 5. Medium · Report candles and results can come from different replay states

Results and CSV requests support a session revision. The report's candle requests read the session's moving clock separately, ignore the response's `now`, and cache the result by opening action ID. If a second tab moves the session while a report is open, its chart can use a different candle cutoff than its trade figures. The revision also excludes note edits, so an HTML export can contain one version of a note in the report and another in its bundled CSV.

Use one replay snapshot for results, CSV, and candles. Include the requested candle range and snapshot in cache keys, and restart an export if its snapshot becomes stale.

[Report candle cache and export](web/src/report/SessionReport.tsx#L28) · [Results and CSV revision checks](web/src/api.ts#L305) · [Candle endpoint](crates/server/src/sessions.rs#L360)

### 6. Medium · Import validation varies by price source

The daily downloader validates OHLC ordering and positive prices before saving. The gzip CSV reader used for local history and ready-made files checks field syntax, time alignment, and ordering, while accepting impossible OHLC values. Valid-looking files from those paths can therefore produce impossible candles and incorrect simulated fills.

**Verified with a synthetic history file.** The share command accepted and repackaged a candle whose high was below its open and close.

Apply consistent OHLC checks in the common reader or at each ingestion boundary. Include the symbol, timestamp, and file in the error so the affected input can be repaired.

[Daily validation](crates/server/src/download.rs#L660) · [CSV parser](crates/core/src/history.rs#L153) · [Ready-made validation](crates/server/src/ready.rs#L202)

### 7. Low · Ready-made publishing can skip corrections inside a year

The publish preparation step decides whether a year's artifact can be reused from the row count, first and last timestamp, and existing artifact size. Those checks can all pass after an interior price changes. The upload script then sees no new asset.

**Verified with three synthetic prices.** After changing the middle price from 1.2 to 1.3, a second `chronex share` still exported 1.2.

Compare the yearly content when deciding whether to regenerate an asset. Define how existing installations can receive a corrected year, since ready-made downloads currently use coverage endpoints to determine whether data is already present.

[Artifact reuse](crates/server/src/ready.rs#L91) · [Coverage check](crates/server/src/ready.rs#L309) · [Upload selection](upload.sh#L21)

### 8. Low · Release automation leaves gaps in pre-merge testing and reproducibility

The only checked-in workflow triggers for version tags and the `try-build` branch. It builds the three platform binaries and runs packaging smoke tests, while the broader verification suite runs locally. The publish job also grants release-write permission to a job that resolves an action from a mutable major-version tag.

Run the broad checks before merging, using fixtures where full price files are impractical. Pin release actions to reviewed revisions or use a workflow dependency lockfile. Keep the existing platform smoke tests for the packaged binaries.

[Workflow triggers and build checks](.github/workflows/downloads.yml#L1) · [Release job permissions](.github/workflows/downloads.yml#L103) · [Local checks](Makefile#L8) · [GitHub guidance](https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles)

### 9. Low · A successful download can hide another worker's retry status

A worker sets a shared waiting flag when it receives a rate-limit response. The next completed day clears that flag, regardless of which worker completed it. When a different request succeeds while the refused one is still waiting, the page may miss the busy state between its 500 ms polls.

The verification suite timed out waiting for “The source is busy” in both the parallel run and a sequential retry. The next case then got 409 from the download still running after the timeout. Track in-flight backoff separately from completed-day progress, and make the fixture hold a refusal until the test observes the expected state.

[Shared progress flag](crates/server/src/download.rs#L172) · [Download workers](crates/server/src/download.rs#L475) · [UI polling](web/src/prices/useFetch.ts#L4) · [Failing fixture](web/tests/fetch.test.mjs#L174)

## Coverage and verification

The review followed price ingest and aggregation through the replay clock, order fills, account reconstruction, chart and indicator queries, drawings, and exports. It also covered SQLite persistence and backup, localhost routing, updater and uninstall integration, and release packaging.

The Linux TypeScript/Vite build, locked Rust release build, Rust formatting and Clippy, and all 17 JavaScript unit suites passed. The online npm audit reported zero vulnerabilities. Cargo Audit reported maintenance advisories for [chrono](https://rustsec.org/advisories/RUSTSEC-2026-0543) and [chrono-tz](https://rustsec.org/advisories/RUSTSEC-2026-0555). Timezone and trading-day tests should serve as regression coverage for any dependency migration.

VERIFY_STATUS

The audit exercised synthetic fixtures and existing tests. Native macOS and Windows behavior, the live desktop updater, and release publishing were reviewed in source and were outside the runtime checks. The findings above distinguish targeted reproductions from source findings.
