import path from 'node:path';
import { check, type Finding } from './evidence.js';
import { excluded, safePath, testFile } from './project.js';

export function parsePatch(text: string) {
  check(Buffer.byteLength(text) <= 256_000 && !text.includes('\0'), 'Expected a text patch under 256 KB.');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  let i = 0;
  const diff = lines[i]?.startsWith('diff --git ') ? lines[i++] : undefined;
  if (lines[i] === 'new file mode 100644') i++;
  if (/^index 0+\.\.[0-9a-f]+$/.test(lines[i])) i++;
  check(lines[i++] === '--- /dev/null', 'A candidate patch must add one new regular test file.');
  const target = /^\+\+\+ b\/(.+)$/.exec(lines[i++])?.[1];
  check(target && safePath(target) && testFile(target) && !target.split('/').some(p => excluded.includes(p.toLowerCase())),
    'Expected a relative .test.ts or .spec.ts destination inside the supported project.');
  check(!diff || diff === 'diff --git a/' + target + ' b/' + target, 'Inconsistent patch filenames.');
  const hunk = /^@@ -0,0 \+1(?:,(\d+))? @@$/.exec(lines[i++]);
  check(hunk, 'Expected one addition-only unified diff hunk.');
  let newline = '\n';
  if (lines.at(-1) === '\\ No newline at end of file') { lines.pop(); newline = ''; }
  const added = lines.slice(i);
  check(added.length > 0 && added.length === Number(hunk[1] ?? 1) && added.every(l => l.startsWith('+')),
    'Patch must contain exactly the declared new lines for a single file.');
  return { target, content: added.map(l => l.slice(1)).join('\n') + newline };
}

// Automatic behavioral credit is limited to a direct call with literal inputs and one equality check.
export function directAssertion(candidate: ReturnType<typeof parsePatch>, f: Finding) {
  const lines = candidate.content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length !== 5 || !/^import\s*\{\s*(?:expect\s*,\s*(?:it|test)|(?:it|test)\s*,\s*expect)\s*\}\s*from\s*['"]vitest['"];?$/.test(lines[0])) return false;
  const imported = /^import\s*\{\s*(\w+)\s*\}\s*from\s*['"](\.[./\w-]+)['"];?$/.exec(lines[1]);
  const test = /^(?:it|test)\s*\(\s*(?:'[^'\\]*'|"[^"\\]*")\s*,\s*\(\s*\)\s*=>\s*\{$/;
  const assertion = /^expect\s*\(\s*(\w+)\s*\(([^()]*)\)\s*\)\s*\.\s*toBe\s*\(([^()]*)\);?$/.exec(lines[3]);
  if (!imported || !test.test(lines[2]) || !assertion || assertion[1] !== imported[1] || !/^\}\s*\);?$/.test(lines[4])) return false;
  const module = path.posix.join(path.posix.dirname(candidate.target), imported[2]).replace(/\.(js|ts)$/, '') + '.ts';
  const literal = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?|true|false|null|'[\w .-]*'|"[\w .-]*")$/;
  const args = assertion[2].trim();
  return module === f.file && (!args || args.split(',').every(a => literal.test(a.trim()))) && literal.test(assertion[3].trim());
}
export function classifyKill(fresh: Finding, candidate: ReturnType<typeof parsePatch>, candidateNames: string[]) {
  if (fresh.status === 'Survived' && (fresh.testsCompleted ?? 0) > 0) return 'ineffective';
  if (fresh.status !== 'Killed') return 'inconclusive';
  if (fresh.missingKiller || fresh.killedBy.length !== 1 || fresh.killedBy[0].file !== candidate.target || !candidateNames.includes(fresh.killedBy[0].name)) return 'inconclusive';
  if (directAssertion(candidate, fresh) && /^expected [\s\S]+ to be [\s\S]+\/\/ Object\.is equality$/.test(fresh.reason ?? '')) return 'detected';
  return 'needs-review';
}
export function assertionReason(work: string, candidate: ReturnType<typeof parsePatch>, diagnostic?: string) {
  const line = candidate.content.split('\n').findIndex(s => /^\s*expect\s*\(/.test(s)) + 1;
  const frame = path.join(work, candidate.target).replaceAll('\\', '/') + ':' + line + ':';
  const [first, top] = (diagnostic ?? '').split(/\r?\n/);
  if (first.startsWith('AssertionError: ') && top?.trim().startsWith('at ' + frame)) return first.slice('AssertionError: '.length);
}
