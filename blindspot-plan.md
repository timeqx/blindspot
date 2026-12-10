# Blindspot — Product and implementation plan

**Working tagline:** Test the tests.  
**Prepared:** 7 December 2026  
**Implementation update:** v0.6.0 adds source-first test generation to the TypeScript CLI, candidate verifier, local reports, optional AI drafting, changed-line scanning, advisory GitHub Action and assistant skill. The plan below preserves the original proposal. For current commands and measured outcomes, see the [README](README.md) and [evaluation](docs/evaluation.md).

## 1. Recommendation

Build Blindspot as a local developer tool that helps people understand which behavior changes their tests miss, decide the intended behavior, and verify whether a proposed test adds detection.

Start with **TypeScript, Node-based Vitest unit tests, and StrykerJS as the mutation engine**. Ship a CLI, a readable local report, and a way to hand one finding to an existing coding assistant. Make verification of a new test the main engineering milestone. Add a built-in AI provider only after this deterministic workflow is reliable.

The intended user is a solo developer or junior engineer who uses an AI coding assistant, already has passing tests, and wants to review a small module before committing it. Initial examples should be straightforward business rules: eligibility boundaries, discounts, empty inputs, and error behavior. Browser tests, live services, and large monorepos would obscure the first product's value.

The central promise is:

> Blindspot shows the behavior changes your tests miss and records whether a new test detects them.

Keep two independent questions visible throughout the product:

1. **Detection:** Does this new test distinguish the original program from this particular mutation?
2. **Intent:** Is the expected result supported by an accepted requirement or example?

An execution result can answer the first question. A passing original implementation does not, by itself, answer the second.

## 2. Existing tools change the positioning

The original idea has substantial overlap with existing tools. This is a reason to choose a focused product experience and demonstrate its value, not to claim an invented technique.

| Existing work | Documented capability relevant to this plan | Consequence for Blindspot |
| --- | --- | --- |
| StrykerJS | Vitest integration, mutation execution, JSON reporting, file/range selection, and incremental runs. [S1–S3] | Reuse the engine and structured evidence. |
| Tautest | Changed-line mutation runs, readable reports, coding-agent prompts, report import, and verification against a selected survivor. [S4–S5] | Plain language plus a verified test loop is not a sufficient uniqueness claim. |
| mutmut | Python mutation testing with pytest, incremental work, and interactive review. [S6] | Python is a viable alternative, but supporting it immediately would create a second integration surface. |
| Meta ACH research | Mutation-guided LLM test generation is an established research direction. [S7] | Evaluate the workflow honestly rather than marketing the AI combination as new. |

These are documentation and source reviews, not hands-on certification of the tools.

**Differentiation hypothesis:** beginners can make better review decisions when a finding presents a concrete behavior question, the origin of the expected answer, and an explicit comparison between the old suite and the suite with a candidate test.

For example, ask “Should exactly 100 qualify for free shipping?” before proposing an assertion. If the product rule is unspecified, the useful outcome may be a recorded decision rather than an additional test.

Tautest already documents careful exact-target verification and warns that attribution to a mixed old/new test file does not establish the new test's contribution. Blindspot can make that comparison automatic in a narrow workflow, but this remains a product hypothesis, not a defensible claim of worldwide novelty. [S5]

Before spending weeks on integrations, compare five to ten representative findings with existing reports. Ask a small group of developers to explain the missed behavior, identify the needed decision, and propose a useful assertion. Record misunderstandings and setup friction. If the experience adds little, a report extension or an upstream contribution is a sensible outcome.

## 3. Why TypeScript first

TypeScript is a product fit for this proposed Node/Vitest audience. The CLI can consume the same ecosystem's configuration, test evidence, and packages without a second implementation language. Stryker has an official Vitest runner that uses the project's installed Vitest. [S1]

Python and pytest remain a sound alternative if early users are primarily building Python tools. mutmut already provides an engine there. [S6] Do not support both in v0.1.

A Rust orchestrator would still need the Node test ecosystem for this version. It would add packaging and process boundaries before there is evidence that orchestration is the performance bottleneck. Profile the working product before deciding to move a component to Rust.

