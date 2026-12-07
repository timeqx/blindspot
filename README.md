# blindspot.

**Test the tests.** Blindspot shows which behavior changes a TypeScript test suite misses, records the intended rule, and checks whether a proposed test detects a specific change. It runs locally and produces an offline HTML report and versioned JSON.

## A recorded result

The shipping example grants free shipping at a subtotal of 100. Its two tests cover 80 and 120. Both passed when Stryker changed `subtotal >= 100` to `subtotal > 100`. The developer's rule says exactly 100 qualifies.

| Program | Existing tests | Existing tests plus the boundary test |
| --- | --- | --- |
| Original | 2 passed | 3 passed |
| Exact threshold mutation | Survived | Killed by “includes a subtotal of exactly 100” |

Blindspot repeated the comparison in fresh copies. The candidate also passed alone on the original. A separate execution of the replacement located the failed equality assertion in the new test. The initial scan score stays at 80% across five mutations. [Open the recorded report locally](examples/recorded/index.html) · [Read the JSON](examples/recorded/report.json)

## Run the example

Use Node **26.13.1** and npm. From this repository run the following commands. The root installation builds the CLI.

```sh
npm ci
npm ci --prefix examples/shipping
cd examples/shipping
node ../../dist/cli.js doctor
node ../../dist/cli.js scan src/shipping.ts
node ../../dist/cli.js prompt BS-001 --requirement "A subtotal of exactly 100 qualifies for free shipping."
node ../../dist/cli.js verify BS-001 --patch boundary.patch
```

Open the `index.html` path printed by the scan. Refresh it after verification to inspect both comparison rounds, the candidate and its failure evidence. The patch stays outside your working source. To try the rejection cases, use `wrong.patch` and `ineffective.patch` in the same command.

## Use it on a project

Build the local package with `npm ci` and `npm pack` in this repository. In the **target package**, install the resulting tarball and the pinned execution tools. Keep its npm lockfile.

```sh
npm install --save-dev /path/to/blindspot-0.2.0.tgz
npm install --save-dev --save-exact vitest@4.1.12 @stryker-mutator/core@10.1.1 @stryker-mutator/vitest-runner@10.1.1
npx --no-install blindspot doctor
npx --no-install blindspot scan src/shipping.ts
```

| Command | What it records |
| --- | --- |
| `blindspot doctor` | Checks package layout, local installations, lockfile and resolved Node-mode Vitest configuration. |
| `blindspot scan <file-or-folder>` | Runs the baseline twice, then Stryker on the selected production TypeScript. |
| `blindspot analyze --from <mutation.json>` | Imports a schema 1.0 mutation report, including its original source. Works without a matching checkout or installed test tools. |
| `blindspot note BS-001 --requirement "rule"` | Attaches a user-supplied behavior rule. `--unresolved` clears it. `--equivalent "reason"` records a review judgment. |
| `blindspot prompt BS-001` | Prints one finding, recorded source and attributed test excerpts for your assistant. `--requirement` also saves the supplied rule. |
| `blindspot draft BS-001` | Previews one OpenAI request. Sending the reviewed request saves an explanation, assumptions and any proposed test alongside the finding. |
| `blindspot verify BS-001 --patch candidate.patch` | Compares the old and expanded suites against a previously observed local survivor. |

Finding IDs belong to one run. Review commands select the newest saved run, including imports. Pass `--run <run-id>` to choose a specific one. Scans and verifications accept `--budget <seconds>`, with a five-minute default per command. Exit code 0 indicates success, 1 an input or command error, and 2 an incomplete scan or a verification without automatic detection credit.

## Draft a candidate with OpenAI

After scanning a project, record the behavior you expect and preview the request. Preview works offline.

```sh
npx --no-install blindspot note BS-001 --requirement "A subtotal of exactly 100 qualifies."
npx --no-install blindspot draft BS-001
```

