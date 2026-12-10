import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const entry = fileURLToPath(new URL('../dist/action.js', import.meta.url));
const sample = fileURLToPath(new URL('../examples/shipping/', import.meta.url));
const read = file => readFileSync(file, 'utf8');

test('advisory action keeps reports tied to the current scan', { timeout: 90_000 }, async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'blindspot-action-test-'));
  try {
    const workspace = path.join(temp, 'checkout');
    const root = path.join(workspace, 'package');
    mkdirSync(root, { recursive: true });
    for (const name of ['package.json', 'package-lock.json']) cpSync(path.join(sample, name), path.join(root, name));
    symlinkSync(path.join(sample, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n.blindspot/\n');
    const git = (...args) => exec('git', ['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
      '-c','commit.gpgSign=false','-c','core.hooksPath=.no-hooks', ...args], { cwd: root });
    await git('init');
    await git('add', '.');
    await git('commit', '-m', 'baseline');
    const source = path.join(root, 'threshold.ts');
    writeFileSync(source, 'export function qualifies(n: number) { return n >= 100; }\n');
    writeFileSync(path.join(root, 'threshold.test.ts'), [
      "import { it, expect } from 'vitest';",
      "import { qualifies } from './threshold';",
      "it('calls the function without asserting its result', () => {",
      "  expect(process.env.GITHUB_OUTPUT).toBeUndefined();",
      "  expect(process.env.ACTIONS_RUNTIME_TOKEN).toBeUndefined();",
      "  qualifies(100);",
      "});"
    ].join('\n'));
    const output = path.join(temp, 'output'), summary = path.join(temp, 'summary');
    const invoke = async (code, overrides = {}) => {
      writeFileSync(output, ''); writeFileSync(summary, '');
      const env = { ...process.env, GITHUB_WORKSPACE: workspace, RUNNER_TEMP: temp, GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary, ACTIONS_RUNTIME_TOKEN: 'fixture', BLINDSPOT_PACKAGE: 'package',
        BLINDSPOT_SCOPE: '.', BLINDSPOT_SINCE: 'HEAD', BLINDSPOT_BUDGET: '60', ...overrides };
      if (code) {
        await assert.rejects(exec(process.execPath, [entry], { env }), err => {
          assert.equal(err.code, code, err.stdout + err.stderr);
          assert.doesNotMatch(err.stdout + err.stderr, /<details>/);
          return true;
        });
      } else await exec(process.execPath, [entry], { env });
      const outputs = Object.fromEntries(read(output).trim().split('\n').filter(Boolean).map(line => line.split('=')));
      const dir = path.join(temp, 'blindspot-' + outputs['run-id']);
      return { outputs, summary: read(summary), dir };
    };

    const complete = await invoke(0);
    assert.equal(complete.outputs.state, 'complete');
    assert.match(complete.summary, /Stryker score · \*\*0%\*\*/);
    assert.match(complete.summary, /Should exactly 100 satisfy this condition/);
    assert.match(complete.summary, /Compared with merge base/);
    assert.deepEqual(readdirSync(complete.dir).sort(), ['baseline-repeat.vitest.json', 'baseline.vitest.json', 'index.html', 'report.json', 'scan.stryker.json']);
    const report = JSON.parse(read(path.join(complete.dir, 'report.json')));
    assert.equal(report.id, complete.outputs['run-id']);
    assert.equal(report.metrics.score, 0);
    assert.ok(report.metrics.counts.Survived > 0);
    assert.ok(report.findings.every(f => f.file === 'threshold.ts'));
    assert.equal(report.baseline.pass, true);

    await git('add', 'threshold.ts', 'threshold.test.ts');
    await git('commit', '-m', 'tested change');
    const empty = await invoke(0);
    assert.equal(empty.outputs.state, 'no-changes');
    assert.match(empty.summary, /execution were skipped/);
    assert.deepEqual(readdirSync(empty.dir).sort(), ['index.html', 'report.json']);

    writeFileSync(path.join(root, 'vitest.config.ts'), 'throw Error("</pre><details>bad configuration</details>")');
    const failed = await invoke(2, { BLINDSPOT_SINCE: '' });
    assert.equal(failed.outputs.state, 'incomplete');
    assert.notEqual(failed.dir, complete.dir);
    assert.deepEqual(readdirSync(failed.dir).sort(), ['index.html', 'report.json']);
    assert.match(failed.summary, /Execution error/);
    assert.match(failed.summary, /&lt;details&gt;/);
    assert.doesNotMatch(failed.summary, /<details>|Stryker score/);

    const invalid = await invoke(1, { BLINDSPOT_PACKAGE: '..' });
    assert.deepEqual(invalid.outputs, {});
    assert.match(invalid.summary, /inside the checked-out workspace/);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
});