### Proposed support boundary

| Area | v0.1 proposal |
| --- | --- |
| Source language | TypeScript |
| Test environment | Vitest in Node mode; deterministic unit tests |
| Project shape | One package with locally installed dependencies |
| Package workflow | npm first; add other workflows only after validation |
| Scan scope | Explicit source file or small folder |
| Initial dependency matrix | One pinned, tested Node/Vitest/Stryker combination |
| Platforms | Windows and Linux as release gates; state macOS status accurately until tested |
| Reports | Terminal summary, versioned JSON, and one static HTML report |
| AI | Exported context for an existing assistant; no API key needed for core use |
| Test proposals | One new standalone Vitest test file per proposal |
| Verification targets | Originally `Survived` mutations; `NoCoverage` findings remain diagnostic in v0.1 |

Do not infer compatibility from a broad peer dependency range. The implementation spike must validate the actual versions and project layout. The reviewed Vitest runner documentation excludes Browser Mode, reinforcing the narrow Node-only starting point. [S1]

## 4. The first user experience

The first successful session should answer: “Which behavior should I check next, and did my new test add protection?”

### Proposed commands

These commands are interface sketches, not instructions to install an existing package:

```bash
blindspot doctor
blindspot scan src/shipping.ts
blindspot analyze --from reports/mutation/mutation.json
blindspot prompt BS-001 --requirement "A subtotal of exactly 100 qualifies."
blindspot verify BS-001 --patch candidate.patch
```

`doctor` checks the supported environment. `scan` runs the baseline and selected mutation scope. `analyze` is a report-only entry point that does not evaluate project configuration or execute tests. `prompt` packages one finding and an explicit behavior note for the user's assistant. `verify` evaluates a candidate in disposable workspaces and produces evidence.

The report-only path should remain useful without a matching checkout. Execution or verification requires a matching source snapshot and supported environment; importing a report must not silently grant those capabilities.

### Concrete example

Suppose the written requirement says, “Orders with a subtotal of at least 100 qualify for free shipping.”

```ts
export function qualifiesForFreeShipping(subtotal: number): boolean {
  return subtotal >= 100;
}
```

The existing tests check 80 and 120. A mutation changes `>=` to `>`. Both existing examples still produce the same answers. Blindspot should report:

> Changing the comparison to exclude exactly 100 was not detected by the selected tests. The behavior note says 100 should qualify. Add an assertion for that boundary.

The proposed test is:

```ts
it('includes a subtotal of exactly 100', () => {
  expect(qualifiesForFreeShipping(100)).toBe(true);
});
```

Verification should preserve this comparison:

| Program | Existing suite | Existing suite plus candidate |
| --- | --- | --- |
| Original `subtotal >= 100` | Pass | Pass |
| Target mutation `subtotal > 100` | Pass | Fail in the new boundary test |

These are expected outcomes for the illustrative example, not measured project results. In the product, each cell must come from execution, and its source snapshot must be recorded.

The precise claim is “The candidate detects this mutation.” Separately display the requirement supporting the expected answer. If the candidate fails on the original, preserve the discrepancy; it may reveal a production bug or a mistaken requirement. Do not rewrite its expectation merely to make the original pass.

### Finding card

Each card should show:

- A short behavior question and the actual source location.
- Original and replacement expressions, with the raw mutation outcome.
- Tests that covered or killed the mutation, when the engine supplied them.
- A requirement note, source reference, or a visible “behavior needs a decision” state.
- A proposed example input, labeled as proposed until executed.
- A review action: draft a test, record a reason to defer, or investigate setup.
- Verification evidence and the exact new test when available.

Group related mutations for navigation while keeping individual raw outcomes accessible. Do not count five mutations at one expression as five proven defects. Avoid severity claims based only on a filename such as `auth.ts`.

## 5. Scope and release sequence

### v0.0: prove the mechanism

Use one tiny fixture with a known boundary survivor. Establish baseline execution, a Stryker JSON report, exact-target matching in a fresh focused rerun, and attribution to a new test. Use plain output; do not build a dashboard first.