Read the payload, including its source and test excerpts, before sharing it. To send it, set `BLINDSPOT_OPENAI_API_KEY` in your shell environment and repeat the draft command with the printed `--run` and `--send` values. The SHA-256 confirms the exact request body. Changing the behavior note or other request content requires a fresh preview. In the repository example, use `node ../../dist/cli.js` in place of `npx --no-install blindspot`.

One confirmed command makes one potentially billable Responses API request to OpenAI using `gpt-5.4-mini-2026-03-17`, a 24 KiB request limit, a 1,600-token output limit and a 45-second timeout. It requests `store: false`. Scanning, prompt export and verification run locally. [Model details](https://developers.openai.com/api/docs/models/gpt-5.4-mini)

The HTML and JSON reports retain the draft and its assumptions. A survivor with a recorded replacement and behavior rule can receive a standalone test proposal. Other findings receive explanations. Review the saved `candidate.patch` before passing it to `verify` on a completed local scan. Only the verifier can award detection credit.

## Read the evidence

Each run gets its own `.blindspot/<run-id>/` directory. `report.json` carries `schemaVersion: 1`, raw statuses, hashes, notes, candidate history, counts and the native mutation score. The raw Stryker report, Vitest JSON, effective engine settings, commands, timing and captured log tails sit beside the report. Verification attempts have their own directories and retain the exact patch.

| Verification outcome | Interpretation |
| --- | --- |
| `detected` | Both comparisons matched the exact target and the candidate assertion and diagnostic were reproduced. |
| `needs-review` | Stryker identified the candidate test. Inspect the patch and failure before crediting a behavioral assertion. |
| `ineffective` | The expanded suite still allowed the target to survive. |
| `conflict` | The candidate already fails an assertion on the original. Reconcile the expectation and implementation. |
| `stale` | Project inputs or execution identity changed. Start a new scan to compare this checkout. |
| `incomplete` / `inconclusive` | The budget, interruption, setup, target matching, stability or attribution prevented a conclusion. Read the attempt diagnostic. |

Automatic credit currently recognizes one direct `expect(exportedFunction(literals)).toBe(literal)` check in the standalone file layout shown in `boundary.patch`. Other test styles can still produce named-test evidence for review. `NoCoverage` findings carry test-selection guidance. Line coverage is unmeasured. The Stryker score includes timeouts in its numerator and remains unavailable with zero valid mutants. [Stryker metric definitions](https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/)

## Execution boundary

The tested combination is Node 26.13.1, Vitest 4.1.12 and StrykerJS 10.1.1 on Windows x64 and Linux x64. Run from a single npm package with local dependencies, deterministic Node tests and the package directory as the Vitest root. Workspaces, linked package inputs, Browser Mode, multiple Vitest projects and configured retries are outside this release.

Blindspot copies project inputs into disposable directories and shares the existing `node_modules` installation. Snapshot hashes cover copied files, including manifests, configuration, source, tests and the lockfile. Exclusions include hidden files and directories, generated outputs, reports, dependencies, patches and private-key file extensions. Projects that require excluded inputs need a different setup. Source selection also excludes tests, declarations, config files and generated TypeScript.

Use trusted local projects and review patches before executing them. Tests and configuration can access the machine with your permissions. Blindspot removes its provider key from the environment it passes to project processes. Dependency identity uses npm lockfiles and tool versions. Changes inside installed modules, external services and environment variables beyond the recorded allowlist can affect reproducibility. Reports retain source, test code and local execution paths.

## Development

```sh
npm ci
npm ci --prefix examples/shipping
npm test
npm run test:demo
```

The fast suite checks evidence parsing, patch boundaries, scoring, attribution and HTML escaping. The demo gate executes the CLI and both test engines, including the negative controls. Architecture, release evidence and contribution instructions are available in the repository. [Architecture](docs/architecture.md) · [Evaluation](docs/evaluation.md) · [Contributing](CONTRIBUTING.md)

StrykerJS generates and executes the mutations. Vitest runs the tests. Blindspot owns the review questions, snapshot matching, comparison controls and candidate attribution. [StrykerJS](https://stryker-mutator.io/docs/stryker-js/vitest-runner/) · [Vitest](https://vitest.dev/)
