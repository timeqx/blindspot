import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('the public npm executable generates, accepts and mutation-tests the first suite', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'blindspot-published-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const read = (...parts) => JSON.parse(readFileSync(path.join(root, ...parts), 'utf8'));
  const npm = args => {
    const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, encoding: 'utf8', timeout: 180_000 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout + result.stderr);
  };
  writeFileSync(path.join(root, 'package.json'), '{"private":true,"type":"module"}');
  copyFileSync(new URL('../examples/shipping/src/shipping.ts', import.meta.url), path.join(root, 'shipping.ts'));
  const expected = process.env.BLINDSPOT_RELEASE_VERSION;
  if (expected !== undefined) assert.match(expected, /^\d+\.\d+\.\d+$/, 'Supply an exact release version.');
  npm(['install', '--save-dev', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-online',
    '--registry=https://registry.npmjs.org', '@timeqx/blindspot@' + (expected ?? 'latest')]);
  const installed = read('node_modules', '@timeqx', 'blindspot', 'package.json');
  assert.equal(installed.name, '@timeqx/blindspot');
  if (expected !== undefined) assert.equal(installed.version, expected);
  t.diagnostic('Installed ' + installed.name + '@' + installed.version);

  const bootstrap = ['exec', '--no', '--', 'blindspot', 'bootstrap', 'shipping.ts'];
  npm([...bootstrap, '--setup', '--requirement', 'Orders of 100 or more qualify for free shipping.']);
  const previews = readdirSync(path.join(root, '.blindspot')).filter(name => name.startsWith('bootstrap-'));
  assert.equal(previews.length, 1);
  const preview = () => read('.blindspot', previews[0], 'bootstrap.json');
  const ready = preview();
  assert.equal(ready.state, 'ready');
  assert.equal(ready.plan.basis, 'requirement');
  assert.ok(!existsSync(path.join(root, ready.target)));

  npm([...bootstrap, '--accept', ready.id]);
  assert.equal(readFileSync(path.join(root, ready.target), 'utf8'),
    readFileSync(path.join(root, '.blindspot', previews[0], 'candidate.test.ts'), 'utf8'));
  const scan = read('.blindspot', preview().scanId, 'report.json');
  assert.equal(scan.state, 'complete');
  assert.equal(scan.baseline.passed.length, 2);
  assert.ok(scan.findings.some(f => f.replacement === 'subtotal > 100' && f.status === 'Killed'));
  assert.ok(scan.findings.some(f => f.status === 'Survived'));
});