### v0.1: useful public CLI

| Capability | Minimum acceptance condition |
| --- | --- |
| Environment checks | Unsupported setups produce a specific explanation before a misleading scan. |
| Baseline checks | Broken, empty, or visibly unstable baselines cannot produce a success report. |
| Focused scan | Explicit production-file scope; tests and generated files excluded. |
| Evidence report | Every finding traces to raw report data and a source snapshot. |
| Behavior review | A user can attach the intended rule or mark it unresolved. |
| Assistant handoff | A compact prompt includes the mutation, relevant source/tests, intended rule, and constraints. |
| Candidate verification | A new test is checked against the original and the same target mutation, including the old-suite control. |
| Local output | Terminal, JSON, and a static report are usable without an account. |
| Bounded execution | Cancellation and time-budget exhaustion are explicit incomplete outcomes. |
| Reproducible demo | A documented example includes both a successful test and rejected candidates. |

The first explanatory templates can focus on boundary comparisons, logical conditions, arithmetic, and removed behavior. Keep other supported engine outcomes visible with a generic explanation; do not silently hide them from the report or alter the denominator.

### v0.2: optional AI assistance

Add one provider adapter for drafting explanations and candidate tests. Keep the deterministic path available. Permit a local model only when its integration is actually supported; do not advertise generic compatibility without testing it.

### Later, in response to evidence

Add changed-line scanning, advisory CI summaries, an agent skill reading the JSON contract, richer candidate patches, and eventually a second ecosystem. A hosted app, arbitrary repository uploads, automatic pull requests, an editor extension, automatic equivalence decisions, and autonomous production-code changes are outside the first release.

## 6. Architecture

Use one TypeScript package with internal modules. A monorepo and many published packages are unnecessary at this stage.

| Module | Responsibility |
| --- | --- |
| Preflight | Resolve the package, inspect installed versions, validate selection, and run baseline checks. |
| Stryker adapter | Generate explicit configuration, launch the engine, enforce the run budget, and collect structured output. |
| Evidence model | Validate reports, preserve raw statuses, track provenance, and identify mutations. |
| Review layer | Build readable cards, behavior notes, and deterministic assistant prompts. |
| Verification runner | Create baseline/candidate workspaces, apply a restricted test patch, run controls, and attribute outcomes. |
| Renderer | Produce terminal, JSON, and static HTML views from the same evidence. |
| Optional AI adapter | Consume selected context and propose structured text or a test patch; never determine execution results. |

Stryker documents file and line-range selection, JSON reporting, temporary source copies, concurrency controls, and timeouts. Start with those public interfaces instead of parsing terminal messages or depending on internal engine state. [S2]

The mutation-report schema supplies source, locations, mutation identity, statuses, and optional test attribution. Treat optional fields as optional: missing replacement text or killing-test details should reduce available capabilities, not be guessed. [S8]

### Exact replay is an implementation gate

The reviewed public docs do not establish a stable command for replaying a persisted mutant ID directly. The documented mechanism is a focused fresh mutation run. A selected source range can yield several mutants. [S2–S3]

Match the target with a fingerprint built from source hash, relative file path, location, operator, and replacement. Keep the original report ID for traceability but do not treat it as stable across runs. Refuse verification if the source is stale, the target cannot be matched, or the required evidence is missing.

Use fresh execution for verification. Incremental results can be useful later for scans, but Stryker documents limitations around changes to other files, dependencies, and environment. [S3]

### Evidence record

Version the Blindspot JSON schema. Retain:

- Source snapshot and source/test file hashes.
- Lockfile, configuration, and relevant non-secret environment settings or an explicit statement of what was not captured.
- Tool versions, effective commands, selected scope, exclusions, and time budget.
- Raw report hash and location, target fingerprint, and engine status.
- Requirement text and its provenance: user decision, supplied specification, or unconfirmed inference.
- Candidate patch hash and intended test destination.
- Baseline, mutant-control, candidate, and attribution results.
- Completion state, diagnostics, and any manual disposition with its reason.

