import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { check, hash } from './evidence.js';
import { caseName, type Plan } from './core/plan.js';
import { clean, environment, json, localFile, outputRoot, read, safePath, scopePath, scratch, snapshot, type Snapshot } from './project.js';
import { atom, loadRun, unique } from './report.js';
import { Budget, Interrupted, sameTests, type Suite } from './core/execution.js';
import { discoverAdapter } from './core/adapter.js';
import { printRun, scan } from './workflow.js';

type Preview = {
  schemaVersion: 1; id: string; module: string; target: string; state: 'setup-error' | 'needs-clarification' | 'conflict' | 'unstable' | 'incomplete' | 'ready';
  requirement?: string; examplesFile?: string; plan?: Plan; snapshotHash?: string; testHash?: string;
  first?: Suite; repeat?: Suite; diagnostics: string[]; scanId?: string;
};
type Options = { requirement?: string; examples?: string; setup?: boolean; accept?: string; seconds: number };
const identity = (snap: Snapshot) => hash(JSON.stringify(snap));
const candidateName = (module: string) => 'candidate.test' + path.extname(module);

function printPreview(dir: string, preview: Preview) {
  console.log('Bootstrap · ' + preview.state + (preview.plan ? ' · ' + preview.plan.basis : ''));
  if (preview.plan?.basis === 'characterization')
    console.log('These snapshots record current behavior and may preserve an existing bug. Review each outcome before accepting.');
  for (const diagnostic of [...preview.diagnostics, ...(preview.plan?.open ?? [])]) console.log(diagnostic);
  if (existsSync(path.join(dir, candidateName(preview.target)))) console.log('Review test: ' + path.join(dir, candidateName(preview.target)));
  console.log('Evidence: ' + path.join(dir, 'bootstrap.json'));
  if (preview.state === 'ready') console.log('To install this suite and scan its strength: blindspot bootstrap "' + preview.module + '" --accept ' + preview.id);
}

async function accept(root: string, file: string, target: string, id: string, seconds: number) {
  check(/^\d{8}T\d{9}Z-[a-f0-9]{8}$/.test(id), 'Supply the ID of a reviewed bootstrap preview.');
  const dir = path.join(outputRoot(root), 'bootstrap-' + id);
  check(lstatSync(dir).isDirectory(), 'Invalid bootstrap preview directory.');
  const reportFile = path.join(dir, 'bootstrap.json'), preview: Preview = json(reportFile);
  check(preview.schemaVersion === 1 && preview.id === id && preview.module === file && preview.target === target && preview.state === 'ready',
    'Acceptance requires a passing preview for this module.');
  check(!preview.requirement || preview.plan?.basis === 'requirement',
    'The saved tests did not use the recorded requirement. Generate a fresh preview.');
  const proposed = path.join(dir, candidateName(preview.target));
  check(hash(readFileSync(proposed)) === preview.testHash, 'The proposed test changed. Generate a fresh preview.');
  const budget = new Budget(seconds);
  try {
    const now = snapshot(root, undefined, budget.check);
    const installed = Object.hasOwn(now.files, target);
    if (installed) {
      check(now.files[target] === preview.testHash, 'The destination test already exists with different content.');
      delete now.files[target];
    }
    check(identity(now) === preview.snapshotHash, 'Project inputs changed since generation. Generate a fresh preview.');
    if (installed && preview.scanId) {
      const saved = loadRun(root, preview.scanId);
      if (saved.run.state === 'complete') { printRun(saved.dir, saved.run); return true; }
    }
    if (!installed) copyFileSync(proposed, path.join(root, target), constants.COPYFILE_EXCL);
    budget.check();
  } finally { budget.close(); }
  console.log('Accepted test: ' + path.join(root, target));
  const result = await scan(root, file, Math.max(1, Math.ceil((budget.deadline - Date.now()) / 1000)));
  preview.scanId = result.run.id;
  atom(reportFile, JSON.stringify(preview, null, 2));
  printRun(result.dir, result.run);
  if (result.run.findings.some(f => f.status === 'Survived')) {
    const survivor = result.run.findings.find(f => f.status === 'Survived')!;
    console.log('Review a missed change: blindspot prompt ' + survivor.id + ' --run ' + result.run.id);
  }
  return result.success;
}

