import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertionReason, classifyKill, directAssertion, parsePatch } from './candidate.js';
import { check, hash, materialize, parseReport, question, type Finding } from './evidence.js';
import { clean, safePath, scratch, selectScope, snapshot, type Snapshot } from './project.js';
import { atom, history, render, start, terminal, unique, type Attempt, type Note, type Round, type Run } from './report.js';
import { Budget, Interrupted, mutate, preflight, sameTests, suite } from './runner.js';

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
function show(dir: string, run: Run) {
  atom(path.join(dir, 'scan.json'), JSON.stringify(run, null, 2));
  render(dir, run);
  console.log(terminal(run) + '\nReport: ' + path.join(dir, 'index.html'));
}
export async function scan(root: string, selected: string, seconds: number) {
  const { dir, run } = start(root, 'scan');
  const budget = new Budget(seconds);
  const began = Date.now();
  let work: string | undefined;
  run.budgetSeconds = seconds; run.scope = [selected];
  try {
    // Validate the installed environment before linking its modules into scratch.
    const original = run.snapshot = snapshot(root, undefined, budget.check);
    work = scratch(root);
    current(original, snapshot(root, work, budget.check));
    run.scope = selectScope(root, selected, original.files);
    await preflight(work, dir, budget);
    run.baseline = await suite(work, dir, budget, 'baseline');
    check(run.baseline.pass, 'Baseline is failing or empty. See baseline.vitest.json.');
    run.baselineRepeat = await suite(work, dir, budget, 'baseline-repeat');
    check(run.baselineRepeat.pass && sameTests(run.baseline.passed, run.baselineRepeat.passed), 'Baseline changed on repetition.');
    current(original, snapshot(work, undefined, budget.check));
    const report = await mutate(work, dir, budget, 'scan', run.scope);
    run.raw = { file: 'scan.stryker.json', sha256: hash(readFileSync(path.join(dir, 'scan.stryker.json'))) };
    for (const [file, source] of Object.entries(report.sources)) {
      check(run.scope.includes(file) && hash(source) === original.files[file], 'Engine source does not match selected snapshot: ' + file);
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
    run.elapsedMs = Date.now() - began; show(dir, run);
  }
  return run.state === 'complete';
}
export function analyze(root: string, file: string) {
  const bytes = readFileSync(file);
  const parsed = parseReport(JSON.parse(bytes.toString('utf8')));
  const { dir, run } = start(root, 'import');
  run.findings = parsed.findings; run.scope = Object.keys(parsed.sources);
  run.state = parsed.findings.some(f => f.status === 'Pending') ? 'incomplete' : 'imported';
  run.diagnostics = ['Imported engine evidence. Baseline, checkout identity and overall run completion are unconfirmed.'];
  run.raw = { file: 'import.stryker.json', sha256: hash(bytes) };
  writeFileSync(path.join(dir, run.raw.file), bytes);
  show(dir, run);
}
export function find(run: Run, id: string) {
  const f = run.findings.find(f => f.id === id);
  check(f, 'Unknown finding in run ' + run.id + ': ' + id);
  return f;
}
function raw(dir: string, run: Run) {
  check(run.raw && ['scan.stryker.json','import.stryker.json'].includes(run.raw.file), 'Missing recorded engine report.');
  const bytes = readFileSync(path.join(dir, run.raw.file));
  check(hash(bytes) === run.raw.sha256, 'Saved engine report hash has changed.');
  return parseReport(JSON.parse(bytes.toString('utf8')));
}
export function note(dir: string, run: Run, f: Finding, rule?: string, equivalent?: string) {
  const last = history(dir).notes.filter(n => n.finding === f.id).at(-1);
  if (rule === undefined && equivalent === undefined) return last;
  const entry: Note = { ...last, finding: f.id, id: unique(), requirement: rule ?? last?.requirement, equivalent: equivalent ?? last?.equivalent };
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
  return [`Review ${f.id} (${f.file}:${f.start.line}). ${question(f)}`,
    `Engine outcome: ${f.status}. Original: ${f.original}. Replacement: ${f.replacement ?? '(unavailable)'}.`,
    `Expected behavior (user-supplied): ${entry?.requirement || 'Unresolved. Ask for the intended rule before writing an assertion.'}`,
    'Recorded source excerpt:\n' + context.source,
    ...context.tests.map(t => `Recorded tests in ${t.file}:\n${t.source ?? '(source unavailable)'}`),
    ...(!context.tests.length ? ['The report supplies no test attribution for this finding.'] : []),
    'State your assumptions. Propose one unified diff adding a standalone .test.ts file. Assert public behavior. Preserve the old suite, production code and configuration. Blindspot will execute the comparison.'].join('\n\n');
}
function match(report: ReturnType<typeof parseReport>, f: Finding) {
  const matches = report.findings.filter(m => m.fingerprint === f.fingerprint);
  check(matches.length === 1, 'Fresh engine report did not uniquely reproduce the target fingerprint.');
  return matches[0];
}
const outcomes: Record<string, string> = {
  detected: 'The new public-behavior assertion detected this target in both comparisons.',
  ineffective: 'The expanded suite still missed this target.',
  'needs-review': 'The named candidate test failed on the target. Review its code and failure diagnostic to determine the reason.',
  conflict: 'The candidate assertion fails on the original implementation. Review the requirement and expected value.',
  inconclusive: 'The execution or test attribution did not establish a candidate contribution.'
};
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
    const candidate = parsePatch(bytes.toString('utf8'));
    attempt.target = candidate.target;
    check(!existsSync(path.join(root, candidate.target)), 'Candidate destination already exists in the project.');
    checkCheckout(root, scanned, budget);
    const focus = [`${f.file}:${f.start.line}-${f.end.line}`];
    const compare = async (r: Round, label: string, expanded: boolean) => {
      const work = scratch(root);
      try {
        current(scanned, snapshot(root, work, budget.check));
        if (expanded) {
          const dest = path.join(work, candidate.target);
          mkdirSync(path.dirname(dest), { recursive: true }); writeFileSync(dest, candidate.content, { flag: 'wx' });
        }
        const frozen = snapshot(work, undefined, budget.check);
        if (expanded) {
          r.candidateOriginal = await suite(work, out, budget, label + '-candidate', candidate.target);
          if (!r.candidateOriginal.pass) {
            const { failed, errors } = r.candidateOriginal;
            const conflict = !errors.length && directAssertion(candidate, f) && failed.some(t =>
              t.file === candidate.target && t.messages.some(m => assertionReason(work, candidate, m)));
            return conflict ? 'conflict' : 'inconclusive';
          }
          check(r.candidateOriginal.passed.every(t => t.file === candidate.target), 'Candidate-only test selection was ambiguous.');
        }
        const baseline = await suite(work, out, budget, label + '-original');
        if (expanded) r.expandedOriginal = baseline; else r.oldOriginal = baseline;
        const expected = [...run.baseline!.passed, ...(expanded ? r.candidateOriginal!.passed : [])];
        check(baseline.pass && sameTests(baseline.passed, expected), 'Original suite failed or selected tests changed.');
        current(frozen, snapshot(work, undefined, budget.check));
        const target = match(await mutate(work, out, budget, label + '-mutant', focus), f);
        current(frozen, snapshot(work, undefined, budget.check));
        if (expanded) {
          r.expandedMutant = target;
          const status = classifyKill(target, candidate, r.candidateOriginal!.passed.map(t => t.name));
          if (status !== 'detected') return status;
          // Stryker reports a failure message. Reproduce it to locate the assertion's own stack frame.
          const file = path.join(work, f.file);
          writeFileSync(file, materialize(readFileSync(file, 'utf8'), target));
          r.replay = await suite(work, out, budget, label + '-assertion-replay');
          const [failure] = r.replay.failed;
          return r.replay.failed.length === 1 && !r.replay.errors.length && sameTests(r.replay.passed, run.baseline!.passed) &&
            failure.file === candidate.target && failure.name === target.killedBy[0].name &&
            assertionReason(work, candidate, failure.messages[0]) === target.reason ? 'detected' : 'needs-review';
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
        check(equal(prior.killedBy, r.expandedMutant!.killedBy) && prior.reason === r.expandedMutant!.reason, 'Failure attribution changed on repetition.');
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