Do not store secrets to create an environment fingerprint. Record only allowlisted non-secret values, and state reproducibility limits rather than claiming to capture everything.

## 7. Verification contract

Restrict the first release to a patch adding one standalone test file. Freeze the old source and tests before introducing it. This makes the comparison easier to explain and avoids confusing a new assertion with old tests in the same file.

For v0.1, verify targets originally classified as `Survived`. Keep `NoCoverage` findings in the report with test-selection and instrumentation guidance. An uncovered mutant may be classified without executing a test run, so its old control must never be presented as an observed mutant pass. Broader uncovered-target verification can follow with its own evidence contract.

A proposal earns a verified detection result only if:

1. The frozen source, old tests, configuration, and dependency identity match the analyzed run.
2. The patch only adds the supported candidate test file; it does not modify production source, old assertions, runner configuration, or dependencies.
3. The old suite passes on the original, and the fresh target-control run still allows the target to survive.
4. The candidate and the expanded original suite pass.
5. A fresh run reproduces the exact target mutation and the new candidate test fails.
6. The failure is attributable to the candidate's behavioral check, with diagnostics sufficient to review the reason.
7. The outcome is not merely a setup failure, compiler error, runner crash, timeout, missing test selection, or unstable result.

If the engine adapter only establishes that a named test failed but cannot identify the assertion reason, report that narrower fact and require failure review. Do not label unavailable attribution as observed. The technical spike should establish the precise evidence available before promising stronger automation.

Candidates should assert public behavior. A test that inspects mutation IDs, source text, or the mutation runner's environment does not demonstrate the intended product behavior. Expose the patch for review rather than treating arbitrary generated test code as trustworthy.

Repeat the focused controls to screen for obvious instability. Repeated passing runs are useful evidence, not a proof that a test can never be flaky. If the old control unexpectedly kills the target, classify the comparison as inconclusive or stale instead of crediting the candidate.

Verification affects the selected target only. A report-wide improvement requires a fresh comparable scan using the same scope, operators, configuration, and relevant environment. Do not turn one targeted success into a new project-wide score.

## 8. Honest statuses and metrics

| Raw outcome or review state | User-facing interpretation |
| --- | --- |
| Killed | Executed tests detected this change; inspect attribution before crediting a candidate. |
| Survived | Executed tests did not detect this change; investigate whether the difference matters. |
| NoCoverage | The engine recorded no coverage; verify test selection and instrumentation before concluding a test is absent. |
| Timeout | The mutation did not finish within its limit; show separately from an assertion failure. |
| CompileError / RuntimeError | Execution did not establish the desired comparison. |
| Ignored / Pending | Excluded or unfinished; disclose why and do not imply full analysis. |
| Suspected equivalent | A reviewer believes the change has no relevant observable difference; preserve the reason and raw result. |
| Unstable / interrupted | Inconclusive or incomplete. |

Stryker's native score counts killed mutants and timeouts as detected, and includes survived and uncovered mutants in the valid denominator. Errors, ignored items, and pending items are excluded. Preserve that score and definition rather than silently presenting an assertion-only reinterpretation. [S9]

`native_score = 100 × (Killed + Timeout) / (Killed + Timeout + Survived + NoCoverage)`

If the denominator is zero, display unavailable. Show incomplete-run status prominently even if a partial numeric score can be computed. A run with no applicable mutations is not 100% success.

Equivalent mutations can survive without an observable difference, so no tool should describe every survivor as a proven production bug. Keep manual dispositions separate from raw engine statistics. [S10]

### Revising the original dashboard idea

The original “48/48 passing, 96% coverage, 7 undetected mutations” presentation works as an explicitly illustrative design. For a real report, show where each number came from:

- Baseline test count: the actual selected suite and run.
- Code coverage: a separately collected or supplied report for the matching snapshot; otherwise “not measured.” The Stryker Vitest runner disables ordinary coverage reporting while using its own mutation coverage mechanism. [S1]
- Undetected changes: separate survivors and no-coverage outcomes.
- Run scope: selected files, mutation operators, exclusions, and completion.
- Candidate results: how many were proposed, checked, and shown to add detection.