export async function bootstrap(root: string, selected: string, options: Options) {
  root = realpathSync.native(root);
  const file = scopePath(root, selected);
  const adapter = discoverAdapter(root);
  check(file && safePath(file) && adapter.productionFile(file), 'Select one supported production module inside the project.');
  localFile(root, file);
  const target = adapter.testPath(file);
  if (options.accept) {
    check(!options.examples && !options.requirement && !options.setup, 'Use the reviewed preview by itself with --accept.');
    return accept(root, file, target, options.accept, options.seconds);
  }
  check(!options.requirement || !options.examples, 'Choose either --requirement or --examples for this preview.');
  const id = unique(), dir = path.join(outputRoot(root), 'bootstrap-' + id);
  mkdirSync(dir);
  const preview: Preview = { schemaVersion: 1, id, module: file, target, requirement: options.requirement, state: 'setup-error', diagnostics: [] };
  let work: string | undefined;
  const budget = new Budget(options.seconds);
  try {
    check(adapter.id === 'python' || process.versions.node === '26.13.1', 'Use Node 26.13.1 for bootstrap and mutation execution.');
    check(!existsSync(path.join(root, target)), 'The generated test destination exists. Review the existing suite with scan.');
    const { framework, preflight, suite } = adapter;
    if (options.setup) await adapter.setup(root, file, dir, budget);
    try { environment(root); } catch (err) { throw Error((err as Error).message + ' Use --setup to install the pinned test tools.'); }
    work = scratch(root);
    const frozen = snapshot(root, work, budget.check);
    preview.snapshotHash = identity(frozen);
    const sibling = file.slice(0, -path.extname(file).length) + '.examples.json';
    let examples: string | undefined;
    if (options.examples) examples = scopePath(root, options.examples);
    else if (!options.requirement && Object.hasOwn(frozen.files, sibling)) examples = sibling;
    if (examples !== undefined) check(Object.hasOwn(frozen.files, examples) && safePath(examples), 'Select a JSON examples file in the supported project snapshot.');
    preview.examplesFile = examples;
    const generated = await adapter.generate(file, read(path.join(work, file)), options.requirement, examples ? json(path.join(work, examples)) : undefined, work, dir, budget);
    const plan = preview.plan = generated.plan;
    const candidate = path.join(work, target), proposed = path.join(dir, candidateName(preview.target));
    mkdirSync(path.dirname(candidate), { recursive: true });
    atom(candidate, generated.content);
    copyFileSync(candidate, proposed);
    if (!plan.cases.length) { preview.state = 'needs-clarification'; return false; }
    await preflight(work, dir, budget);
    const first = preview.first = await suite(work, dir, budget, 'generated', target, undefined, plan.basis === 'characterization');
    const expected = plan.cases.map((c, i) => ({ file: target, name: caseName(c, i) }));
    const selectedTests = sameTests([...first.passed, ...first.failed], expected);
    if (!first.pass || !selectedTests) {
      const failedAssertion = selectedTests && !first.errors.length && first.failed.length > 0 &&
        first.failed.every(t => t.messages.some(m => {
          if (framework === 'pytest') return m.startsWith('pytest assertion at ' + target + ':');
          return /^(?:AssertionError:|Error: expect\(received\)\.toStrictEqual)/.test(m) && m.replaceAll('\\', '/').includes('/' + target + ':');
        }));
      const conflict = plan.basis !== 'characterization' && failedAssertion;
      const unstable = framework === 'pytest' && plan.basis === 'characterization' && failedAssertion;
      preview.state = conflict ? 'conflict' : unstable ? 'unstable' : 'setup-error';
      preview.diagnostics.push(...first.errors, ...first.failed.map(f => f.name + '\n' + (f.messages[0] ?? '')),
        ...(selectedTests ? [] : [framework + ' did not select exactly the generated cases.']));
      return false;
    }
    check(statSync(candidate).size <= 256_000, 'Generated snapshots exceed 256 KB. Use smaller explicit examples.');
    const content = read(candidate);
    if (plan.basis !== 'characterization') check(content === read(proposed), 'The generated test changed during execution.');
    copyFileSync(candidate, proposed);
    preview.testHash = hash(content);
    // Repeat against an independent copy, with the recorded expectations frozen.
    clean(work); work = undefined;
    work = scratch(root);
    check(identity(snapshot(root, work, budget.check)) === preview.snapshotHash, 'Project changed during generation.');
    mkdirSync(path.dirname(path.join(work, target)), { recursive: true });
    copyFileSync(proposed, path.join(work, target), constants.COPYFILE_EXCL);
    const repeat = preview.repeat = await suite(work, dir, budget, 'repeat', target);
    check(hash(readFileSync(path.join(work, target))) === preview.testHash, 'The repeated suite modified its expectations.');
    if (!repeat.pass || !sameTests(repeat.passed, expected)) {
      preview.state = 'unstable'; preview.diagnostics.push('The generated suite did not reproduce its passing result. See repeat.' + framework + '.json.'); return false;
    }
    check(identity(snapshot(root, undefined, budget.check)) === preview.snapshotHash, 'Project changed during generation.');
    preview.state = 'ready'; return true;
  } catch (e) {
    preview.state = e instanceof Interrupted ? 'incomplete' : 'setup-error';
    preview.diagnostics.push(e instanceof Error ? e.message : String(e));
    return false;
  } finally {
    budget.close(); if (work) clean(work);
    const proposed = path.join(dir, candidateName(preview.target));
    if (existsSync(proposed)) {
      const rows = read(proposed).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
      atom(path.join(dir, 'candidate.patch'), ['--- /dev/null', '+++ b/' + target, '@@ -0,0 +1,' + rows.length + ' @@',
        ...rows.map(row => '+' + row), ''].join('\n'));
    }
    atom(path.join(dir, 'bootstrap.json'), JSON.stringify(preview, null, 2));
    printPreview(dir, preview);
  }
}
