import path from 'node:path';
import { check, type Finding } from './evidence.js';
import { excluded, safePath, testFile } from './project.js';

type PatchedFile = { target: string; original?: string; content: string };
type Candidate = PatchedFile & { files: PatchedFile[] };

function patchFile(lines: string[], cursor: { i: number }, original: string | undefined, test: boolean) {
  const newline = original?.includes('\r\n') ? '\r\n' : '\n';
  const input = original?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const output: string[] = [];
  let pos = 0, changed = false;
  while (lines[cursor.i]?.startsWith('@@ ')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[cursor.i++]);
    check(header, 'Malformed unified diff hunk.');
    let oldCount = Number(header[2] ?? 1), newCount = Number(header[4] ?? 1);
    const start = Number(header[1]) - Number(oldCount > 0);
    check(start >= pos && start <= input.length && start + oldCount <= input.length, 'Patch hunk is outside the original file.');
    for (; pos < start; pos++) output.push(input[pos]);
    check(Number(header[3]) - Number(newCount > 0) === output.length, 'Patch new-line coordinates do not match.');
    while (oldCount || newCount) {
      const row = lines[cursor.i++];
      check(row && /^[ +-]/.test(row), 'Expected the declared lines in the patch hunk.');
      const op = row[0];
      const noNewline = lines[cursor.i] === '\\ No newline at end of file';
      if (noNewline) cursor.i++;
      const value = row.slice(1) + (noNewline ? '' : '\n');
      if (op !== '+') {
        check(oldCount > 0 && input[pos]?.replace(/\r\n$/, '\n') === value, 'Patch context does not match the scanned file.');
        check(op !== '-' || !test, 'Existing test lines must be preserved. Add the new check alongside them.');
        oldCount--;
      }
      if (op !== '-') {
        check(newCount > 0, 'Patch exceeds the declared new lines.');
        output.push(op === ' ' ? input[pos] : row.slice(1) + (noNewline ? '' : newline));
        newCount--;
      }
      if (op !== '+') pos++;
      if (op !== ' ') changed = true;
    }
  }
  check(changed, 'Expected a unified diff hunk with a change.');
  const result = output.concat(input.slice(pos));
  check(result.slice(0, -1).every(s => s.endsWith('\n')), 'A missing newline marker is only valid at end of file.');
  return result.join('');
}

export function parsePatch(text: string, readOriginal: (file: string) => string | undefined = () => undefined): Candidate {
  check(Buffer.byteLength(text) <= 256_000 && !text.includes('\0'), 'Expected a text patch under 256 KB.');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const cursor = { i: 0 }, files: PatchedFile[] = [];
  const seen = new Set<string>();
  while (cursor.i < lines.length) {
    const diff = lines[cursor.i]?.startsWith('diff --git ') ? lines[cursor.i++] : undefined;
    const newMode = lines[cursor.i] === 'new file mode 100644';
    if (newMode) cursor.i++;
    if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: 100644)?$/.test(lines[cursor.i])) cursor.i++;
    const before = lines[cursor.i++];
    const target = /^\+\+\+ b\/(.+)$/.exec(lines[cursor.i++])?.[1];
    check(target && safePath(target) && !target.split('/').some(p => excluded.includes(p.toLowerCase())), 'Invalid patch destination.');
    const test = testFile(target);
    const fixture = /(?:^|\/)(?:tests?|__tests__)\/(?:fixtures|__fixtures__)\/.+\.json$/i.test(target) &&
      !/^(?:package(?:-lock)?|npm-shrinkwrap|(?:ts|js)config(?:\..*)?)\.json$/i.test(path.posix.basename(target));
    check(test || fixture, 'Expected a test file or a JSON test fixture destination.');
    check(!seen.has(target.toLowerCase()), 'Duplicate patch destination.');
    seen.add(target.toLowerCase());
    const added = before === '--- /dev/null';
    check(added || (!newMode && before === '--- a/' + target), 'Patch must add or extend the same regular file.');
    check(!diff || diff === 'diff --git a/' + target + ' b/' + target, 'Inconsistent patch filenames.');
    const original = readOriginal(target);
    check(added === (original === undefined), 'Patch destination disagrees with the scanned files: ' + target);
    const content = patchFile(lines, cursor, original, test);
    if (fixture) JSON.parse(content);
    files.push({ target, original, content });
  }
  const tests = files.filter(file => testFile(file.target));
  check(tests.length === 1, 'A candidate must patch exactly one Vitest test file.');
  return { ...tests[0], files };
}

