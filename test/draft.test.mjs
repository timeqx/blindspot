import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parsePatch } from '../dist/candidate.js';
import { Budget } from '../dist/runner.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const mock = new URL('./fixtures/draft-provider.mjs', import.meta.url).href;
const hash = input => createHash('sha256').update(input).digest('hex');
const fixture = new URL('../examples/recorded/scan.stryker.json', import.meta.url);
function workspace(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'blindspot-draft-test-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function run(args, expected = 0, mode = '', digest = '') {
    const result = spawnSync(process.execPath, ['--import', mock, cli, ...args], { cwd: root, encoding: 'utf8',
      env: { ...process.env, BLINDSPOT_OPENAI_API_KEY: digest ? 'fixture-key' : '', FIXTURE_PREVIEW_HASH: digest, FIXTURE_DRAFT_MODE: mode } });
    assert.equal(result.status, expected, result.stderr || result.stdout);
    return result;
  }
  const raw = JSON.parse(readFileSync(fixture, 'utf8'));
  raw.testFiles['test/other.test.ts'] = { tests: [] };
  raw.testFiles['config/credentials.test.ts'] = { source: 'DO_NOT_SEND', tests: [{ id: 'fake', name: 'excluded' }] };
  raw.files['src/shipping.ts'].mutants.find(m => m.status === 'Survived').coveredBy.push('fake');
  raw.config = { authToken: 'DO_NOT_SEND' };
  writeFileSync(path.join(root,'report.json'),JSON.stringify(raw));
  run(['analyze','--from','report.json']);
  const id = readdirSync(path.join(root,'.blindspot'))[0], dir = path.join(root,'.blindspot',id);
  const review = () => JSON.parse(readFileSync(path.join(dir,'report.json'),'utf8'));
  return { root, run, dir, review, raw };
}
test('draft preview binds transmission to exactly the reviewed evidence, and stores proposals without verification credit', t => {
  const { root, run, dir, review } = workspace(t);
  const preview = () => run(['draft','BS-001']);
  const send = (digest,mode,code = 0) => run(['draft','BS-001','--send',digest],code,mode,digest);
  const initial = preview(), initialHash = hash(initial.stdout);
  assert.ok(initial.stderr.includes(initialHash));
  const input = JSON.parse(JSON.parse(initial.stdout).input);
  assert.equal(input.requirement,null);
  assert.equal(input.attributedTests.length,1);
  assert.equal(input.attributedTests[0].file,'test/shipping.test.ts');
  assert.ok(!initial.stdout.includes('DO_NOT_SEND'));
  assert.equal(review().drafts.length,0);
  assert.match(run(['draft','BS-001','--send',initialHash],1).stderr,/Set BLINDSPOT_OPENAI_API_KEY/);
  assert.match(send(initialHash,'candidate',1).stderr,/unexpected candidate/);
  send(initialHash,'explain');
  assert.equal(review().drafts[0].target,undefined);
  // Even user-supplied terminal controls must be visible in a consent preview.
  const requirement = 'Exactly 100 qualifies.\u202e';
  run(['note','BS-001','--requirement',requirement]);
  assert.match(send(initialHash,'candidate',1).stderr,/confirmation does not match/);
  const next = preview(), digest = hash(next.stdout);
  assert.ok(!next.stdout.includes('\u202e'));
  assert.equal(JSON.parse(JSON.parse(next.stdout).input).requirement,requirement);
  const before = review();
  send(digest,'candidate');
  const after = review(), proposed = after.drafts.at(-1), folder = path.join(dir,'draft-' + proposed.id);
  assert.equal(proposed.requirement,requirement);
  assert.equal(proposed.attribution,'eligible shape');
  assert.ok(JSON.parse(next.stdout).instructions.includes("import { expect, it } from 'vitest'"));
  assert.equal(proposed.requestHash,digest);
  assert.deepEqual(proposed.assumptions,['Subtotal is numeric.']);
  assert.equal(readFileSync(path.join(folder,'request.json'),'utf8'),next.stdout);
  const patch = readFileSync(path.join(folder,'candidate.patch'),'utf8');
  assert.equal(hash(patch),proposed.patchHash);
  assert.equal(parsePatch(patch).target,'test/boundary.test.ts');
  assert.match(run(['inspect','BS-001','--patch',path.join(folder, 'candidate.patch')]).stdout, /Eligible assertion shape/);
  assert.match(run(['prompt','BS-001']).stdout, /report was imported/);
  assert.doesNotMatch(run(['prompt','BS-001']).stdout, /run blindspot verify/);
  assert.equal(existsSync(path.join(root,proposed.target)),false);
  assert.deepEqual(after.metrics,before.metrics);
  assert.deepEqual(after.attempts,before.attempts);
  assert.match(readFileSync(path.join(dir,'index.html'),'utf8'), /&lt;script&gt;draft&lt;\/script&gt;/);
});
test('provider errors and invalid proposals leave the evidence unchanged', t => {
  const { run, review, raw, root } = workspace(t);
  run(['note','BS-001','--requirement','Exactly 100 qualifies.']);
  const digest = hash(run(['draft','BS-001']).stdout);
  const checks = { 'rate-limit': /HTTP 429/, refusal: /declined/, incomplete: /incomplete/, malformed: /malformed/,
    'bad-path': /Invalid or unexpected/, 'edit-source': /destination/, 'existing-test': /already exists/, 'fake-credit': /Invalid explanation/ };
  for (const [mode, expected] of Object.entries(checks)) {
    assert.match(run(['draft','BS-001','--send',digest],1,mode,digest).stderr,expected);
  }
  assert.deepEqual(review().drafts,[]);
  run(['note','BS-001','--requirement','x'.repeat(25000)]);
  assert.match(run(['draft','BS-001'],1).stderr,/input budget/);
  raw.files['config/secrets.ts'] = raw.files['src/shipping.ts'];
  delete raw.files['src/shipping.ts'];
  writeFileSync(path.join(root,'sensitive.json'),JSON.stringify(raw));
  run(['analyze','--from','sensitive.json']);
  assert.match(run(['draft','BS-001'],1).stderr,/configuration and secret files/);
});
test('project subprocesses cannot inherit the Blindspot provider key', async t => {
  const {root} = workspace(t);
  const budget = new Budget(10);
  const name = 'BLINDSPOT_OPENAI_API_KEY';
  const old = process.env[name];
  try {
    process.env[name] = 'fixture-key';
    const result = await budget.run(root,['-e',"process.exit(Number('BLINDSPOT_OPENAI_API_KEY' in process.env))"],root,'env-check');
    assert.equal(result.code,0);
  } finally {
    budget.close();
    if (old === undefined) delete process.env[name]; else process.env[name] = old;
  }
});
