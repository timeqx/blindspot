import { existsSync, lstatSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectAdapter } from '../../core/adapter.js';
import { sameTests, type Budget, type Suite } from '../../core/execution.js';
import { json, read, save } from '../../core/files.js';
import type { Plan } from '../../core/plan.js';
import { check, hash, materialize, parseReport, type Finding, type TestRef } from '../../evidence.js';
import { clean, safePath, scratch, snapshot } from '../../project.js';
import { envPython, interpreter, pythonEnvironment, pythonPins, pythonSource } from './project.js';

const worker = fileURLToPath(new URL('../../../src/adapters/python/worker.py', import.meta.url));
type Operation = Pick<Finding, 'start' | 'end' | 'original' | 'operator'> & { replacement: string };
type Pytest = Suite & { covered: string[]; compileError?: string };
const nodeId = (test: TestRef) => test.file + '::' + test.name;

async function setup(root: string, _file: string, out: string, budget: Budget) {
  const pins = Object.entries(pythonPins).map(([name, version]) => name + '==' + version);
  try { pythonEnvironment(root); return; } catch {
    for (const [lock, command] of [['uv.lock', 'uv add --dev'], ['poetry.lock', 'poetry add --group dev']]) {
      check(!existsSync(path.join(root, lock)), 'Use your project manager to install the tools and select its environment: ' + command + ' ' + pins.join(' '));
    }
  }
  let python = interpreter(root);
  if (!path.isAbsolute(python)) {
    const dir = path.join(root, '.venv');
    check(!existsSync(dir), 'Existing .venv has no Python interpreter. Repair it before running setup.');
    const created = await budget.run(root, ['-I', '-m', 'venv', dir], out, 'venv', python);
    check(created.code === 0, 'Could not create .venv. ' + created.tail.slice(-800));
    python = envPython(dir);
  }
  const probe = 'import sys; sys.exit(0 if sys.prefix != sys.base_prefix and sys.version_info >= (3,11) else 1)';
  const selected = await budget.run(root, ['-I', '-c', probe], out, 'environment', python);
  check(selected.code === 0, 'Setup requires a Python 3.11+ virtual environment.');
  const result = await budget.run(root, ['-I', '-m', 'pip', 'install', '--disable-pip-version-check', ...pins], out, 'install', python);
  check(result.code === 0, 'Could not install pytest and Cosmic Ray in the virtual environment. ' + result.tail.slice(-1000));
}

function scopes(patterns: string[]) {
  const files = new Map<string, number[][]>();
  for (const pattern of patterns) {
    const [, file, start, end] = /^([^:]+)(?::(\d+)-(\d+))?$/.exec(pattern) ?? [];
    check(file && safePath(file) && pythonSource(file), 'Unsupported Python mutation scope: ' + pattern);
    const ranges = files.get(file) ?? [];
    ranges.push(start ? [Number(start), Number(end)] : [1, Number.MAX_SAFE_INTEGER]);
    files.set(file, ranges);
  }
  return files;
}

function outcome(result: Pytest, baseline: Suite) {
  if (result.compileError) return { status: 'CompileError', statusReason: result.compileError };
  const completed = [...result.passed, ...result.failed];
  if (result.errors.length || result.skipped !== baseline.skipped || !sameTests(completed, baseline.passed))
    return { status: 'RuntimeError', statusReason: result.errors[0] ?? 'pytest selected different tests under mutation.' };
  const completedIds = new Set(completed.map(nodeId));
  const coveredBy = result.covered.filter(id => completedIds.has(id));
  const testsCompleted = completed.length;
  if (result.pass) return { status: coveredBy.length ? 'Survived' : 'NoCoverage', coveredBy, testsCompleted };
  const killedBy = result.failed.map(nodeId);
  const statusReason = result.failed[0]?.messages[0];
  if (!killedBy.length || !killedBy.every(id => coveredBy.includes(id)))
    return { status: 'RuntimeError', statusReason: statusReason ?? 'pytest failed without an attributable test.' };
  return { status: 'Killed', statusReason, testsCompleted, coveredBy, killedBy };
}

