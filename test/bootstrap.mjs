import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const read = f => readFileSync(f, 'utf8');
test('bootstrap installs a missing toolchain, distinguishes intent and accepts only the reviewed suite', { timeout: 150_000 }, () => {
  const root = mkdtempSync(path.join(tmpdir(), 'blindspot-initial-'));
  try {
    const src = path.join(root, 'src'), out = path.join(root, '.blindspot');
    mkdirSync(src);
    writeFileSync(path.join(root, 'package.json'), '{"name":"bootstrap-fixture","private":true,"type":"module"}');
    const module = 'src/shipping.ts', file = path.join(root, module), target = path.join(src, 'shipping.blindspot.test.ts');
    const correct = 'export function qualifiesForFreeShipping(subtotal: number) { return subtotal >= 1000; }\n';
    writeFileSync(file, correct.replace('>=', '>'));
    const run = (args, expected = 0) => {
      try {
        const log = execFileSync(process.execPath, [cli, 'bootstrap', module, ...args], { cwd: root, encoding: 'utf8',
          env: { ...process.env, npm_config_prefer_offline: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
        assert.equal(expected, 0, log); return log;
      } catch (err) { assert.equal(err.status, expected, String(err.stdout) + String(err.stderr)); return String(err.stdout); }
    };
    const latest = () => JSON.parse(read(path.join(out, readdirSync(out).filter(s => s.startsWith('bootstrap-')).sort().at(-1), 'bootstrap.json')));
    const rule = ['--requirement', 'Orders of ₱1,000 or more qualify for free shipping.'];
    run(rule, 2); assert.equal(latest().state, 'setup-error');
    run([...rule, '--setup'], 2);
    const conflict = latest();
    assert.equal(conflict.state, 'conflict', JSON.stringify(conflict.diagnostics));
    assert.equal(conflict.first.failed.length, 1);
    assert.equal(conflict.plan.cases[0].expected.returned, true);
    assert.equal(conflict.plan.cases[0].args[0], 1000);
    assert.ok(!existsSync(target));
    run(['--accept', conflict.id], 1);
    writeFileSync(file, correct);
    run(['--requirement', 'Apply the holiday shipping policy.'], 2);
    assert.equal(latest().state, 'needs-clarification');
    writeFileSync(path.join(src, 'shipping.examples.json'), '[{"fn":"qualifiesForFreeShipping","args":[1000],"returns":true}]');
    run([]); assert.equal(latest().plan.basis, 'examples');
    rmSync(path.join(src, 'shipping.examples.json'));
    writeFileSync(file, "import './unavailable-module';\n" + correct);
    run(rule, 2); assert.equal(latest().state, 'setup-error');
    writeFileSync(file, correct);
    run([]); const observed = latest();
    assert.equal(observed.state, 'ready'); assert.equal(observed.plan.basis, 'characterization');
    assert.ok(read(path.join(out, 'bootstrap-' + observed.id, 'candidate.test.ts')).includes('toMatchInlineSnapshot('));
    assert.equal(observed.repeat.passed.length, observed.plan.cases.length);
    writeFileSync(file, correct + '\n'); run(['--accept', observed.id], 1);
    assert.ok(!existsSync(target)); writeFileSync(file, correct);
    run(rule); const preview = latest();
    assert.equal(preview.state, 'ready'); assert.ok(!existsSync(target));
    run(['--accept', preview.id]);
    const accepted = latest();
    const scan = JSON.parse(read(path.join(out, accepted.scanId, 'report.json')));
    assert.equal(scan.state, 'complete'); assert.equal(scan.baseline.passed.length, 2);
    assert.ok(scan.findings.some(f => f.status === 'Killed'));
    assert.equal(read(target), read(path.join(out, 'bootstrap-' + preview.id, 'candidate.test.ts')));
    run(['--accept', preview.id]); assert.equal(latest().scanId, accepted.scanId);
    assert.equal(read(file), correct);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
});
