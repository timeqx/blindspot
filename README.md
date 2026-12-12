# blindspot.

Blindspot generates first tests for a JavaScript, TypeScript or Python module, shows which behavior changes a suite misses, and checks whether an additional test detects a specific change. It runs locally and produces an offline HTML report and versioned JSON.

| Operation | Supported setup |
| --- | --- |
| Offline report import, notes and prompt export | Node 22.12 or newer |
| JavaScript and TypeScript | Node **26.13.1**, one npm package, Vitest **4.1.12** or Jest **30.5.2** in Node mode, Stryker **10.1.1** |
| Python | Node **22.12+** for the CLI, CPython **3.11+**, pytest **9.2.0**, Cosmic Ray **8.9.0** |

## Start with no tests

The new adapters are available in this checkout. Run `npm ci` here to build the CLI. For JavaScript or TypeScript, run `npm pack` and install the resulting archive as a development dependency in your application. The public v0.6.1 package supports TypeScript with Vitest. From the application directory, select one production module.

```sh
npx --no-install blindspot bootstrap src/shipping.ts --setup --requirement "Orders of 100 or more qualify for free shipping."
```

`--setup` installs the pinned test tools and creates or updates the npm lockfile. Blindspot selects the runner from the package dependencies, configuration, or test script. New projects default to Vitest. To start with Jest or choose between installed runners, set `"blindspot": { "framework": "jest" }` in package.json. For a TypeScript module with Jest and no Jest configuration, setup also installs ts-jest 29.4.15 and TypeScript 5.9.3 and creates a transformer configuration. Existing configurations are used as supplied.

Blindspot saves a preview in `.blindspot/bootstrap-<id>/`. Inspect the candidate file at the printed path, its unified diff and `bootstrap.json`. A passing preview prints its acceptance command. Accepting creates the reviewed file in the project, runs the suite twice, then measures its mutation strength. A changed checkout or edited preview requires fresh evidence.

```sh
npx --no-install blindspot bootstrap src/shipping.ts --accept <preview-id>
```

**Choosing expectations.** The shipping example recognizes a single numeric `qualifiesForFreeShipping` function and an inclusive positive eligibility rule. You can supply exact examples for other functions, transformations and errors. For instance, use `--requirement 'calculateFee(0) => 0'`, or put the following array in `src/fees.examples.json` beside `src/fees.ts`. Use `--examples <path>` to select a different JSON file inside the package.

Choose one expectation flag per preview. An explicit `--requirement` uses your rule even when a sibling examples file exists. An explicit `--examples` uses the file you select. Bootstrap looks for sibling examples automatically when you omit both flags.

```json
[
  { "fn": "calculateFee", "args": [0], "returns": 0 },
  { "fn": "calculateFee", "args": [-1], "throws": "Amount must be nonnegative" }
]
```

Quoted expected errors match the full message. Simple source documentation such as `@example calculateFee(5) => 2` also supplies an expectation. For unsupported prose, the preview asks for concrete examples. A requirement-backed assertion failure is recorded as a conflict with its actual and expected values. Collection, import and setup failures have their own diagnostics.

Without examples or a requirement, bootstrap samples supported named exports and default function declarations using typed primitive parameters, arrays, optional inputs and numeric comparisons. It records observed returns and throws in inline snapshots and reruns those exact expectations in a fresh copy. These tests document current behavior and may preserve a bug. Use explicit examples for complex parameter types. Generation and acceptance use local tools and require no AI key.

JavaScript bootstrap accepts `.js`, `.mjs`, and `.cjs` files. It recognizes exported functions and common static forms such as `exports.name = fn` and `module.exports = { name }`. Use explicit examples for domain-specific inputs. Run `blindspot doctor` to see the source languages, framework, pinned tools, and adapter capabilities.

## Python and pytest

Run the built CLI from a single Python project. Use a root with `pyproject.toml`, `pytest.ini`, `requirements.txt` or a top-level Python module. A root containing `package.json` selects the JavaScript adapter. The following example assumes a public function named `eligible` in `src/shipping.py`.

