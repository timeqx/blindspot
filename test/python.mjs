import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
function project(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'blindspot-pytest-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const write = (file, contents) => writeFileSync(path.join(root, file), contents);
  const read = (...parts) => readFileSync(path.join(root, ...parts), 'utf8');
  const run = (args, status = 0) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', timeout: 120_000 });
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result.stdout;
  };
  function latest(preview = false) {
    const folder = readdirSync(path.join(root, '.blindspot')).filter(name => name.startsWith('bootstrap-') === preview).sort().at(-1);
    return JSON.parse(read('.blindspot', folder, preview ? 'bootstrap.json' : 'report.json'));
  }
  mkdirSync(path.join(root, 'src'));
  write('pyproject.toml', '[tool.pytest.ini_options]\npythonpath = ["src"]\n');
  return { root, write, read, run, latest };
}

test('pytest bootstrap, Cosmic Ray survivors and independent assertion verification', t => {
  const { root, write, read, run, latest } = project(t);
  mkdirSync(path.join(root, 'tests'));
  write('pyproject.toml', '[tool.pytest.ini_options]\npythonpath = ["src"]\ntestpaths = ["tests"]\n');
  const file = 'src/shop.py', fn = 'qualifies_for_free_shipping';
  const source = 'def ' + fn + '(subtotal: int):\r\n    return subtotal >= 100\r\n\r\ndef unused(x: int):\r\n    return x + 1\r\n';
  const bootstrap = ['bootstrap', file];
  write(file, source.replace('>=', '>'));
  assert.match(run(['doctor']), /pytest.*Python/);
  run([...bootstrap, '--requirement', 'Orders of 100 or more qualify for free shipping.'], 2);
  assert.equal(latest(true).state, 'conflict');
  assert.match(latest(true).diagnostics.join('\n'), /pytest assertion at .*\.py:\d+/);
  write(file, source);
  run(bootstrap);
  const observed = latest(true);
  assert.equal(observed.plan.basis, 'characterization');
  assert.equal(observed.repeat.passed.length, observed.plan.cases.length);
  assert.ok(observed.plan.cases.some(c => c.args[0] === 100 && c.expected.returned));
  write('cases.json', JSON.stringify([80, 120].map(n => ({ fn, args: [n], returns: n >= 100 }))));
  run([...bootstrap, '--examples', 'cases.json']);
  const preview = latest(true);
  assert.equal(preview.state, 'ready');
  assert.equal(preview.target, 'tests/test_shop_blindspot.py');
  assert.equal(existsSync(path.join(root, preview.target)), false);
  assert.match(run([...bootstrap, '--accept', preview.id]), /Cosmic Ray score/);
  const scan = latest();
  assert.equal(scan.adapter.framework, 'pytest');
  assert.equal(scan.baseline.passed.length, 2);
  const [f, uncovered] = scan.findings;
  assert.equal(f.operator, 'ReplaceComparisonOperator_GtE_Gt');
  assert.deepEqual([f.status, f.original, f.replacement, f.coveredBy.length], ['Survived', '>=', '>', 2]);
  assert.deepEqual([uncovered.status, uncovered.original, uncovered.replacement], ['NoCoverage', '+', '-']);
  assert.match(read('.blindspot', scan.id, 'index.html'), /Cosmic Ray score/);
  assert.match(run(['prompt', f.id]), /def test_boundary/);
  const draft = JSON.parse(run(['draft', f.id]));
  assert.equal(JSON.parse(draft.input).attributedTests[0].file, preview.target);
  const verify = ['verify', f.id, '--run', scan.id, '--patch', 'candidate.patch'];
  function candidate(value) {
    write('candidate.patch', ['--- /dev/null', '+++ b/tests/test_boundary.py', '@@ -0,0 +1,4 @@',
      '+from shop import ' + fn, '+', '+def test_boundary():', '+    assert ' + fn + '(' + value + ') is True', ''].join('\n'));
  }
  candidate(120);
  run(verify, 2);
  assert.equal(latest().attempts.at(-1).status, 'ineffective');
  assert.equal(latest().metrics.verifiedTargets, 0);
  candidate(80);
  run(verify, 2);
  assert.equal(latest().attempts.at(-1).status, 'conflict');
  candidate(100);
  assert.match(run(['inspect', f.id, '--patch', 'candidate.patch']), /Eligible assertion shape at line 4/);
  run(verify);
  const attempt = latest().attempts.at(-1);
  assert.equal(attempt.status, 'detected');
  assert.equal(attempt.rounds.length, 2);
  for (const round of attempt.rounds) {
    assert.equal(round.oldMutant.status, 'Survived');
    assert.equal(round.expandedMutant.fingerprint, f.fingerprint);
    assert.deepEqual(round.expandedMutant.killedBy, [{ file: 'tests/test_boundary.py', name: 'test_boundary' }]);
    assert.match(round.replay.failed[0].messages[0], /^pytest assertion at tests\/test_boundary.py:4\nassert False is True/);
    assert.equal(round.replay.diagnostics[0].line, 4);
    assert.equal(round.replay.diagnostics[0].exception, 'AssertionError');
  }
  assert.equal(latest().metrics.verifiedTargets, 1);
  assert.equal(read(file), source);
  assert.equal(existsSync(path.join(root, 'tests/test_boundary.py')), false);
  write(file, source + '\r\n');
  run(verify, 2);
  assert.equal(latest().attempts.at(-1).status, 'stale');
  run(['analyze', '--from', path.join('.blindspot', scan.id, scan.raw.file)]);
  assert.equal(latest().state, 'imported');
  assert.equal(latest().adapter.id, 'python');
  assert.deepEqual(latest().findings, scan.findings);
});

