# Recorded evaluation

On 7 December 2026 the shipping fixture ran on Windows x64 and Ubuntu x64 under WSL on an Intel Core i7-12700. Both used Node 26.13.1, Vitest 4.1.12, StrykerJS core and Vitest runner 10.1.1, and one Stryker worker.

The saved Ubuntu scan took 2.49 seconds. The repeated verification, including original-program controls and assertion replay, took 9.62 seconds. Both original tests passed. Four of five mutations were killed and the threshold change survived. The candidate detected that change twice with the failure `expected false to be true`. These are single-fixture timings. [HTML report](../examples/recorded/index.html) · [Versioned JSON](../examples/recorded/report.json) · [Raw engine evidence](../examples/recorded/scan.stryker.json)

## Reproduce

Run `npm ci` and `npm ci --prefix examples/shipping` from the repository root. Run `npm test` for parsing and reporting controls, then `npm run test:demo` for the engine-backed gates. The latter uses a temporary copy of the example and checks its source integrity. To retain a new set of commands, raw reports and diagnostics on disk, follow the manual quickstart. [Quickstart](../README.md#run-the-example)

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

## External validation

This evidence covers the included fixtures on one host. macOS, independent repository trials and novice-user feedback remain unmeasured. The proposed pilot uses three trusted compatible projects and about five developers. Compare the same underlying mutations in counterbalanced review tasks, and record setup failures, time to explain a finding, rule decisions and interpretation errors. Claims about adoption or comparative usability require those trials.