```sh
node /path/to/blindspot/dist/cli.js bootstrap src/shipping.py --setup --requirement "eligible(100) => true"
node /path/to/blindspot/dist/cli.js bootstrap src/shipping.py --accept <preview-id>
node /path/to/blindspot/dist/cli.js scan src
```

Blindspot selects the absolute interpreter path in `BLINDSPOT_PYTHON`, then a project `.venv` or `venv`, then the active `VIRTUAL_ENV`, then Python on PATH. Install your application dependencies first. For a standard Python project, `--setup` can create a local `.venv` and install the pinned tools with pip. For a locked project, install the tools through its manager. These commands update that project's development dependencies.

```sh
uv add --dev pytest==9.2.0 cosmic-ray==8.9.0
# Or, for Poetry
poetry add --group dev pytest==9.2.0 cosmic-ray==8.9.0
```

For an external Poetry environment, use `poetry run node /path/to/blindspot/dist/cli.js doctor` and the same prefix for subsequent commands. Blindspot puts the disposable project and its `src` directory on the Python import path. It writes a reviewed test into an existing `tests/` directory or beside the module. Configure your standalone pytest invocation to import the same modules.

Bootstrap handles synchronous public module functions, JSON examples, exact return values and exception messages. Without an explicit rule, it samples primitive annotations and integer comparisons. Review generated observations before accepting. For automatic verification, add a standalone `test_*.py` or `*_test.py` file, or append one named test using an existing direct import. For example, use this test if the existing suite covers only 80 and 120 and the intended threshold includes 100.

```python
from shipping import eligible

def test_boundary():
    assert eligible(100) is True
```

