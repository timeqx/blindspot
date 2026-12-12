# Recorded evaluation

On 7 December 2026 the shipping fixture ran on Windows x64 and Ubuntu x64 under WSL on an Intel Core i7-12700. Both used Node 26.13.1, Vitest 4.1.12, StrykerJS core and Vitest runner 10.1.1, and one Stryker worker.

The saved Ubuntu scan took 2.49 seconds. The repeated verification, including original-program controls and assertion replay, took 9.62 seconds. Both original tests passed. Four of five mutations were killed and the threshold change survived. The candidate detected that change twice with the failure `expected false to be true`. These are single-fixture timings. [HTML report](../examples/recorded/index.html) · [Versioned JSON](../examples/recorded/report.json) · [Raw engine evidence](../examples/recorded/scan.stryker.json)

## Reproduce

Run `npm ci` and `npm ci --prefix examples/shipping` from the repository root. Run `npm test` for parsing and reporting controls and `npm run test:demo` for the engine-backed gates. Run `npm run test:package` to check the recorded evidence hashes, offline links and installation of the npm archive in a fresh consumer. To retain new raw reports and diagnostics, follow the manual quickstart. [Quickstart](../README.md#run-the-example)

CI also runs `npm run test:published` on Windows and Ubuntu. It installs the public `@timeqx/blindspot@latest` in a fresh project, generates and accepts a first suite, and checks that the suite detects the shipping boundary mutation.

To verify a particular published release, set `BLINDSPOT_RELEASE_VERSION` to its exact stable version and run `npm run test:published`. The consumer installs that version and asserts the installed package name and version before running bootstrap. After a future npm publication, manually running the acceptance workflow on the matching release tag performs this exact-version check on both platforms.

For local Phase 1 validation, run `npm run test:adapters`. The fixtures exercise generated tests, a failing requirement, recorded observations, a surviving boundary mutation, and candidate verification with the project's runner. The TypeScript/Vitest integration suite runs with `npm run test:demo`.

On 12 December 2026, the local Phase 2 pytest fixtures passed on Windows with CPython 3.13.1 and Ubuntu under WSL with CPython 3.12.16. Both used pytest 9.2.0 and Cosmic Ray 8.9.0. The shipping candidate detected the exact threshold mutation twice. Controls covered an ineffective candidate, contradictory expectations, stale inputs, invalid syntax, short-circuited comparisons, collection failures, instability and a time limit. The Windows environment fixtures also passed with pip/venv, uv 0.13.13 and Poetry 2.5.3. These fixtures exercise single-project layouts.

| Case | Observed result |
| --- | --- |
| Boundary candidate | Exact target survived the old suite and was killed by the new test in both rounds. Materialized replay located the failing assertion. |
| Wrong expectation | Conflict on the original program. |
| Redundant high-subtotal test | The target survived both expanded runs. |
| Candidate failing during module setup | Inconclusive. |
| Candidate outside the automatic assertion form | Candidate kill recorded for human review. |
| Changed production file, old test or configuration | Stale evidence. |
| Empty suite or a baseline that changes on repetition | Incomplete scan. |
| Budget exhausted during execution | Incomplete scan on Windows and Linux. The Linux gate also sends SIGTERM during a baseline. |
| Existing report and a configuration that throws on load | Import succeeded without loading configuration. Verification required a local scan. |
| Calculation, empty input, error path and equivalent fee branches | Additional fixture scanned. A reviewer could record the equivalence reason while preserving native metrics. |

The fast tests also exercise incomplete attribution, another test receiving the kill, raw error/timeout statuses, missing replacement data, malformed locations, restricted patch paths and escaped HTML. These cases use controlled report inputs. The execution fixture uses real Vitest and Stryker subprocesses.

The v0.1 Windows and Ubuntu runs each passed all six fast tests and the full execution suite. An offline installation of the npm tarball imported the recorded report in a fresh consumer project. Headless Chrome opened the saved HTML from disk and rendered the boundary finding, the attributed test and both comparison rounds. The raw report and candidate patch matched their recorded SHA-256 hashes, and all four links in the HTML resolved locally.

During development, the Windows process sandbox blocked Stryker's worker cleanup. The full Windows gate ran with permission to terminate its own worker tree. The Vitest preflight also exposed a Windows short-path versus long-path mismatch, resolved by comparing canonical roots.

## v0.2 draft workflow

The Windows and Ubuntu suites exercised the CLI with a simulated OpenAI response. The simulated provider checked the transmitted body against the preview hash. Drafting left the execution metrics unchanged. The shipping fixture passed the resulting patch to the real verifier, which reproduced the failure in both rounds and recorded the same patch hash. Refusals, incomplete responses, malformed proposals, and changes after preview produced errors. The packaged CLI also generated an offline preview from the recorded report in a separate npm project.

The simulation covers the request contract and local workflow. Live model availability, generated test quality and billing have yet to be evaluated.

## v0.3 changed-line scans

On Windows and Ubuntu, the shipping fixture changed two separated comparisons in one source file. The saved Stryker configuration contained two single-line ranges. The engine produced findings on both lines and skipped the unchanged calculation between them. The old suite missed the shipping threshold mutation, and the existing verifier attributed its detection to the new boundary test in both rounds.

Disposable Git repositories covered a diverged base branch, staged and unstaged edits, untracked and ignored files, renames, deletions, CRLFs and nested package paths. The packaged Windows CLI also distinguished two empty outcomes. A clean scope skipped execution. A comment-only edit ran the baseline and produced zero mutations with an unavailable score. A Windows Git line-ending warning during this check exposed a diff exit-code handling issue, now covered by a regression test.

## v0.4 advisory CI

The action acceptance fixture ran on Windows and Ubuntu using temporary runner output and summary files. Its test called a changed threshold function without checking the return value. The scan scored 0%, succeeded and staged the offline reports, raw engine result and both baseline results. On the next run a clean diff skipped execution. A throwing Vitest configuration then failed the step and produced a fresh report with an escaped diagnostic. Each run staged only its own evidence.

On Windows, a separate consumer installed the npm tarball and ran the composite action's Bash scan step. The shipping example produced an 80% score, and the staged artifact contained all five report files. A clean source checkout of the action also built itself and handled an empty diff. The acceptance workflow passed actionlint. GitHub-hosted summary rendering and artifact delivery await a hosted workflow run.

## v0.5 candidate patches and assistant review

On Windows and Ubuntu, a patch appended a boundary test to the existing shipping test file. In each round Vitest selected exactly one test by its full name, including the literal parentheses. All three tests passed on the original. Replaying the mutation located the failed assertion on the appended line. A second patch changed an existing JSON fixture and used that data in the appended test. The engine named the killing test in both rounds, and Blindspot recorded `needs-review`. Both checkout files retained their original content and the scan score stayed at 80%.

The skill passed the skill format validator. The package checks on Windows and Ubuntu verified the recorded engine and patch hashes and all four evidence links. Fresh consumers on both platforms installed the npm tarball offline, found the bundled skill, imported the recorded engine report, deferred a finding and exported its prompt with a supplied rule. Headless Chrome on Windows opened the updated HTML directly from disk and rendered the covering and killing tests, the grouped threshold mutations and both comparison rounds.

## Independent module trials

On Windows x64, Blindspot scanned pinned modules from three public repositories with the upstream source and test bodies. Each trial used the shipping fixture's locked npm toolchain in a temporary single package. Run `node test/upstream.mjs` after the two development installs and build to repeat the networked trials. [Trial sources, revisions and setup](../test/upstream.mjs)

| Module and test selection | Baseline passed | Killed | Survived | Uncovered | Timed out | Native score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| pathe Windows path normalization, utility suite | 44 | 6 | 20 | 12 | 0 | 15.8% |
| tailwind-merge class joining, join suite | 5 | 29 | 3 | 0 | 9 | 92.7% |
| date-fns quarter conversion, conversion suite | 4 | 2 | 0 | 0 | 0 | 100% |

Both baselines matched in each trial. For tailwind-merge, the harness re-exported the selected function through the entry point its tests import. For date-fns, a Vitest include selected the upstream `test.ts` filename. The tailwind-merge score includes nine timeouts. These results apply to the named modules and tests. [pathe](https://github.com/unjs/pathe/tree/bc7477a01f0bd60ada017add8142c9f9d69ccdc5) · [tailwind-merge](https://github.com/dcastil/tailwind-merge/tree/74c854dd4183a8a112630ad9642ca62b72d43e7f/packages/tailwind-merge) · [date-fns](https://github.com/date-fns/date-fns/tree/a9739fb3e5384a810e90d7376446f6d84ecc5029/pkgs/core)

## v0.6 first-suite generation and whole-project onboarding

The bootstrap acceptance fixture starts with one module, an npm manifest and zero tests. It installs the pinned tools, checks the inclusive ₱1,000 shipping rule against an exclusive implementation and preserves the failing expectation. Other cases cover a broken import, unresolved prose, documented JSON examples, observed snapshots, changed inputs before acceptance and repeat acceptance. The accepted requirement suite goes through the normal baseline and mutation scan. On Linux a separate regression exercises both timeout and cancellation after the main process exits with a detached helper retaining its output pipes.

The following Windows trials used complete upstream source trees in disposable directories with Node 26.13.1. The starting source and tests were retained. No live AI request was made.

| Project and revision | Onboarding outcome |
| --- | --- |
| [ts-extras at 3ad7025](https://github.com/sindresorhus/ts-extras/tree/3ad702542b620506aef816470dda55973d222e3d) | Its npm configuration disabled lockfile generation. After fixing setup to request the required lockfile, a documented `arrayFirst(["abc",123,true]) => "abc"` example passed twice. Accepting it produced one passing Vitest test and killed the single mutation in `source/array-first.ts`. This scan measures that generated test. The upstream project also uses Node's own test runner. |
| [tinyspy at 3d2c9c8](https://github.com/tinylibs/tinyspy/tree/3d2c9c8550061066a07cfb5c6e97f73e544675a5) | Setup stopped at the project's declared pnpm package manager. |
| [tiny-invariant at b5587cf](https://github.com/alexreardon/tiny-invariant/tree/b5587cf4ba45e257bce49053c3345b6614324252) | npm rejected the project's Rollup and rollup-plugin-terser peer dependency combination. Bootstrap retained the setup error. |

macOS and novice-user feedback remain unmeasured. The proposed usability pilot compares the same mutations in counterbalanced review tasks, recording setup failures, time to explain a finding, rule decisions and interpretation errors.
