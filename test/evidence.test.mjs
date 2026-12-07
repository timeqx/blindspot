import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyKill, directAssertion, parsePatch } from '../dist/candidate.js';
import { metrics, parseReport, question, statuses } from '../dist/evidence.js';
import { render, start } from '../dist/report.js';
import { selectScope } from '../dist/project.js';

const source = 'function qualifiesForFreeShipping(subtotal) {\r\n  return subtotal >= 100;\r\n}\r\n';
function raw(status = 'Survived') {
  return { schemaVersion:'1.0', files:{ 'src/shipping.ts':{source, mutants:[{
    id:'77',mutatorName:'EqualityOperator',replacement:'subtotal > 100',status,location:{start:{line:2,column:10},end:{line:2,column:25}},testsCompleted:2
  }]}}};
}
const parse = r => parseReport(r).findings[0];
const bytes = readFileSync(new URL('../examples/shipping/boundary.patch',import.meta.url),'utf8');
const candidate = parsePatch(bytes);

test('identity uses exact source, replacement, operator, file and coordinates across engine IDs', () => {
  const r = raw(), f = parse(r), m = r.files[f.file].mutants[0];
  assert.equal(f.original,'subtotal >= 100'); assert.match(question(f),/exactly 100/);
  m.id = 'reassigned'; m.status = 'Killed';
  assert.equal(parse(r).fingerprint,f.fingerprint);
  for (const key of ['replacement','mutatorName']) {
    const old = m[key]; m[key] = 'another';
    assert.notEqual(parse(r).fingerprint,f.fingerprint); m[key] = old;
  }
  r.files[f.file].source += '\n'; assert.notEqual(parse(r).fingerprint,f.fingerprint);
  delete m.replacement; assert.equal(parse(r).fingerprint,undefined);
  m.location.start.column = 900; assert.throws(() => parse(r),/outside/);
  assert.throws(() => parseReport({schemaVersion:'9',files:{}}),/schemaVersion/);
  assert.throws(() => parse(raw('BadStatus')),/status/);
});
test('native denominator and each raw status survive report normalization', () => {
  const result = metrics(statuses.map(s => parse(raw(s))));
  assert.equal(result.score,50);
  for (const s of statuses) assert.equal(result.counts[s],1);
  assert.equal(metrics([]).score,null);
  assert.equal(metrics([parse(raw('CompileError'))]).score,null);
});
test('patch parser accepts CRLF and rejects traversal, aliases, extra hunks and edits', () => {
  assert.deepEqual(parsePatch(bytes.replace(/\r?\n/g,'\r\n')),candidate);
  for (const name of ['../x.test.ts','C:/x.test.ts','node_modules/x.test.ts','.git/x.test.ts','foo\\x.test.ts','con.test.ts','a:stream.test.ts','src/shipping.ts']) {
    assert.throws(() => parsePatch(bytes.replaceAll('test/boundary.test.ts',name)),/destination/);
  }
  for (const bad of [bytes.replace('/dev/null','a/test/old.ts'),bytes + '\n--- /dev/null',bytes.replace('+1,6','+1,8'),bytes.replace('100644','120000')])
    assert.throws(() => parsePatch(bad));
});
test('unknown killers, other tests, runner errors and opaque candidate failures cannot earn automatic credit', () => {
  const r = raw('Killed'), m = r.files['src/shipping.ts'].mutants[0];
  r.testFiles = { [candidate.target]: {tests:[{id:'1',name:'boundary'}]}, 'test/old.ts': {tests:[{id:'2',name:'boundary'}]} };
  m.killedBy = ['1']; m.statusReason = 'expected false to be true // Object.is equality';
  const classify = () => classifyKill(parse(r),candidate,['boundary']);
  assert.ok(directAssertion(candidate,parse(r))); assert.equal(classify(),'detected');
  for (const ids of [[],['2'],['1','2'],['unknown','1']]) { m.killedBy = ids; assert.equal(classify(),'inconclusive'); }
  m.killedBy = ['1']; delete m.statusReason; assert.equal(classify(),'needs-review');
  for (const status of ['Timeout','NoCoverage','RuntimeError','CompileError','Pending','Ignored']) {
    m.status = status; assert.equal(classify(),'inconclusive');
  }
  m.status = 'Survived'; assert.equal(classify(),'ineffective'); m.testsCompleted = 0; assert.equal(classify(),'inconclusive');
});
test('scope includes ordinary production sources and omits test/generated/config inputs', () => {
  const files = Object.fromEntries(['src/app.ts','src/app.test.ts','src/app.d.ts','src/a.generated.ts','src/__tests__/helper.ts','src/vite.config.ts','lib/other.ts'].map(k=>[k,'hash']));
  assert.deepEqual(selectScope(process.cwd(),'src',files),['src/app.ts']);
  assert.throws(()=>selectScope(process.cwd(),'../',files),/inside/);
});
test('the offline report escapes imported source and diagnostics and has no executable markup', t => {
  const root = mkdtempSync(path.join(tmpdir(),'blindspot-render-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {dir,run} = start(root,'import'), r = raw();
  r.files['src/shipping.ts'].mutants[0].replacement = '</pre><script>alert(1)</script>';
  run.state = 'imported'; run.findings = parseReport(r).findings; run.diagnostics = ['<img src=x>'];
  render(dir,run);
  const html = readFileSync(path.join(dir,'index.html'),'utf8');
  assert.doesNotMatch(html,/<script|<img/i); assert.match(html,/&lt;script&gt;/);
  assert.match(html,/Content-Security-Policy/); assert.equal(JSON.parse(readFileSync(path.join(dir,'report.json'))).metrics.lineCoverage,null);
});
