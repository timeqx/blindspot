import { spawn } from 'node:child_process';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, parseReport, type TestRef } from './evidence.js';
import { json, save, slash } from './project.js';

export class Interrupted extends Error {}
const privateEnv = new Set(['BLINDSPOT_OPENAI_API_KEY', 'GITHUB_ENV', 'GITHUB_OUTPUT', 'GITHUB_PATH', 'GITHUB_STATE',
  'GITHUB_STEP_SUMMARY', 'GITHUB_TOKEN', 'GH_TOKEN', 'ACTIONS_RUNTIME_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN']);
export function projectEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !privateEnv.has(name.toUpperCase())));
}
export function budgetSeconds(value?: string) {
  const seconds = Number(value ?? 300);
  check(Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= 86400, 'Budget must be 1–86400 whole seconds.');
  return seconds;
}
export class Budget {
  readonly deadline: number;
  reason = '';
  private stopChild?: () => void;
  private controller = new AbortController();
  get signal() { return this.controller.signal; }
  private cancel = () => { this.reason = 'Interrupted by signal'; this.controller.abort(); this.stopChild?.(); };
  constructor(readonly seconds: number) {
    this.deadline = Date.now() + seconds * 1000;
    process.on('SIGINT', this.cancel);
    process.on('SIGTERM', this.cancel);
  }
  check = () => {
    if (Date.now() >= this.deadline && !this.reason) this.reason = 'Total time budget exhausted';
    if (this.reason) throw new Interrupted(this.reason);
  };
  close() { process.off('SIGINT', this.cancel); process.off('SIGTERM', this.cancel); }
  async run(cwd: string, args: string[], out: string, label: string) {
    this.check();
    const start = Date.now();
    const cmd = { executable: process.execPath, args, cwd, started: new Date(start).toISOString() };
    save(path.join(out, label + '.command.json'), cmd);
    const child = spawn(process.execPath, args, { cwd, windowsHide: true, shell: false, detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'], env: { ...projectEnv(), CI: '1', NO_COLOR: '1', NODE_ENV: 'test' } });
    let tail = '';
    const append = (data: Buffer) => { tail = (tail + data.toString()).slice(-32768); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    let finishStop: () => void;
    const stopped = new Promise<null>(resolve => { finishStop = () => resolve(null); });
    let stopping = false;
    this.stopChild = () => {
      if (stopping) return;
      stopping = true;
      // A detached helper may retain the write ends after the main process exits.
      child.stdout.destroy(); child.stderr.destroy();
      child.unref();
      if (process.platform === 'win32' && child.pid && child.exitCode === null && child.signalCode === null) {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.unref();
        const grace = setTimeout(() => { killer.kill(); child.kill(); finishStop(); }, 1000);
        const done = () => { clearTimeout(grace); finishStop(); };
        killer.once('error', () => { child.kill(); done(); });
        killer.once('close', code => { if (code) child.kill(); done(); });
        return;
      }
      if (process.platform !== 'win32' && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); }
      }
      finishStop();
    };
    const timer = setTimeout(() => { this.reason = 'Total time budget exhausted'; this.stopChild?.(); }, Math.max(1, this.deadline - start));
    try {
      const closed = new Promise<number | null>((resolve, reject) => {
        child.once('error', reject); child.once('close', resolve);
      });
      const code = await Promise.race([closed, stopped]);
      if (stopping) await stopped;
      writeFileSync(path.join(out, label + '.log'), tail);
      save(path.join(out, label + '.command.json'), { ...cmd, exitCode: code, elapsedMs: Date.now() - start });
      this.check();
      return { code, tail };
    } finally { clearTimeout(timer); this.stopChild = undefined; }
  }
}
const vitest = 'node_modules/vitest/vitest.mjs';
const stryker = 'node_modules/@stryker-mutator/core/bin/stryker.js';
export async function preflight(work: string, out: string, budget: Budget) {
  const probe = [
    "import { resolveConfig } from 'vitest/node';",
    "import { realpathSync } from 'node:fs';",
    "const { vitestConfig: c } = await resolveConfig({watch:false});",
    "if(c.environment !== 'node' || c.browser?.enabled || c.projects?.length || c.retry || realpathSync.native(c.root) !== realpathSync.native(process.cwd()))",
    "throw Error('Use one Node-mode Vitest project with the package root and retries disabled.');"
  ].join('\n');
  const result = await budget.run(work, ['--input-type=module', '-e', probe], out, 'preflight');
  check(result.code === 0, 'Vitest configuration check failed. ' + result.tail.slice(-1500));
}
export type Suite = { pass: boolean; passed: TestRef[]; failed: (TestRef & { messages: string[] })[]; errors: string[]; skipped: number };
export async function suite(work: string, out: string, budget: Budget, label: string, filter?: string, name?: string, recordSnapshots = false): Promise<Suite> {
  const dest = path.join(out, label + '.vitest.json');
  const { code, tail } = await budget.run(work, [vitest, 'run', ...(filter ? [filter] : []),
    ...(recordSnapshots ? ['--update'] : []),
    ...(name ? ['--testNamePattern', '^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'] : []),
    '--maxWorkers=1', '--no-file-parallelism', '--reporter=json', '--outputFile=' + dest], out, label);
  check(existsSync(dest), 'Vitest produced no structured result. ' + tail.slice(-900));
  const report = json(dest);
  check(Array.isArray(report.testResults), 'Invalid Vitest results for ' + label);
  const passed: TestRef[] = [], failed: Suite['failed'] = [], errors: string[] = [];
  for (const test of report.testResults) {
    const file = slash(path.relative(work, test.name));
    check(!file.startsWith('../') && !path.isAbsolute(file), 'Vitest selected tests outside the snapshot.');
    for (const assertion of test.assertionResults) {
      const ref = { file, name: assertion.fullName.trim() };
      if (assertion.status === 'passed') passed.push(ref);
      if (assertion.status === 'failed') failed.push({ ...ref, messages: assertion.failureMessages ?? [] });
    }
    if (test.status === 'failed' && (!test.assertionResults.some((a: any) => a.status === 'failed') || test.message)) errors.push(test.message || 'Suite failed during collection or setup: ' + file);
  }
  if (!passed.length && !failed.length) errors.push('No executed tests.');
  return { pass: code === 0 && report.success === true && passed.length > 0 && !failed.length && !errors.length,
    passed, failed, errors, skipped: report.numPendingTests + report.numTodoTests };
}
export function sameTests(left: TestRef[], right: TestRef[]) {
  const key = (refs: TestRef[]) => JSON.stringify(refs.map(t => JSON.stringify([t.file, t.name])).sort());
  return key(left) === key(right);
}
export async function mutate(work: string, out: string, budget: Budget, label: string, scope: string[]) {
  const dest = path.join(out, label + '.stryker.json');
  const config = { mutate: scope, testRunner: 'vitest', vitest: { related: false }, inPlace: false, incremental: false,
    concurrency: 1, coverageAnalysis: 'perTest', reporters: ['json'], plugins: ['@stryker-mutator/vitest-runner'],
    jsonReporter: { fileName: dest }, thresholds: { break: null }, ignorePatterns: ['blindspot-engine.json'],
    allowConsoleColors: false };
  save(path.join(work, 'blindspot-engine.json'), config);
  save(path.join(out, label + '.config.json'), config);
  try {
    const { code, tail } = await budget.run(work, [stryker, 'run', 'blindspot-engine.json'], out, label);
    check(code === 0 && existsSync(dest), 'Stryker did not complete. ' + tail.slice(-1500));
    return parseReport(json(dest));
  } finally { unlinkSync(path.join(work, 'blindspot-engine.json')); }
}