export const assertionTemplate = `For automatic attribution when the behavior fits, use this standalone layout. Substitute the actual relative module, function, input and expected literal:
import { expect, it } from 'vitest';
import { publicFunction } from '../src/module';
it('checks the boundary', () => {
  expect(publicFunction(100)).toBe(true);
});`;
// Recognize an isolated test or one appended top-level test using the existing imports.
export function directCheck(candidate: Candidate, f: Finding) {
  if (candidate.files.length !== 1) return;
  const { original, content } = candidate;
  const appended = original !== undefined;
  if (appended && (!original.endsWith('\n') || !content.startsWith(original))) return;
  const rows = content.split(/\r?\n/).map((s, i) => ({ text: s.trim(), line: i + 1 })).filter(row => row.text);
  const firstNewLine = appended ? original.split('\n').length : 1;
  const added = rows.filter(r => r.line >= firstNewLine);
  const imports = appended ? rows.filter(r => r.line < firstNewLine && /^import\b/.test(r.text)) : added.slice(0, 2);
  const body = appended ? added : added.slice(2);
  if (imports.length !== 2 || body.length !== 3 || !/^import\s*\{\s*(?:expect\s*,\s*(?:it|test)|(?:it|test)\s*,\s*expect)\s*\}\s*from\s*['"]vitest['"];?$/.test(imports[0].text)) return;
  const imported = /^import\s*\{\s*(\w+)\s*\}\s*from\s*['"](\.[./\w-]+)['"];?$/.exec(imports[1].text);
  const title = /^(?:it|test)\s*\(\s*(?:'([^'\\]+)'|"([^"\\]+)")\s*,\s*\(\s*\)\s*=>\s*\{$/.exec(body[0].text);
  const assertion = /^expect\s*\(\s*(\w+)\s*\(([^()]*)\)\s*\)\s*\.\s*toBe\s*\(([^()]*)\);?$/.exec(body[1].text);
  if (!imported || !title || !assertion || assertion[1] !== imported[1] || !/^\}\s*\);?$/.test(body[2].text)) return;
  const module = path.posix.join(path.posix.dirname(candidate.target), imported[2]).replace(/\.(js|ts)$/, '') + '.ts';
  const literal = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?|true|false|null|'[\w .-]*'|"[\w .-]*")$/;
  const args = assertion[2].trim();
  if (module === f.file && (!args || args.split(',').every(a => literal.test(a.trim()))) && literal.test(assertion[3].trim()))
    return { name: title[1] ?? title[2], line: body[1].line };
}

export function classifyKill(fresh: Finding, target: string, candidateNames: string[], direct?: ReturnType<typeof directCheck>) {
  if (fresh.status === 'Survived' && (fresh.testsCompleted ?? 0) > 0) return 'ineffective';
  if (fresh.status !== 'Killed') return 'inconclusive';
  const [killer] = fresh.killedBy;
  if (fresh.missingKiller || fresh.killedBy.length !== 1 || killer.file !== target || !candidateNames.includes(killer.name)) return 'inconclusive';
  if (direct && killer.name === direct.name && /^expected [\s\S]+ to be [\s\S]+\/\/ Object\.is equality$/.test(fresh.reason ?? '')) return 'detected';
  return 'needs-review';
}
export function assertionReason(work: string, target: string, line: number, diagnostic?: string) {
  const frame = path.join(work, target).replaceAll('\\', '/') + ':' + line + ':';
  const [first, top] = (diagnostic ?? '').split(/\r?\n/);
  if (first.startsWith('AssertionError: ') && top?.trim().startsWith('at ' + frame)) return first.slice('AssertionError: '.length);
}