Prefer “Boundary behavior not distinguished” to “Authentication vulnerability found” unless independent evidence supports the stronger claim. Prioritization can use user-marked important paths and clear behavior categories; do not invent a severity score from filenames.

## 9. The role of AI

AI can draft an explanation, suggest a distinguishing input, turn an accepted behavior rule into a test, and summarize a failure. It cannot authoritatively decide whether tests passed, the target was killed, or the business rule is correct.

For the first release, export a prompt that the user can give to their existing assistant. Include only one finding, necessary source and tests, relevant imports, the stated rule, and output constraints. Ask for a small test-only proposal and require the assistant to expose assumptions.

When direct model calls are added, make them opt-in. Show the selected payload before transmission and store provider keys in the user's environment. Exclude unrelated files and secret-bearing configuration. Local scanning remains local; an enabled remote provider receives the explicitly selected context.

Use structured model output, bounded attempts, and token/cost limits. A model response starts as a proposal. Its claim of success never changes the evidence status. The same model may propose a test, but execution supplies detection evidence and the accepted requirement supplies the expected behavior.

## 10. Execution, usability, and performance

Use temporary source copies and explicitly disable in-place mutation. Stryker's source-copy mechanism protects against accidental mutation of original source; it is not operating-system isolation for arbitrary test code. This MVP runs trusted local projects. Tests can still access the machine or network, which is why a public repository-execution service is a separate engineering project. [S2]

Give each run unique output and temporary paths. Preserve the user's current files and uncommitted work. Never restore the user's working tree from an old snapshot. If files change during a run, retain the old evidence with its snapshot and mark it stale for the current checkout.

Start scans with explicit small scopes. Use engine test selection, capped concurrency, and a configurable total run budget. A five-minute starting budget is a product default to evaluate, not a performance promise. If the engine cannot retain reliable partial evidence on interruption, report the run as incomplete without fabricating partial findings.

No database or web server is required. The static report should work locally and escape source code, diagnostics, and model output before rendering. Provide useful terminal output for developers who never open the HTML.

## 11. Development milestones

These are planning estimates for focused work, not delivery commitments. Integration issues and real-project compatibility may dominate the schedule.

| Milestone | Suggested effort | Exit condition |
| --- | --- | --- |
| Product comparison and fixture | 1–2 days | A written behavior rule, weak tests, and an explicit product hypothesis. |
| Engine and verification spike | 2–4 days | Known survivor matched in a fresh rerun; a new test credited with reviewable failure evidence. |
| Usable CLI and result model | 3–5 days | Baselines, report import, targeted scans, raw statuses, cancellation, and stale-source handling. |
| Review report and assistant handoff | 2–4 days | A user can understand one finding, record intent, and export a constrained prompt. |
| Verification hardening | 3–5 days | Restricted test proposals, fresh controls, negative cases, and repeatability behavior work. |
| External trials and release | 3–5 days | Documented trials on three independent compatible projects and feedback from initial users. |

This suggests roughly three to five focused weeks, with more calendar time if built alongside a job. Optional direct AI integration and additional runners should follow the public core rather than delay it.

The first issue should be: **“Demonstrate one mutation that the old suite misses and a new boundary test detects, with preserved source and reproducible evidence.”**

## 12. Acceptance and evaluation

Build a deliberately small fixture corpus with written expected behavior. Include a boundary case, a calculation, an empty input, an error path, and a harmless equivalent change. Keep generated mutants separate from independently seeded defects so claims about detecting mutations are not confused with claims about finding real bugs.

| Control | Required product outcome |
| --- | --- |
| Useful candidate | Original passes; old mutant control survives; target fails in the new test. |
| Candidate asserting the wrong value | Original fails; no verified detection label. |
| Passing but ineffective candidate | Mutant survives; proposal remains unverified. |
| Another test kills the target | Candidate receives no unsupported credit. |
| Test fails during import or setup | Execution problem or inconclusive attribution. |
| Timeout or invalid mutation | Raw outcome preserved; no clean assertion success claim. |
| Equivalent mutation | Human review supported; no invented bug. |
| Changed source, old tests, or configuration | Stale evidence requires a new run. |
| Cancellation or budget exhaustion | Visible incomplete outcome; worker cleanup and original-file integrity. |
| Incomplete attribution or malformed report | A specific diagnostic, with reduced capabilities. |

