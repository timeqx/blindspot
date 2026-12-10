# How a finding earns detection credit

A scan freezes the input bytes before execution. The collector copies them into a unique temporary directory and records SHA-256 hashes. It resolves the supported tools from the local package. Preflight checks the resolved Vitest environment there. The selected tests must execute and pass twice with matching identities. Only then does the Stryker adapter run, with per-test coverage, one worker, a literal production scope, fresh mutation execution and in-place mutation disabled.

The raw report supplies the source, coordinates, operator, replacement, engine status and any attribution. Coordinates are one-based and the end is exclusive. The evidence layer fingerprints the relative path, source hash, start and end positions, operator and replacement. A new engine ID can still match. Ambiguous matches and missing replacements cannot earn credit. [Stryker configuration](https://stryker-mutator.io/docs/stryker-js/configuration/)

## Comparison

1. Compare the current checkout and dependency identity with the scan. Parse a unified diff adding or extending one test file, with optional JSON test fixtures. Match each hunk against the frozen file at its declared coordinates and preserve all original test lines.
2. Build an old-suite copy. Run its original tests, then rerun Stryker on the target's line range. Require the unique target to survive after executing tests.
3. Build a separate expanded copy. Run the standalone candidate or isolate a recognized appended test by its exact name. For other edits, collect the entire patched test file and label that selection in the evidence. Run the expanded original suite and require all old test identities plus the newly observed ones.
4. Rerun Stryker on the same range. Record the matching mutation even if it timed out, failed or was killed by a different test.
5. For automatic credit, require a single-file test proposal, an attributed candidate kill, a narrowly recognized public call and a matching equality diagnostic. Apply the recorded replacement only in the expanded **scratch copy** and run Vitest again. The failure stack must point to the candidate assertion in the resulting file, and the old tests must still pass.
6. Repeat the controls in new copies and compare the outcomes and attribution. Recheck the checkout before reporting the result. Preserve inconclusive evidence and the individual cells that actually ran.

The immutable scan, append-only notes and per-attempt results preserve earlier decisions. HTML and JSON are derived from those records. Imported Stryker reports can be reviewed on their own. Verification requires baseline and provenance from a local scan.

## Implementation map

| File | Responsibility |
| --- | --- |
| `src/cli.ts` | Command arguments, run selection and exit status |
| `src/bootstrap.ts`, `src/initial-tests.ts` | Inspect one source module, generate requirement examples or observed snapshots, run the suite in fresh copies and accept the reviewed bytes before scanning |
| `src/project.ts` | Supported package, copy exclusions, snapshots and disposable workspaces |
| `src/changes.ts` | Git merge-base resolution, rename-aware comparison with frozen source and inclusive mutation ranges |
| `action.yml`, `src/action.ts` | Run the same scan in CI, summarize its state and stage that run's reports for upload |
| `src/runner.ts` | Subprocess deadlines and cleanup, preflight, Vitest and Stryker evidence |
| `src/evidence.ts` | Report validation, source ranges, fingerprints, outcomes and metrics |
| `src/candidate.ts` | Unified-diff restrictions and automatic assertion recognition |
| `src/workflow.ts` | Scan, import, behavior notes, prompt export and repeated controls |
| `src/draft.ts` | Request preview and confirmation, bounded OpenAI call, response validation and proposal storage |
| `src/report.ts` | Run history, terminal summary, JSON and self-contained HTML |

The run budget covers the whole operation. On cancellation Blindspot stops the active process group on Linux or the process tree on Windows, then cleans the scratch directories. The host checkout receives report artifacts under `.blindspot`. Repeated runs screen for visible instability. Human review supplies the requirement and resolves equivalent mutations.
