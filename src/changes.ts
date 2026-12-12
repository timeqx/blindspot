import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { check } from './evidence.js';
import { productionFile, read, safePath, scopePath } from './project.js';
import { Budget, projectEnv } from './runner.js';

export type ChangedRange = { file: string; start: number; end: number };
export type ChangeScope = { since: string; refCommit: string; mergeBase: string; path: string; ranges: ChangedRange[] };

async function git(cwd: string, args: string[], budget: Budget, input?: Buffer): Promise<Buffer> {
  budget.check();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const child = execFile('git', ['--no-optional-locks', '--literal-pathspecs', ...args], {
        cwd, windowsHide: true, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024,
        signal: budget.signal, timeout: Math.max(1, budget.deadline - Date.now()),
        env: { ...projectEnv(), GIT_DIFF_OPTS: '--unified=0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }
      }, (error, stdout, stderr) => {
        // A valid no-index patch exits 1 and may also emit a line-ending warning.
        if (!error || (input !== undefined && error.code === 1 && stdout.indexOf('diff --git ') === 0)) resolve(stdout);
        else {
          const reason = args[0] === 'merge-base' && error.code === 1 ? 'No common ancestor available in local history.' :
            stderr.toString().trim().slice(-600) || error.code || error.signal;
          reject(new Error(`Git ${args[0]} failed: ${reason}`));
        }
      });
      child.stdin?.on('error', err => { if ((err as NodeJS.ErrnoException).code !== 'EPIPE') reject(err); });
      child.stdin?.end(input);
    });
  } finally { budget.check(); }
}

export async function changedScope(root: string, work: string, files: Record<string,string>, selected: string, since: string, budget: Budget, eligible = productionFile): Promise<ChangeScope> {
  const scope = scopePath(root, selected) || '.';
  const refCommit = (await git(root, ['rev-parse', '--verify', '--end-of-options', since + '^{commit}'], budget)).toString().trim();
  const mergeBase = (await git(root, ['merge-base', '--all', refCommit, 'HEAD'], budget)).toString().trim();
  check(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(mergeBase), 'Changed-line scanning requires one common ancestor with HEAD.');
  if (!existsSync(path.join(root, scope))) {
    const prior = await git(root, ['ls-tree', '-z', mergeBase, '--', scope], budget);
    check(prior.length, 'Scope does not exist in the checkout or merge base: ' + scope);
  }
  // Discover renames across the package before narrowing to the requested destination.
  const raw = (await git(root, ['diff', '--raw', '-z', '--no-abbrev', '--relative', '--no-ext-diff', '--no-textconv', '--no-color',
    '--find-renames', '--diff-filter=AMRT', mergeBase, '--', '.'], budget)).toString().split('\0');
  const originals = new Map<string, string | null>();
  for (let i = 0; i < raw.length - 1;) {
    const header = /^:(\d{6}) \d{6} ([a-f0-9]+) [a-f0-9]+ ([AMRT])\d*$/.exec(raw[i++]);
    check(header, 'Unexpected Git raw diff record.');
    const oldPath = raw[i++], file = header[3] === 'R' ? raw[i++] : oldPath;
    check(file, 'Missing path in Git raw diff.');
    originals.set(file, header[1].startsWith('100') ? header[2] : null);
  }
  const untracked = await git(root, ['ls-files', '--others', '--exclude-standard', '--exclude=node_modules/', '--exclude=.blindspot/',
    '-z', '--', scope], budget);
  for (const file of untracked.toString().split('\0')) if (file) originals.set(file, null);

  const ranges: ChangedRange[] = [];
  for (const [file, blob] of [...originals].sort(([a], [b]) => a.localeCompare(b))) {
    budget.check();
    if (scope !== '.' && file !== scope && !file.startsWith(scope + '/')) continue;
    if (!Object.hasOwn(files, file) || !eligible(file)) continue;
    check(safePath(file), 'Changed source paths must use plain filenames without glob characters: ' + file);
    if (!blob) {
      const source = read(path.join(work, file));
      if (source.length) ranges.push({ file, start: 1, end: source.split('\n').length - Number(source.endsWith('\n')) });
      continue;
    }
    // Compute new-side coordinates against the frozen input, including for renamed files.
    const original = await git(root, ['cat-file', 'blob', blob], budget);
    const diff = await git(work, ['diff','--no-index','--no-ext-diff','--no-textconv','--text','--no-color',
      '--ignore-cr-at-eol','--unified=0','--inter-hunk-context=0','--','-',file], budget, original);
    for (const hunk of diff.toString().matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
      const start = Number(hunk[1]), count = Number(hunk[2] ?? 1);
      if (count) ranges.push({ file, start, end: start + count - 1 });
    }
  }
  return { since, refCommit, mergeBase, path: scope, ranges };
}