Blindspot uses Cosmic Ray's paired comparison and arithmetic replacements for `<` / `<=`, `>` / `>=`, `==` / `!=`, `+` / `-` and `*` / `/`. Each mutation runs in its own copy. Per-test coverage uses CPython instruction positions, so import-time calculations, optimized expressions and work in child processes may lack attribution. Use a single pytest process with source positions enabled. The JSON evidence includes pytest collection, setup and assertion diagnostics. Scores describe the selected operators and scope for each engine.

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
npm install --save-dev /path/to/timeqx-blindspot-0.6.1.tgz
npm install --save-dev --save-exact vitest@4.1.12 @stryker-mutator/core@10.1.1 @stryker-mutator/vitest-runner@10.1.1
npx --no-install blindspot doctor
npx --no-install blindspot scan src/shipping.ts
```

| Command | What it records |
| --- | --- |
| `blindspot doctor` | Checks project layout, selected framework and installed tools. |
| `blindspot scan <file-or-folder>` | Runs the baseline twice, then tests mutations in the selected production code. |
| `blindspot scan [file-or-folder] --since <git-ref>` | Runs the same baseline and limits mutations to changed lines in the selected project or path. |
| `blindspot analyze --from <mutation.json>` | Imports a schema 1.0 mutation report, including its original source. Works without a matching checkout or installed test tools. |
| `blindspot note BS-001 --requirement "rule"` | Attaches a user-supplied behavior rule. `--unresolved` clears it. `--equivalent "reason"` records a review judgment. `--defer "reason"` postpones review until the next note. |
| `blindspot prompt BS-001` | Prints one finding, recorded source and attributed test excerpts for your assistant. `--requirement` also saves the supplied rule. |
| `blindspot draft BS-001` | Previews one OpenAI request. Sending the reviewed request saves an explanation, assumptions and any proposed test alongside the finding. |
| `blindspot inspect BS-001 --patch candidate.patch` | Checks the patch and reports its eligibility for automatic assertion attribution before verification. |
| `blindspot verify BS-001 --patch candidate.patch` | Compares the old and expanded suites against a previously observed local survivor. |

Finding IDs belong to one run. Review commands select the newest saved run, including imports. Pass `--run <run-id>` to choose a specific one. Scans and verifications accept `--budget <seconds>`, with a five-minute default per command. Exit code 0 indicates success, 1 an input or command error, and 2 an incomplete scan or a verification without automatic detection credit.

## Review with a coding assistant

The npm tarball includes the `blindspot-review` skill. To enable it for one project, copy `node_modules/@timeqx/blindspot/skills/blindspot-review` into `.agents/skills/blindspot-review`. Ask your assistant to use `$blindspot-review` with a saved `report.json` and finding ID. It can review an offline artifact, carry a supplied requirement into a local prompt, and read the verifier's recorded comparison. [Skill instructions](skills/blindspot-review/SKILL.md)

## Verify a patch to an existing test

From `examples/shipping`, run `node ../../dist/cli.js verify BS-001 --patch append-boundary.patch` after the example scan. This patch appends a uniquely named test to the original two-test file. Blindspot selects the new name, runs it alone, then runs all three tests and checks the failing assertion on the exact mutation. The original file stays in the checkout. [Example diff](examples/shipping/append-boundary.patch)

A candidate can add one `.test.*` or `.spec.*` file for JavaScript or TypeScript, or one `test_*.py` or `*_test.py` file for pytest. It can also insert lines into an existing test file. Unified diff hunks must match the scanned text and preserve all original test lines. A patch can also add or edit JSON data inside a `fixtures` or `__fixtures__` directory directly below `test`, `tests` or `__tests__`. Blindspot records the affected paths and runs the patched suite in fresh copies. A kill involving fixture changes or additions inside an existing test receives human review. The report identifies whether the candidate ran alone or the patched test file ran together.

## Review a branch before committing

From the package directory, compare your current checkout with the common ancestor of your branch and a local Git ref.

```sh
npx --no-install blindspot scan --since main
npx --no-install blindspot scan src --since HEAD
```

The first command includes changes committed on your branch, staged and unstaged edits, and new nonignored production JavaScript, TypeScript or Python files. The second limits the comparison to working-tree changes under `src`. Git and the comparison history must be available locally. Deleted lines and pure renames recognized by Git have no new-side lines to test. An untracked source file contributes all its lines.

The terminal, HTML and JSON reports record the merge base and the inclusive line ranges sent to the mutation engine. The Python adapter selects operator tokens in these ranges. Stryker selects expressions contained within each range. A multi-line expression that extends into unchanged lines can therefore be outside the scan. The mutation score applies to the selected ranges. If no eligible lines changed, the CLI exits successfully with `state: "no-changes"`, skips test execution, and reports an unavailable score. A survivor from a changed-line scan can go through the usual `prompt`, `draft` and `verify` commands.

## Review a pull request in GitHub Actions

The action puts the scan state, baseline, mutation score and up to five findings in the job summary. The workflow artifact contains the offline HTML and JSON reports, plus baseline and mutation evidence when available. These files can include project source, tests and failure messages.

For a project with Blindspot installed from the packed tarball above, save this workflow as `.github/workflows/blindspot.yml`. Make the tarball available to CI at the path recorded in your lockfile.

```yaml
name: Blindspot
on: pull_request
permissions:
  contents: read
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '26.13.1'
      - run: npm ci
      - uses: ./node_modules/@timeqx/blindspot
        with:
          scope: src
          since: ${{ github.event.pull_request.base.sha }}
          budget: '300'
