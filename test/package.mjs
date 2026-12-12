import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const recorded = path.join(repo, 'examples', 'recorded');
const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');

test('the recorded comparison matches the raw engine report and the retained candidate', () => {
  const report = json(path.join(recorded, 'report.json'));
  assert.equal(digest(path.join(recorded, report.raw.file)), report.raw.sha256);
  for (const attempt of report.attempts) {
    const evidence = path.join(recorded, 'verify-' + attempt.id);
    assert.deepEqual(json(path.join(evidence, 'result.json')), attempt);
    assert.equal(digest(path.join(evidence, 'candidate.patch')), attempt.patchHash);
    assert.equal(attempt.fingerprint, report.findings.find(f => f.id === attempt.finding).fingerprint);
  }
  const html = read(path.join(recorded, 'index.html'));
  for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
    assert.ok(existsSync(path.join(recorded, href)), 'Missing offline report link: ' + href);
  }
});

test('the npm tarball supports offline review in a fresh consumer', t => {
  const temp = mkdtempSync(path.join(tmpdir(), 'blindspot-package-'));
  t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
  const npm = (args, cwd) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const pack = JSON.parse(npm(['pack', '--json', '--silent', '--pack-destination', temp], repo));
  const consumer = path.join(temp, 'consumer');
  mkdirSync(consumer);
  writeFileSync(path.join(consumer, 'package.json'), '{"private":true}');
  npm(['install', '--offline', '--no-audit', '--no-fund', path.join(temp, pack[0].filename)], consumer);
  const installed = path.join(consumer, 'node_modules', '@timeqx', 'blindspot');
  for (const name of ['action.yml', 'skills/blindspot-review/SKILL.md', 'src/adapters/python/worker.py']) {
    assert.equal(digest(path.join(installed, name)), digest(path.join(repo, name)));
  }
  const cli = path.join(installed, json(path.join(installed, 'package.json')).bin.blindspot);
  if (process.env.BLINDSPOT_PYTHON) {
    const python = path.join(temp, 'python');
    mkdirSync(python);
    writeFileSync(path.join(python, 'rule.py'), 'def eligible(n): return n >= 100\n');
    const result = execFileSync(process.execPath, [cli, 'bootstrap', 'rule.py', '--requirement', 'eligible(100) => true'],
      { cwd: python, encoding: 'utf8' });
    assert.match(result, /Bootstrap · ready/);
  }
  const run = args => execFileSync(process.execPath, [cli, ...args], { cwd: consumer, encoding: 'utf8' });
  run(['analyze', '--from', path.join(recorded, 'scan.stryker.json')]);
  const reports = path.join(consumer, '.blindspot'), [id] = readdirSync(reports);
  const reviewed = () => json(path.join(reports, id, 'report.json'));
  const original = json(path.join(recorded, 'report.json'));
  assert.equal(reviewed().state, 'imported');
  assert.deepEqual(reviewed().findings, original.findings);
  assert.equal(reviewed().metrics.score, original.metrics.score);
  const [note] = original.notes;
  run(['note', note.finding, '--run', id, '--defer', 'Confirm the rule.']);
  assert.equal(reviewed().notes.at(-1).deferred, 'Confirm the rule.');
  const prompt = run(['prompt', note.finding, '--run', id, '--requirement', note.requirement]);
  assert.ok(prompt.includes(note.requirement));
  assert.equal(reviewed().notes.at(-1).deferred, undefined);
  assert.equal(reviewed().metrics.verifiedTargets, 0);
});
