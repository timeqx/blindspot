import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { changedScope } from '../dist/changes.js';
import { Budget } from '../dist/runner.js';

function repo(t) {
  const top = mkdtempSync(path.join(tmpdir(), 'blindspot-git-test-'));
  t.after(() => rmSync(top, { recursive: true, force: true, maxRetries: 4 }));
  const root = path.join(top, 'pkg');
  mkdirSync(root);
  function write(file, source) {
    mkdirSync(path.dirname(path.join(root,file)), { recursive: true });
    writeFileSync(path.join(root,file), source);
  }
  const git = (...args) => execFileSync('git', ['-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgSign=false','-c','core.hooksPath=.no-hooks',...args], { cwd: top, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
  git('init','-b','main');
  git('config','core.autocrlf','false');
  const budget = new Budget(30);
  t.after(() => budget.close());
  function changes(scope = '.', since = 'HEAD') {
    const files = readdirSync(root, { recursive: true }).map(p => p.split(path.sep).join('/'));
    return changedScope(root,root,Object.fromEntries(files.map(f => [f,'snapshot'])),scope,since,budget);
  }
  return { root, write, git, changes, top };
}
test('branch merge base, index, working tree and nonignored new files produce exact inclusive ranges', async t => {
  const { root, write, git, changes, top } = repo(t);
  const version = (a,b,c) => ['// first',a,'// gap one',b,'// gap two',c,'// last'].join('\n')+'\n';
  write('src/rules.ts', version('A','B','C'));
  write('src/upstream.ts', 'base\n');
  write('src/old.ts', 'remove\n');
  write('src/trim.ts','line one\nremove me\nline three\n');
  write('src/pure.ts','same body\n');
  write('src/original.ts', Array.from({length:12}, (_,i) => 'line ' + i + '\n').join(''));
  write('.gitignore', 'ignored.ts\n');
  git('add','.'); git('commit','-m','base');
  const base = git('rev-parse','HEAD');
  assert.deepEqual((await changes()).ranges, []);
  git('branch','feature');
  write('src/upstream.ts','upstream only\n');
  git('add','.'); git('commit','-m','main advances');
  const main = git('rev-parse','HEAD');
  git('switch','feature');
  write('src/rules.ts',version('A1','B','C'));
  git('add','.'); git('commit','-m','first change');
  write('src/rules.ts',version('A1','B1','C'));
  write('src/staged.ts','one\ntwo\n');
  git('add','pkg/src');
  write('src/rules.ts',version('A1','B1','C1'));
  write('src/new file.ts','x\r\ny');
  write('src/live.test.ts','test');
  write('src/ignored.ts','ignored');
  write('src/empty.ts','');
  write('src/trim.ts','line one\nline three\n');
  write('outside.ts','package root\n');
  writeFileSync(path.join(top,'outside-repo-scope.ts'),'repo root\n');
  git('rm','pkg/src/old.ts');
  git('mv','pkg/src/pure.ts','pkg/src/moved.ts');
  git('mv','pkg/src/original.ts','pkg/src/renamed.ts');
  write('src/renamed.ts', readFileSync(path.join(root,'src/renamed.ts'),'utf8').replace('line 4','new line 4'));
  const result = await changes('src','main');
  assert.equal(result.mergeBase,base); assert.equal(result.refCommit,main);
  assert.equal(result.path,'src'); assert.equal(result.since,'main');
  assert.deepEqual(result.ranges.map(({file,start,end}) => [file,start,end]), [
    ['src/new file.ts',1,2], ['src/renamed.ts',5,5], ['src/rules.ts',2,2],
    ['src/rules.ts',4,4], ['src/rules.ts',6,6], ['src/staged.ts',1,2]
  ]);
  assert.deepEqual((await changes('src/rules.ts')).ranges.map(r=>r.start), [4,6]);
  assert.deepEqual((await changes('src/old.ts','main')).ranges, []);
  assert.deepEqual((await changes('src/moved.ts','main')).ranges, []);
  assert.deepEqual((await changes('src/renamed.ts','main')).ranges, [{file:'src/renamed.ts',start:5,end:5}]);
  assert.deepEqual((await changes('.','main')).ranges.filter(r=>!r.file.startsWith('src/')), [{file:'outside.ts',start:1,end:1}]);
});
test('invalid refs and paths fail; checkout CRLFs and deleted-only hunks add no lines', async t => {
  const { root, write, git, changes } = repo(t);
  write('flags.ts','A\nB\nC\n'); git('add','.'); git('commit','-m','base');
  write('flags.ts','A\r\nC\r\n');
  const savedOptions = process.env.GIT_DIFF_OPTS;
  try {
    process.env.GIT_DIFF_OPTS = '--unified=5';
    assert.deepEqual((await changes()).ranges,[]);
  } finally {
    if (savedOptions === undefined) delete process.env.GIT_DIFF_OPTS; else process.env.GIT_DIFF_OPTS = savedOptions;
  }
  await assert.rejects(changes('.','nonexistent-base'),/rev-parse failed/);
  await assert.rejects(changes('.','--all'),/rev-parse failed/);
  await assert.rejects(changes('../'),/inside the project/);
  await assert.rejects(changes('typo.ts'),/does not exist/);
  const incompleteCopy = path.join(root,'empty-copy');
  mkdirSync(incompleteCopy);
  const budget = new Budget(10);
  try {
    await assert.rejects(changedScope(root,incompleteCopy,{'flags.ts':'snapshot'},'.','HEAD',budget),/Git diff failed/);
  } finally { budget.close(); }
  git('config','core.autocrlf','true');
  write('flags.ts','A\nchanged\nC\n');
  assert.deepEqual((await changes()).ranges,[{file:'flags.ts',start:2,end:2}]);
});
