import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertionReason, assertionTemplateFor, classifyKill, directCheck, matcherReason, parsePatch } from './candidate.js';
import { changedScope } from './changes.js';
import { check, hash, parseReport, question, type Finding } from './evidence.js';
import { clean, safePath, scratch, selectScope, snapshot, type Snapshot } from './project.js';
import { atom, history, render, start, terminal, unique, type Attempt, type Note, type Round, type Run } from './report.js';
import { Budget, Interrupted, sameTests } from './core/execution.js';
import { discoverAdapter } from './core/adapter.js';

const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
class Stale extends Error {}
function current(old: Snapshot, now: Snapshot) {
  if (!equal(old, now)) throw new Stale('Project inputs, installed dependency identity or environment changed. Start a fresh scan.');
}
function checkCheckout(root: string, old: Snapshot, budget: Budget) {
  try { current(old, snapshot(root, undefined, budget.check)); }
  catch (e) {
    if (e instanceof Interrupted || e instanceof Stale) throw e;
    throw new Stale('The recorded checkout no longer passes preflight. ' + message(e));
  }
}
function saveReport(dir: string, run: Run) {
  atom(path.join(dir, 'scan.json'), JSON.stringify(run, null, 2));
  render(dir, run);
}
export function printRun(dir: string, run: Run) {
  console.log(terminal(run) + '\nReport: ' + path.join(dir, 'index.html'));
}
export async function scan(root: string, selected: string, seconds: number, since?: string) {
  const { dir, run } = start(root, 'scan');
  const budget = new Budget(seconds);
  const began = Date.now();
  let work: string | undefined;
  run.budgetSeconds = seconds; run.scope = [selected];
  try {
    // Validate the installed environment before linking its modules into scratch.
    const adapter = discoverAdapter(root);
    const { suite, mutate, preflight, framework } = adapter;
    run.adapter = { id: adapter.id, framework, capabilities: adapter.capabilities };
    const original = run.snapshot = snapshot(root, undefined, budget.check);
    work = scratch(root);
    current(original, snapshot(root, work, budget.check));
    let patterns: string[];
    if (since) {
      run.changes = await changedScope(root, work, original.files, selected, since, budget, adapter.productionFile);
      run.scope = [...new Set(run.changes.ranges.map(r => r.file))];
      patterns = run.changes.ranges.map(r => `${r.file}:${r.start}-${r.end}`);
      if (!patterns.length) {
        checkCheckout(root, original, budget);
        run.state = 'no-changes';
        run.diagnostics.push('No added or modified production source lines in scope. Baseline and mutation execution skipped.');
        return { dir, run, success: true };
      }
    } else {
      run.scope = selectScope(root, selected, original.files, adapter.productionFile);
      patterns = run.scope;
    }
    await preflight(work, dir, budget);
    run.baseline = await suite(work, dir, budget, 'baseline');
    check(run.baseline.pass, 'Baseline is failing or empty. See baseline.' + framework + '.json.');
    run.baselineRepeat = await suite(work, dir, budget, 'baseline-repeat');
    check(run.baselineRepeat.pass && sameTests(run.baseline.passed, run.baselineRepeat.passed), 'Baseline changed on repetition.');
    current(original, snapshot(work, undefined, budget.check));
    const report = await mutate(work, dir, budget, 'scan', patterns, run.baselineRepeat);
    const rawFile = adapter.id === 'python' ? 'scan.cosmic-ray.json' : 'scan.stryker.json';
    run.raw = { file: rawFile, sha256: hash(readFileSync(path.join(dir, rawFile))) };
    for (const [file, source] of Object.entries(report.sources)) {
      check(run.scope.includes(file) && hash(source) === original.files[file], 'Engine source does not match selected snapshot: ' + file);
    }
    if (run.changes) {
      const { ranges } = run.changes;
      check(report.findings.every(f => ranges.some(r => r.file === f.file && r.start <= f.start.line &&
        f.end.line - Number(f.end.column === 1 && f.end.line > f.start.line) <= r.end)), 'Engine reported a mutation outside the selected changed lines.');
    }
    run.findings = report.findings;
    check(!run.findings.some(f => f.status === 'Pending'), 'Engine returned pending mutations.');
    current(original, snapshot(work, undefined, budget.check));
    checkCheckout(root, original, budget);
    run.state = 'complete';
  } catch (e) {
    run.state = e instanceof Stale ? 'stale' : 'incomplete';
    run.diagnostics.push(message(e));
  } finally {
    budget.close(); if (work) clean(work);
    run.elapsedMs = Date.now() - began; saveReport(dir, run);
  }
  return { dir, run, success: run.state === 'complete' };
}
export function analyze(root: string, file: string) {
  const bytes = readFileSync(file);
  const input = JSON.parse(bytes.toString('utf8'));
  const parsed = parseReport(input);
  const { dir, run } = start(root, 'import');
  if (input.engine === 'cosmic-ray') run.adapter = { id: 'python', framework: 'pytest', capabilities: [] };
  run.findings = parsed.findings; run.scope = Object.keys(parsed.sources);
  run.state = parsed.findings.some(f => f.status === 'Pending') ? 'incomplete' : 'imported';
  run.diagnostics = ['Imported engine evidence. Baseline, checkout identity and overall run completion are unconfirmed.'];
  run.raw = { file: run.adapter?.id === 'python' ? 'import.cosmic-ray.json' : 'import.stryker.json', sha256: hash(bytes) };
  writeFileSync(path.join(dir, run.raw.file), bytes);
  saveReport(dir, run);
  printRun(dir, run);
}
export function find(run: Run, id: string) {
  const f = run.findings.find(f => f.id === id);
  check(f, 'Unknown finding in run ' + run.id + ': ' + id);
  return f;
}
function raw(dir: string, run: Run) {
  check(run.raw && /^(scan|import)\.(stryker|cosmic-ray)\.json$/.test(run.raw.file), 'Missing recorded engine report.');
  const bytes = readFileSync(path.join(dir, run.raw.file));
  check(hash(bytes) === run.raw.sha256, 'Saved engine report hash has changed.');
  return parseReport(JSON.parse(bytes.toString('utf8')));
}
export function note(dir: string, run: Run, f: Finding, rule?: string, equivalent?: string, deferred?: string) {
  const last = history(dir).notes.filter(n => n.finding === f.id).at(-1);
  if (rule === undefined && equivalent === undefined && deferred === undefined) return last;
  const entry: Note = { finding: f.id, id: unique(), requirement: rule ?? last?.requirement, equivalent: equivalent ?? last?.equivalent, deferred };
  atom(path.join(dir, 'note-' + entry.id + '.json'), JSON.stringify(entry, null, 2));
  render(dir, run);
  return entry;
}
export function reviewContext(dir: string, run: Run, f: Finding) {
  const data = raw(dir, run);
  const lines = data.sources[f.file].split(/\r?\n/);
  const first = Math.max(0, f.start.line - 7);
  const context = [...lines.slice(0, first).filter(l => /^\s*import\b/.test(l)).slice(0, 8),
    ...lines.slice(first, f.end.line + 6)].join('\n').slice(0, 5000);
  const files = [...new Set([...f.coveredBy, ...f.killedBy].map(t => t.file))];
  return { source: context, recordedTestFiles: Object.keys(data.testSources),
    tests: files.slice(0,3).map(file => ({ file, source: data.testSources[file]?.slice(0,3000) })) };
}
export function prompt(dir: string, run: Run, f: Finding, entry?: Note) {
  const context = reviewContext(dir, run, f);
  const guidance = [];
  if (run.origin === 'import') guidance.push('This report was imported. Verification requires a completed local scan of the matching checkout.');
  else if (run.state !== 'complete') guidance.push('Complete a fresh local scan before verifying a candidate.');
  if (f.status === 'NoCoverage') guidance.push('Inspect test selection and coverage for this line, then scan again.');
  else if (f.status !== 'Survived' || !f.fingerprint) guidance.push('Explain the recorded outcome and missing evidence. Verification needs an executed survivor with a replacement.');
  else if (run.origin === 'scan' && run.state === 'complete') guidance.push('State assumptions. Preserve existing tests, production code and configuration. Propose a test-only unified diff when the rule is known.', assertionTemplateFor(run.adapter?.framework),
    'Review the patch, then run blindspot verify ' + f.id + ' --run ' + run.id + ' --patch candidate.patch.');
  return [`Review ${f.id} (${f.file}:${f.start.line}). ${question(f)}`,
    `Engine outcome: ${f.status}. Original: ${f.original}. Replacement: ${f.replacement ?? '(unavailable)'}.`,
    `Expected behavior (user-supplied): ${entry?.requirement || 'Unresolved. Ask for the intended rule before writing an assertion.'}`,
    'Recorded source excerpt:\n' + context.source,
    ...context.tests.map(t => `Recorded tests in ${t.file}:\n${t.source ?? '(source unavailable)'}`),
    ...(!context.tests.length ? ['The report supplies no test attribution for this finding.'] : []),
    ...guidance].join('\n\n');
}
function match(report: { findings: Finding[] }, f: Finding) {
  const matches = report.findings.filter(m => m.fingerprint === f.fingerprint);
  check(matches.length === 1, 'Fresh engine report did not uniquely reproduce the target fingerprint.');
  return matches[0];
}
const outcomes: Record<string, string> = {
  detected: 'The new public-behavior assertion detected this target in both comparisons.',
  ineffective: 'The expanded suite still missed this target.',
  'needs-review': 'The engine attributed the target failure to a test in the patched file. Review the patch and diagnostic to identify the cause.',
  conflict: 'The candidate assertion fails on the original implementation. Review the requirement and expected value.',
  inconclusive: 'The execution or test attribution did not establish a candidate contribution.'
};
function readCandidate(root: string, bytes: Buffer, run: Run) {
  const scanned = run.snapshot;
  return parsePatch(bytes.toString('utf8'), file => {
    if (!scanned || !Object.hasOwn(scanned.files, file)) return undefined;
    const source = readFileSync(path.join(root, file));
    if (hash(source) !== scanned.files[file]) throw new Stale('Candidate input changed since the scan: ' + file);
    return source.toString('utf8');
  }, run.adapter?.framework);
}
export function inspect(root: string, run: Run, finding: Finding, patch: string) {
  const candidate = readCandidate(root, readFileSync(patch), run);
  const eligible = directCheck(candidate, finding);
  const local = run.origin === 'scan' && run.state === 'complete' && finding.status === 'Survived' && finding.fingerprint;
  return [candidate.target, eligible ? 'Eligible assertion shape at line ' + eligible.line + '.' : 'Assertion attribution requires human review.',
    local ? 'Detection requires repeated verification against the matching checkout.' : 'Verification requires a completed local scan and an originally Survived target with a recorded replacement.'].join('\n');
}
export async function verify(root: string, dir: string, run: Run, selected: Finding, patchFile: string, seconds: number) {
  check(run.origin === 'scan' && run.state === 'complete' && run.snapshot, 'Verification requires a completed local scan. Imported reports support review and prompts.');
  check(selected.status === 'Survived' && selected.fingerprint, 'Verification requires an originally Survived mutation with a recorded replacement.');
  const scanned = run.snapshot;
  const matches = raw(dir, run).findings.filter(item => item.fingerprint === selected.fingerprint);
  const [f] = matches;
  check(matches.length === 1 && f.status === 'Survived' && f.id === selected.id, 'Original target is ambiguous or missing.');
  check(safePath(f.file) && scanned.files[f.file] === f.sourceHash && run.scope.includes(f.file), 'Target falls outside the recorded production scope.');
  const bytes = readFileSync(patchFile);
  const id = unique(), out = path.join(dir, 'verify-' + id);
  mkdirSync(out);
  writeFileSync(path.join(out, 'candidate.patch'), bytes);
  const attempt: Attempt = { id, finding: f.id, status: 'inconclusive', message: '', fingerprint: f.fingerprint,
    intent: history(dir).notes.filter(n => n.finding === f.id).at(-1), budgetSeconds: seconds, patchHash: hash(bytes), rounds: [] };
  const began = Date.now(), budget = new Budget(seconds);
  try {
    checkCheckout(root, scanned, budget);
    const { suite, mutate, replay } = discoverAdapter(root);
    const candidate = readCandidate(root, bytes, run);
    attempt.target = candidate.target;
    attempt.files = candidate.files.map(file => file.target);
    const oldTests = run.baseline!.passed;
    const oldNames = new Set(oldTests.filter(t => t.file === candidate.target).map(t => t.name));
    const direct = directCheck(candidate, f);
    const nameFilter = candidate.original !== undefined ? direct?.name : undefined;
    check(!nameFilter || !oldNames.has(nameFilter), 'The appended test needs a unique name in its file.');
    const focus = [`${f.file}:${f.start.line}-${f.end.line}`];
    const compare = async (r: Round, label: string, expanded: boolean) => {
      const work = scratch(root);
      try {
        current(scanned, snapshot(root, work, budget.check));
        if (expanded) {
          for (const file of candidate.files) {
            const dest = path.join(work, file.target);
            mkdirSync(path.dirname(dest), { recursive: true });
            writeFileSync(dest, file.content, { flag: file.original === undefined ? 'wx' : 'w' });
          }
        }
        const frozen = snapshot(work, undefined, budget.check);
        if (expanded) {
          r.candidateScope = candidate.original !== undefined && !nameFilter ? 'patched-file' : 'candidate';
          r.candidateOriginal = await suite(work, out, budget, label + '-candidate', candidate.target, nameFilter);
          if (!r.candidateOriginal.pass) {
            const { failed, errors } = r.candidateOriginal;
            const conflict = direct && !errors.length && failed.length === 1 && failed[0].name === direct.name &&
              failed[0].file === candidate.target && failed[0].messages.some(m => assertionReason(work, candidate.target, direct.line, m));
            return conflict ? 'conflict' : 'inconclusive';
          }
          const passed = r.candidateOriginal.passed;
          check(passed.every(t => t.file === candidate.target) && new Set(passed.map(t => t.name)).size === passed.length &&
            (!nameFilter || (passed.length === 1 && passed[0].name === nameFilter)), 'Candidate test selection was ambiguous.');
        }
        const baseline = await suite(work, out, budget, label + '-original');
        if (expanded) r.expandedOriginal = baseline; else r.oldOriginal = baseline;
        const added = r.candidateOriginal?.passed.filter(t => !oldNames.has(t.name)) ?? [];
        const expected = [...oldTests, ...added];
        check(baseline.pass && sameTests(baseline.passed, expected), 'Original suite failed or selected tests changed.');
        current(frozen, snapshot(work, undefined, budget.check));
        const target = match(await mutate(work, out, budget, label + '-mutant', focus, baseline), f);
        current(frozen, snapshot(work, undefined, budget.check));
        if (expanded) {
          r.expandedMutant = target;
          const candidates = added.length ? added : r.candidateOriginal!.passed;
          const status = classifyKill(target, candidate.target, candidates.map(t => t.name), direct);
          if (status !== 'detected' || !direct) return status;
          // Reproduce the failure to locate the assertion's own stack frame.
          const file = path.join(work, f.file);
          writeFileSync(file, replay(readFileSync(file, 'utf8'), target));
          r.replay = await suite(work, out, budget, label + '-assertion-replay');
          const [failure] = r.replay.failed;
          return r.replay.failed.length === 1 && !r.replay.errors.length && sameTests(r.replay.passed, run.baseline!.passed) &&
            failure.file === candidate.target && failure.name === target.killedBy[0].name &&
            assertionReason(work, candidate.target, direct.line, failure.messages[0]) === matcherReason(target.reason) ? 'detected' : 'needs-review';
        }
        r.oldMutant = target;
        check(target.status === 'Survived' && (target.testsCompleted ?? 0) > 0, 'Old-suite control did not reproduce an executed survivor.');
        return 'survived';
      } finally { clean(work); }
    };
    let first = '';
    for (let i = 1; i <= 2; i++) {
      const r: Round = {}; attempt.rounds.push(r);
      await compare(r, 'r' + i + '-old', false);
      const status = await compare(r, 'r' + i + '-expanded', true);
      if (i === 1) first = status;
      if (status === 'conflict' || status === 'inconclusive') { first = status; break; }
      check(status === first, 'Repeated comparisons disagreed.');
      if (i === 2 && status !== 'ineffective') {
        const prior = attempt.rounds[0].expandedMutant!;
        const next = r.expandedMutant!;
        check(equal(prior.killedBy, next.killedBy) && (matcherReason(prior.reason) ?? prior.reason) === (matcherReason(next.reason) ?? next.reason),
          'Failure attribution changed on repetition.');
      }
    }
    checkCheckout(root, scanned, budget);
    attempt.status = first; attempt.message = outcomes[first];
  } catch (e) {
    attempt.status = e instanceof Stale ? 'stale' : e instanceof Interrupted ? 'incomplete' : 'inconclusive';
    attempt.message = message(e);
  } finally {
    budget.close(); attempt.elapsedMs = Date.now() - began;
    atom(path.join(out, 'result.json'), JSON.stringify(attempt, null, 2));
    render(dir, run);
  }
  console.log(`${f.id} · ${attempt.status}\n${attempt.message}\nEvidence: ${path.join(out,'result.json')}`);
  return attempt.status === 'detected';
}
