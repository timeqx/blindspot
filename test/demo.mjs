import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const sample = fileURLToPath(new URL('../examples/shipping/', import.meta.url));
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const exec = promisify(execFile);
const read = f => readFileSync(f, 'utf8');
const json = f => JSON.parse(read(f));
function patch(name, lines) {
  return ['--- /dev/null','+++ b/test/' + name + '.test.ts','@@ -0,0 +1,' + lines.length + ' @@', ...lines.map(l => '+' + l)].join('\n') + '\n';
}
test('shipping CLI and execution controls', { timeout: 240_000 }, async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'blindspot-demo-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  for (const f of ['package.json','package-lock.json','src','test','boundary.patch','wrong.patch','ineffective.patch','append-boundary.patch'])
    cpSync(path.join(sample,f), path.join(root,f), { recursive: true });
  symlinkSync(path.join(sample,'node_modules'), path.join(root,'node_modules'), 'junction');
  const location = (...parts) => path.join(root, ...parts);
  const runCli = async (args, code = 0) => {
    try {
      const result = await exec(process.execPath, [cli,...args], { cwd: root, timeout: 90_000 });
      assert.equal(code, 0, 'Unexpected CLI success: ' + result.stdout);
      return result.stdout;
    } catch (e) { assert.equal(e.code, code, [args.join(' '), e.stdout, e.stderr, e.message].join('\n')); return e.stdout + e.stderr; }
  };
  const newest = () => readdirSync(location('.blindspot')).sort().at(-1);
  const report = id => json(location('.blindspot',id,'report.json'));
  const ship = location('src','shipping.ts'), original = read(ship);
  const fixtureFile = location('test','fixtures','subtotals.json');
  mkdirSync(path.dirname(fixtureFile), { recursive: true });
  writeFileSync(fixtureFile, '[120]\n');
  await runCli(['doctor']);
  await runCli(['scan','src/shipping.ts']);
  const id = newest(), initial = report(id);
  const finding = initial.findings.find(f => f.original === 'subtotal >= 100' && f.replacement === 'subtotal > 100');
  assert.equal(finding.id, 'BS-001'); assert.equal(finding.status,'Survived');
  assert.equal(initial.metrics.score,80); assert.equal(initial.baseline.passed.length,2);
  const checkPatch = async (file, status) => {
    await runCli(['verify', finding.id, '--patch',file,'--run',id], status === 'detected' ? 0 : 2);
    const result = report(id).attempts.at(-1);
    assert.equal(result.status,status,result.message);
    assert.equal(read(ship),original); assert.ok(!existsSync(location('test','boundary.test.ts')));
    return result;
  };
  await t.test('requirement, repeated four-cell comparison and file integrity', async () => {
    const prompt = await runCli(['prompt',finding.id,'--requirement','Exactly 100 qualifies.']);
    assert.match(prompt,/Exactly 100 qualifies/); assert.match(prompt,/charges for shipping/);
    const mock = new URL('./fixtures/draft-provider.mjs', import.meta.url).href;
    const draftArgs = ['--import', mock, cli, 'draft', finding.id, '--run', id];
    const { stdout: preview } = await exec(process.execPath, draftArgs, { cwd: root });
    const digest = createHash('sha256').update(preview).digest('hex');
    await exec(process.execPath, [...draftArgs, '--send', digest], { cwd: root,
      env: { ...process.env, BLINDSPOT_OPENAI_API_KEY: 'fixture-key', FIXTURE_PREVIEW_HASH: digest, FIXTURE_DRAFT_MODE: 'candidate' } });
    const draft = report(id).drafts[0];
    const result = await checkPatch(location('.blindspot', id, 'draft-' + draft.id, 'candidate.patch'), 'detected');
    assert.equal(result.patchHash, draft.patchHash);
    assert.equal(result.rounds.length,2);
    for (const r of result.rounds) {
      assert.equal(r.oldMutant.status,'Survived'); assert.equal(r.oldOriginal.passed.length,2);
      assert.equal(r.expandedOriginal.passed.length,3); assert.equal(r.candidateOriginal.passed.length,1);
      assert.equal(r.expandedMutant.status,'Killed'); assert.equal(r.expandedMutant.killedBy[0].file,'test/boundary.test.ts');
      assert.equal(r.expandedMutant.fingerprint,finding.fingerprint); assert.match(r.expandedMutant.reason,/expected false to be true/);
    }
    assert.equal(report(id).metrics.score,80);
    assert.equal(report(id).metrics.verifiedTargets,1);
  });
  await t.test('wrong expectation and passing ineffective check', async () => {
    await checkPatch('wrong.patch','conflict'); await checkPatch('ineffective.patch','ineffective');
  });
  await t.test('an appended check receives attribution and shared fixture edits retain review evidence', async () => {
    const saved = read(location('test','shipping.test.ts'));
    const appended = read(location('append-boundary.patch')).replace(/\r\n/g, '\n');
    const result = await checkPatch('append-boundary.patch', 'detected');
    for (const round of result.rounds) {
      assert.equal(round.candidateOriginal.passed.length, 1);
      assert.equal(round.expandedOriginal.passed.length, 3);
      assert.equal(round.replay.failed[0].name, 'includes exactly 100 (the threshold)');
    }
    const fixturePatch = ['--- a/test/fixtures/subtotals.json','+++ b/test/fixtures/subtotals.json',
      '@@ -1 +1 @@','-[120]','+[100]',''].join('\n');
    const dataDriven = appended.replace('@@ -8,3 +8,7 @@', '@@ -8,3 +8,8 @@')
      .replace("+it('includes", "+import subtotals from './fixtures/subtotals.json';\n+it('includes")
      .replace('+  expect(qualifiesForFreeShipping(100))', '+  expect(qualifiesForFreeShipping(subtotals[0]))');
    writeFileSync(location('fixture.patch'), dataDriven.trimEnd() + '\n' + fixturePatch);
    const review = await checkPatch('fixture.patch', 'needs-review');
    assert.deepEqual(review.files, ['test/shipping.test.ts','test/fixtures/subtotals.json']);
    assert.equal(review.rounds[1].candidateScope, 'patched-file');
    assert.equal(review.rounds[1].candidateOriginal.passed.length, 3);
    assert.equal(review.rounds[1].expandedMutant.killedBy[0].name, 'includes exactly 100 (the threshold)');
    assert.equal(read(location('test','shipping.test.ts')), saved);
    assert.equal(read(fixtureFile), '[120]\n');
    assert.equal(report(id).metrics.verifiedTargets, 1);
  });
  await t.test('collection failure and opaque candidate attribution', async () => {
    writeFileSync(location('setup.patch'),patch('setup',["throw new Error('setup broke')"]));
    await checkPatch('setup.patch','inconclusive');
    writeFileSync(location('opaque.patch'),read(location('boundary.patch')).replace('+  expect','+  /* review this check */ expect'));
    await checkPatch('opaque.patch','needs-review');
  });
  await t.test('changes to source, old tests and configuration invalidate comparison', async () => {
    for (const file of [ship,location('test/shipping.test.ts'),location('tsconfig.json')]) {
      const before = existsSync(file) ? read(file) : undefined;
      writeFileSync(file,(before ?? '{}') + '\n');
      try {
        assert.match(await runCli(['verify',finding.id,'--patch','boundary.patch','--run',id],2),/stale/);
      } finally { if (before === undefined) rmSync(file); else writeFileSync(file,before); }
    }
  });
  await t.test('import reviews raw evidence without executing project configuration', async () => {
    const config = location('vitest.config.ts');
    writeFileSync(config,"throw new Error('config must never be executed during import')");
    try {
      await runCli(['analyze','--from',location('.blindspot',id,initial.raw.file)]);
      assert.equal(report(newest()).origin,'import');
      assert.match(await runCli(['verify',finding.id,'--patch','boundary.patch'],1),/local scan/);
    } finally { rmSync(config); }
  });
  await t.test('additional behavior corpus and manual equivalence', async () => {
    for (const name of ['orders.ts','orders.test.ts']) cpSync(new URL('./fixtures/'+name,import.meta.url),location('src',name));
    await runCli(['scan','src/orders.ts']);
    const corpus = report(newest());
    const fee = corpus.findings.find(f => f.original === 'subtotal >= 100' && f.replacement === 'subtotal > 100');
    assert.equal(fee.status,'Survived');
    await runCli(['note',fee.id,'--equivalent','Both fee branches return zero.']);
    assert.equal(report(newest()).notes.at(-1).equivalent,'Both fee branches return zero.');
    await runCli(['note',fee.id,'--defer','Await the shipping policy review.']);
    assert.match(read(location('.blindspot',newest(),'index.html')), /Review deferred · Await the shipping policy review/);
    assert.deepEqual(corpus.metrics,report(newest()).metrics);
  });
  await t.test('changed-line scan limits the real engine to two hunks and preserves target verification', async () => {
    const git = (...args) => exec('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',
      '-c','commit.gpgSign=false','-c','core.hooksPath=.no-hooks',...args],{cwd:root});
    await git('init','-b','main');
    writeFileSync(location('.gitignore'), 'node_modules/\n.blindspot/\n');
    const middle = '\nexport function untouched(value: number) {\n  return value * 3;\n}\n';
    const tail = '\nexport function anotherLimit(value: number) {\n  return value > 20;\n}\n';
    writeFileSync(ship,original.replace('>= 100','> 100') + middle + tail);
    await git('add','.'); await git('commit','-m','fixture baseline');
    await runCli(['scan','--since','HEAD']);
    const empty = report(newest());
    assert.equal(empty.state,'no-changes'); assert.deepEqual(empty.scope,[]);
    assert.equal(empty.baseline,undefined); assert.equal(empty.raw,undefined); assert.equal(empty.metrics.score,null);
    await runCli(['scan','--since','missing-ref'],2);
    assert.equal(report(newest()).state,'incomplete');
    try {
      const changed = original + middle + tail.replace('> 20','>= 20');
      writeFileSync(ship,changed);
      await runCli(['scan','src','--since','HEAD']);
      const changedId = newest(), reviewed = report(changedId);
      assert.equal(reviewed.state,'complete'); assert.deepEqual(reviewed.scope,['src/shipping.ts']);
      const lines = changed.split('\n').map((s,i) => s.includes('>=') ? i+1 : 0).filter(Boolean);
      assert.deepEqual(reviewed.changes.ranges,lines.map(n=>({file:'src/shipping.ts',start:n,end:n})));
      assert.deepEqual(json(location('.blindspot',changedId,'scan.config.json')).mutate,lines.map(n=>'src/shipping.ts:'+n+'-'+n));
      assert.ok(lines.every(n=>reviewed.findings.some(f=>f.start.line===n)));
      assert.ok(reviewed.findings.every(f=>lines.includes(f.start.line) && f.start.line===f.end.line));
      const target = reviewed.findings.find(f=>f.status==='Survived' && f.replacement==='subtotal > 100');
      assert.equal(target.fingerprint.length,64);
      await runCli(['verify',target.id,'--patch','boundary.patch','--run',changedId]);
      const verified = report(changedId);
      assert.equal(verified.attempts.at(-1).fingerprint,target.fingerprint);
      assert.equal(verified.attempts.at(-1).status,'detected');
      assert.equal(read(ship),changed);
      assert.match(read(location('.blindspot',changedId,'index.html')),/Changed lines since HEAD/);
    } finally { writeFileSync(ship,original); }
  });
  await t.test('empty, unstable and interrupted baselines remain incomplete', async () => {
    const config = location('vitest.config.ts');
    writeFileSync(config,"export default {test:{include:['absent/**/*.test.ts']}}");
    await runCli(['scan','src/shipping.ts'],2); assert.equal(report(newest()).state,'incomplete');
    rmSync(config);
    writeFileSync(location('test/unstable.test.ts'),[
      "import { it, expect } from 'vitest'; import { existsSync, writeFileSync } from 'node:fs';",
      "it('changes on repetition', () => { const prior=existsSync('.seen'); writeFileSync('.seen','1'); expect(prior).toBe(false); });"
    ].join('\n'));
    await runCli(['scan','src/shipping.ts'],2);
    assert.equal(report(newest()).baseline.pass,true); assert.equal(report(newest()).baselineRepeat.pass,false);
    assert.ok(!existsSync(location('.seen'))); rmSync(location('test/unstable.test.ts'));
    writeFileSync(location('test/slow.test.ts'),"import { it } from 'vitest'; it('waits', () => new Promise(r => setTimeout(r, 15000)), 20000);");
    await runCli(['scan','src/shipping.ts','--budget','2'],2);
    assert.match(report(newest()).diagnostics.join(' '),/budget exhausted/i);
    assert.equal(report(newest()).findings.length,0);
    if (process.platform !== 'win32') {
      const child = spawn(process.execPath,[cli,'scan','src/shipping.ts'],{cwd:root,stdio:'ignore'});
      const exited = new Promise((resolve,reject) => { child.once('close',resolve); child.once('error',reject); });
      const prev = newest();
      for(let i=0; i<100 && (newest()===prev || !existsSync(location('.blindspot',newest(),'baseline.command.json'))); i++) await delay(50);
      child.kill('SIGTERM'); assert.equal(await exited,2);
      assert.match(report(newest()).diagnostics.join(' '),/Interrupted by signal/);
    }
    assert.equal(read(ship),original);
  });
});