test('pytest separates short-circuit coverage, invalid mutations and collection failures', t => {
  const { write, run, latest } = project(t);
  write('logic.py', 'def within(n):\n    return 0 < n < 10\n\ndef optional(*, flag):\n    return flag\n');
  write('test_logic.py', 'from logic import within\n\ndef test_low():\n    assert not within(-1)\n');
  run(['scan', 'logic.py']);
  const findings = latest().findings.sort((a, b) => a.start.line - b.start.line || a.start.column - b.start.column);
  assert.deepEqual(findings.map(f => f.status), ['Survived', 'NoCoverage', 'CompileError']);
  assert.equal(findings[2].killedBy.length, 0);
  write('test_logic.py', 'from missing_module import within\n');
  run(['scan', 'logic.py'], 2);
  assert.match(latest().baseline.errors.join('\n'), /missing_module/);
  assert.equal(latest().baseline.diagnostics[0].phase, 'collection');
  assert.equal(latest().state, 'incomplete');
  write('pyproject.toml', '[tool.pytest.ini_options]\naddopts = "--collect-only"\n');
  run(['doctor'], 1);
});

test('pytest reports instability and stops a long-running test within budget', t => {
  const { write, run, latest } = project(t);
  write('rule.py', 'def eligible(n): return n >= 100\n');
  write('test_rule.py', 'from pathlib import Path\n\ndef test_unstable():\n    p = Path(".seen")\n    assert not p.exists()\n    p.touch()\n');
  run(['scan', 'rule.py'], 2);
  assert.match(latest().diagnostics.join('\n'), /Baseline changed on repetition/);
  write('test_rule.py', 'import time\n\ndef test_slow(): time.sleep(30)\n');
  run(['scan', 'rule.py', '--budget', '3'], 2);
  assert.equal(latest().state, 'incomplete');
  assert.match(latest().diagnostics.join('\n'), /budget exhausted/);
  assert.ok(latest().elapsedMs < 12_000);
});

test('changed-line selection preserves exact Python coordinates and an appended assertion', t => {
  const { root, write, run, latest } = project(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=.no-hooks', ...args], { cwd: root, stdio: 'pipe' });
  git('init', '-b', 'main');
  const source = 'def limit(n):\n    return "🌏" and n >= 100\n\ndef cost(n):\n    return n + 1\n';
  write('price.py', source.replace('100', '99'));
  write('test_price.py', 'from price import limit\n\ndef test_high():\n    assert limit(120) is True\n');
  git('add', '.');
  git('commit', '-m', 'original');
  write('price.py', source);
  run(['scan', '--since', 'HEAD']);
  const scan = latest();
  assert.equal(scan.findings.length, 1);
  const [finding] = scan.findings;
  assert.equal(finding.original, '>=');
  assert.equal(finding.start.column, source.split('\n')[1].indexOf('>=') + 1);
  assert.equal(finding.coveredBy.length, 1);
  write('append.patch', ['--- a/test_price.py', '+++ b/test_price.py', '@@ -4,0 +5,3 @@',
    '+', '+def test_exact():', '+    assert limit(100) == True', ''].join('\n'));
  run(['verify', finding.id, '--patch', 'append.patch']);
  assert.equal(latest().attempts[0].status, 'detected');
});
