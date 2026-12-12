import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, type TestRef } from '../evidence.js';
import { save } from './files.js';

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
  async run(cwd: string, args: string[], out: string, label: string, executable: string = process.execPath) {
    this.check();
    const start = Date.now();
    const cmd = { executable, args, cwd, started: new Date(start).toISOString() };
    save(path.join(out, label + '.command.json'), cmd);
    const child = spawn(executable, args, { cwd, windowsHide: true, shell: false, detached: process.platform !== 'win32',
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
export type Suite = { pass: boolean; passed: TestRef[]; failed: (TestRef & { messages: string[] })[]; errors: string[]; skipped: number };
export function sameTests(left: TestRef[], right: TestRef[]) {
  const key = (refs: TestRef[]) => JSON.stringify(refs.map(t => JSON.stringify([t.file, t.name])).sort());
  return key(left) === key(right);
}