```

Omit `since` to scan the whole selected path. For a package below the checkout root, run `npm ci` in that directory, point `uses` to its installed Blindspot directory and set the action's `working-directory` input to the package path. Once a commit containing `action.yml` is available on GitHub, you can instead use `timeqx/blindspot@<full-commit-sha>`. That form builds Blindspot from its own lockfile. The target package still needs its pinned Vitest and Stryker installations.

A completed scan succeeds at any score, including 0%. An empty diff succeeds with `no-changes`. A setup failure, stale checkout or interrupted scan fails the step, and the action uploads the current run's report when available. The action exposes `state`, `run-id` and `artifact-url` as step outputs. Use a GitHub-hosted runner with read-only repository access and keep secrets out of jobs that execute project code. [GitHub job summaries](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary) · [Artifact uploads](https://github.com/actions/upload-artifact)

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

Each run gets its own `.blindspot/<run-id>/` directory. `report.json` carries `schemaVersion: 1`, raw statuses, hashes, notes, candidate history, counts and the mutation score. The Stryker report or normalized Cosmic Ray evidence, runner JSON, commands, timing and captured log tails sit beside the report. Verification attempts have their own directories and retain the exact patch.

| Verification outcome | Interpretation |
| --- | --- |
| `detected` | Both comparisons matched the exact target and the candidate assertion and diagnostic were reproduced. |
| `needs-review` | The engine identified the candidate test. Inspect the patch and failure before crediting a behavioral assertion. |
| `ineffective` | The expanded suite still allowed the target to survive. |
| `conflict` | The candidate already fails an assertion on the original. Reconcile the expectation and implementation. |
| `stale` | Project inputs or execution identity changed. Start a new scan to compare this checkout. |
| `incomplete` / `inconclusive` | The budget, interruption, setup, target matching, stability or attribution prevented a conclusion. Read the attempt diagnostic. |

Automatic credit recognizes one direct `expect(exportedFunction(literals)).toBe(literal)` check in the JavaScript or TypeScript examples. For pytest it recognizes `assert public_function(literals) == literal` and identity checks against `True`, `False` or `None`. Other test styles can still produce named-test evidence for review. Findings at the same expression share a section in the HTML report, with their individual outcomes and attributed tests. `NoCoverage` findings carry test-selection guidance. Line coverage is unmeasured. The Stryker score includes timeouts in its numerator and remains unavailable with zero valid mutants. [Stryker metric definitions](https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/)

## Execution boundary

JavaScript and TypeScript execution uses Node 26.13.1, StrykerJS 10.1.1 and the matching Vitest or Jest runner plug-in. Run from a single npm package with local dependencies, deterministic Node tests and the package directory as the test root. Workspaces, linked package inputs, Browser Mode, multiple test projects and configured retries are outside this setup.

Blindspot copies project inputs into disposable directories. It shares the existing `node_modules` installation or Python interpreter environment. Snapshot hashes cover copied files, including manifests, configuration, source, tests and the lockfile. Exclusions include hidden files and directories, generated outputs, reports, dependencies, patches and private-key file extensions. Projects that require excluded inputs need a different setup. Source selection also excludes tests, declarations, config files and generated JavaScript and TypeScript.

Use trusted local projects and review patches before executing them. Tests and configuration can access the machine with your permissions. Blindspot removes its provider key from the environment it passes to project processes. Dependency identity uses npm lockfiles and tool versions for Node projects. Python snapshots include the interpreter path, version, installed distribution versions and project lockfiles. Changes inside installed modules, external services and environment variables beyond the recorded allowlist can affect reproducibility. Reports retain source, test code and local execution paths.

On timeout or cancellation, Blindspot closes its output streams and stops the process group or Windows process tree it launched. A helper that deliberately detaches into a separate process group can outlive the run.

Provider checks use simulated responses. Live model quality remains unmeasured. Selected-module trials and complete-project onboarding have separate results, including unsupported setups. [Evaluation](docs/evaluation.md)

## Development

```sh
npm ci
npm ci --prefix examples/shipping
npm test
npm run test:demo
npm run test:package
```

For Python, run `npm run test:python` in an environment with the pinned tools. `npm run test:python-envs` exercises setup in fresh venv, uv and Poetry projects.

The fast suite checks evidence parsing, patch boundaries, scoring, attribution and HTML escaping. The demo gate executes the CLI and both test engines, including the negative controls. The package gate checks the recorded evidence hashes and offline report links, then installs the tarball in a fresh project and exercises the review workflow. [Architecture](docs/architecture.md) · [Evaluation](docs/evaluation.md) · [Contributing](CONTRIBUTING.md)

StrykerJS runs JavaScript and TypeScript mutations with Vitest or Jest. For Python, Blindspot applies Cosmic Ray operators and runs pytest. Blindspot owns the review questions, snapshot matching, comparison controls and candidate attribution. [StrykerJS](https://stryker-mutator.io/docs/stryker-js/vitest-runner/) · [Vitest](https://vitest.dev/)
