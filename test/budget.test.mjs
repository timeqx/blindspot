import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { Budget, Interrupted } from '../dist/runner.js';

test('deadlines and cancellation return while a detached test helper retains output', { skip: process.platform === 'win32' }, async () => {
  for (const interrupt of [false, true]) {
    const dir = mkdtempSync(path.join(tmpdir(), 'blindspot-pipes-'));
    const pid = path.join(dir, 'helper.pid');
    const budget = new Budget(interrupt ? 15 : 1);
    const program = [
      "const {spawn} = require('node:child_process');",
      "const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 12000)'], {detached:true, stdio:['ignore',1,2]});",
      "require('node:fs').writeFileSync('helper.pid', String(helper.pid)); helper.unref();"
    ].join('\n');
    try {
      const started = Date.now();
      const stopped = assert.rejects(budget.run(dir, ['-e', program], dir, 'helper'), Interrupted);
      if (interrupt) {
        while (!existsSync(pid) && Date.now() - started < 3500) await wait(20);
        await wait(100);
        process.emit('SIGTERM');
      }
      await stopped;
      assert.ok(Date.now() - started < 5000);
      assert.match(budget.reason, interrupt ? /signal/ : /budget/);
      assert.ok(existsSync(path.join(dir, 'helper.log')));
      // The fixture owns the separate process group and cleans it below.
      process.kill(Number(readFileSync(pid, 'utf8')), 0);
    } finally {
      budget.close();
      if (existsSync(pid)) {
        try { process.kill(Number(readFileSync(pid, 'utf8')), 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