Run the release gates on Windows and Linux. Tests should cover the behavior that can create false assurance, not merely mirror helper implementations.

For early product validation, recruit around five developers who are unfamiliar with mutation testing and try three independent compatible repositories. Publish the sample size and limitations. Useful measures are onboarding completion, ability to explain a finding, requirement decisions made, verified new-test contributions, misleading interpretations, and elapsed time on documented hardware. Do not treat this small pilot as representative market proof.

For comparisons against existing reports, counterbalance task order and avoid showing the same finding twice in a way that rewards familiarity. Keep the same underlying mutants and tasks. Record failures and unsupported setups alongside successful examples.

## 13. GitHub and portfolio deliverables

Proposed repository contents:

| Area | What belongs there |
| --- | --- |
| README | One-sentence promise, actual recorded demo, quickstart, supported matrix, limitations, and explicit engine attribution. |
| Source | CLI, adapter, evidence model, review, verifier, and renderer. |
| Examples | A small runnable project with written behavior and before/after tests. |
| Fixtures | Positive and negative controls for verification and reporting. |
| Architecture notes | Why the engine is reused, what verification establishes, and what remains uncertain. |
| Evaluation notes | Reproduction commands, environment, raw evidence, and failed attempts. |
| Contribution material | License selection, contribution instructions, issue templates, and a security contact/process. |
| CI | Compatibility fixtures and integrity checks; later, advisory user-project reports. |

When adding a user-project GitHub Action, begin with a job summary and artifact in advisory mode. Report execution errors distinctly from a low mutation score. Keep code-running jobs free of privileged credentials; do not execute untrusted pull-request code under a privileged trigger. Automatic comments and automatic changes are separate future features.

For employers, emphasize engineering decisions that are demonstrable: reliable subprocess handling, structured evidence, versioned interfaces, compatibility boundaries, a careful verification model, and reproducible evaluation. Reusing Stryker is sensible engineering; clearly credit what it does and identify Blindspot's own work.

The strongest eventual portfolio statement is specific and measured: “Built an open-source TypeScript tool that explains surviving mutations and verifies a new test's contribution against an unchanged baseline; evaluated it on a documented project corpus.” Add numbers only after measuring them.

## 14. Recommended next step

Begin with the boundary fixture and the verification spike. Defer branding polish, a hosted dashboard, and model-provider integration until that result is reproducible. If the review prototype helps beginners make better decisions than existing reports, carry it into the focused v0.1 described above.

## Sources

Primary sources inspected on 7 December 2026. Default-branch documentation can change; pin versions and retain source/report hashes in implementation work.

- **S1 — StrykerJS Vitest runner:** https://stryker-mutator.io/docs/stryker-js/vitest-runner/
- **S2 — StrykerJS configuration:** https://stryker-mutator.io/docs/stryker-js/configuration/
- **S3 — StrykerJS incremental mode:** https://stryker-mutator.io/docs/stryker-js/incremental/
- **S4 — Tautest repository and README:** https://github.com/canblmz1/tautest
- **S5 — Tautest report review and verification:** https://github.com/canblmz1/tautest/blob/main/docs/STRYKER_REVIEW.md
- **S6 — mutmut documentation:** https://mutmut.readthedocs.io/en/latest/
- **S7 — Mutation-Guided LLM-based Test Generation at Meta:** https://arxiv.org/abs/2501.12862
- **S8 — Mutation Testing Elements report schema:** https://github.com/stryker-mutator/mutation-testing-elements/blob/master/packages/report-schema/src/mutation-testing-report-schema.json
- **S9 — Stryker mutant states and metrics:** https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/
- **S10 — Stryker equivalent mutants:** https://stryker-mutator.io/docs/mutation-testing-elements/equivalent-mutants/