export function pythonAdapter(root: string): ProjectAdapter {
  async function invoke<T>(work: string, out: string, budget: Budget, label: string, mode: string, request: object): Promise<T> {
    const input = path.join(out, label + '.request.json');
    const result = path.join(out, label + (mode === 'suite' ? '.pytest.json' : '.json'));
    save(input, request);
    const { code, tail } = await budget.run(work, ['-I', '-B', worker, mode, input, result], out, label, interpreter(root));
    check(code === 0 && existsSync(result), 'Python ' + mode + ' failed. ' + tail.slice(-1500));
    return json(result);
  }

  function suite(work: string, out: string, budget: Budget, label: string, file?: string, name?: string) {
    return invoke<Pytest>(work, out, budget, label, 'suite', { file, name });
  }
  return {
    id: 'python', framework: 'pytest', tools: pythonPins,
    capabilities: ['bootstrap', 'suite', 'mutation', 'verification'],
    productionFile: pythonSource, setup, replay: materialize, suite,
    testPath(file) {
      const tests = path.join(root, 'tests');
      if (existsSync(tests) && lstatSync(tests).isDirectory()) {
        const name = file.replace(/^src\//, '').slice(0, -3).replaceAll('/', '_');
        return 'tests/test_' + name + '_blindspot.py';
      }
      return path.posix.join(path.posix.dirname(file), 'test_' + path.posix.basename(file, '.py') + '_blindspot.py');
    },
    generate(file, _source, requirement, examples, work, out, budget) {
      return invoke<{ plan: Plan; content: string }>(work, out, budget, 'generate', 'generate', { file, requirement, examples });
    },
    async preflight(work, out, budget) {
      const result = await invoke<{ exitCode: number }>(work, out, budget, 'preflight', 'preflight', {});
      check(result.exitCode === 0, 'pytest configuration check failed. ' + read(path.join(out, 'preflight.log')).slice(-1000));
    },
    async mutate(work, out, budget, label, patterns, baseline) {
      baseline ??= await suite(work, out, budget, label + '-control');
      check(baseline.pass, 'Python mutation testing requires a passing baseline.');
      const testFiles: Record<string, { source: string; tests: { id: string; name: string }[] }> = Object.create(null);
      for (const test of baseline.passed) {
        check(safePath(test.file), 'pytest selected a file outside the supported snapshot: ' + test.file);
        const entry = testFiles[test.file] ??= { source: read(path.join(work, test.file)), tests: [] };
        entry.tests.push({ id: nodeId(test), name: test.name });
      }
      const files: Record<string, { source: string; mutants: object[] }> = Object.create(null);
      let index = 0, fileIndex = 0;
      for (const [file, ranges] of scopes(patterns)) {
        const source = read(path.join(work, file)), sourceHash = hash(source);
        const mutants: object[] = [];
        files[file] = { source, mutants };
        const ops = await invoke<Operation[]>(work, out, budget, label + '-operators-' + ++fileIndex, 'operators', { file, ranges });
        for (const op of ops) {
          const id = String(++index);
          const copy = scratch(work);
          try {
            const expected = snapshot(work, copy, budget.check);
            const mutated = materialize(source, { ...op, sourceHash });
            writeFileSync(path.join(copy, file), mutated);
            expected.files[file] = hash(mutated);
            const result = await invoke<Pytest>(copy, out, budget, label + '-' + id, 'suite', { trace: { file, start: op.start } });
            const actual = snapshot(copy, undefined, budget.check);
            check(JSON.stringify(expected) === JSON.stringify(actual), 'Python project inputs changed during mutation ' + id + '.');
            mutants.push({ id, mutatorName: op.operator, location: { start: op.start, end: op.end },
              replacement: op.replacement, ...outcome(result, baseline) });
          } finally { clean(copy); }
        }
      }
      const report = { schemaVersion: '1.0', engine: 'cosmic-ray', files, testFiles };
      save(path.join(out, label + '.cosmic-ray.json'), report);
      return parseReport(report);
    }
  };
}
