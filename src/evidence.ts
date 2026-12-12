import { createHash } from 'node:crypto';

export const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export const statuses = ['Survived', 'NoCoverage', 'Killed', 'Timeout', 'CompileError', 'RuntimeError', 'Ignored', 'Pending'] as const;
export type Status = typeof statuses[number];
type Position = { line: number; column: number };
export type TestRef = { file: string; name: string };
export type Finding = {
  id: string; engineId: string; file: string; sourceHash: string; original: string; replacement?: string;
  start: Position; end: Position; operator: string; status: Status; reason?: string;
  fingerprint?: string; killedBy: TestRef[]; coveredBy: TestRef[]; missingKiller?: boolean; testsCompleted?: number;
};
function position(value: unknown): Position {
  check(record(value) && Number.isSafeInteger(value.line) && Number.isSafeInteger(value.column) &&
    Number(value.line) > 0 && Number(value.column) > 0, 'Invalid one-based mutation location.');
  return { line: Number(value.line), column: Number(value.column) };
}
function offset(lines: string[], starts: number[], p: Position) {
  const line = lines[p.line - 1];
  check(line !== undefined && p.column <= line.replace(/\r$/, '').length + 1, 'Mutation location outside recorded source.');
  return starts[p.line - 1] + p.column - 1;
}
export function parseReport(input: unknown) {
  check(record(input) && input.schemaVersion === '1.0' && record(input.files), 'Expected a mutation report with schemaVersion 1.0 and a files object.');
  const sources: Record<string, string> = Object.create(null);
  const testSources: Record<string, string | undefined> = Object.create(null);
  const tests = new Map<string, TestRef>();
  if (input.testFiles !== undefined) {
    check(record(input.testFiles), 'Invalid testFiles in mutation report.');
    for (const [file, item] of Object.entries(input.testFiles)) {
      check(record(item) && Array.isArray(item.tests), 'Invalid reported test file.');
      testSources[file] = typeof item.source === 'string' ? item.source : undefined;
      for (const test of item.tests) {
        check(record(test) && typeof test.id === 'string' && typeof test.name === 'string' && !tests.has(test.id), 'Invalid or duplicate reported test identity.');
        tests.set(test.id, { file, name: test.name });
      }
    }
  }
  function refs(value: unknown) {
    if (value === undefined) return [];
    check(Array.isArray(value) && value.every(id => typeof id === 'string'), 'Invalid test attribution list.');
    return value.flatMap(id => tests.has(id) ? [tests.get(id)!] : []);
  }
  const findings: Finding[] = [];
  for (const [file, entry] of Object.entries(input.files).sort(([a], [b]) => a.localeCompare(b))) {
    check(record(entry) && typeof entry.source === 'string' && Array.isArray(entry.mutants), 'Missing source or mutants for ' + file);
    const source = sources[file] = entry.source;
    const sourceHash = hash(source);
    const lines = source.split('\n');
    let cursor = 0;
    const starts = lines.map(line => { const start = cursor; cursor += line.length + 1; return start; });
    for (const m of entry.mutants) {
      check(record(m) && typeof m.id === 'string' && typeof m.mutatorName === 'string' && record(m.location) &&
        statuses.includes(m.status as Status), 'Invalid mutation identity, location or status in ' + file);
      check(m.replacement === undefined || typeof m.replacement === 'string', 'Invalid replacement.');
      const start = position(m.location.start), end = position(m.location.end);
      const a = offset(lines, starts, start), b = offset(lines, starts, end);
      check(a <= b, 'Reversed mutation range.');
      const fingerprint = m.replacement === undefined ? undefined :
        hash(JSON.stringify([file, sourceHash, start, end, m.mutatorName, m.replacement]));
      findings.push({ id: '', engineId: m.id, file, sourceHash, original: source.slice(a, b), replacement: m.replacement,
        start, end, operator: m.mutatorName, status: m.status as Status, fingerprint,
        reason: typeof m.statusReason === 'string' ? m.statusReason : undefined,
        killedBy: refs(m.killedBy), coveredBy: refs(m.coveredBy),
        missingKiller: Array.isArray(m.killedBy) && m.killedBy.some(id => !tests.has(id)) || undefined,
        testsCompleted: typeof m.testsCompleted === 'number' ? m.testsCompleted : undefined });
    }
  }
  findings.sort((a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status));
  findings.forEach((f, i) => { f.id = 'BS-' + String(i + 1).padStart(3, '0'); });
  return { findings, sources, testSources };
}
export function metrics(findings: Finding[]) {
  const counts = Object.fromEntries(statuses.map(status => [status, 0])) as Record<Status, number>;
  for (const f of findings) counts[f.status]++;
  const detected = counts.Killed + counts.Timeout;
  const valid = detected + counts.Survived + counts.NoCoverage;
  return { counts, score: valid ? 100 * detected / valid : null };
}
export function materialize(source: string, f: Pick<Finding, 'sourceHash' | 'original' | 'replacement' | 'start' | 'end'>) {
  check(hash(source) === f.sourceHash && f.replacement !== undefined, 'Replay requires the exact recorded source and replacement.');
  const lines = source.split('\n');
  let cursor = 0;
  const starts = lines.map(line => { const start = cursor; cursor += line.length + 1; return start; });
  const a = offset(lines, starts, f.start), b = offset(lines, starts, f.end);
  check(source.slice(a,b) === f.original, 'Replay expression differs from the recorded mutation.');
  return source.slice(0,a) + f.replacement + source.slice(b);
}
export function boundaryExample(f: Finding) {
  const boundary = /^(.+?)\s*(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(f.original);
  if (boundary && f.replacement) {
    const [, value, op, limit] = boundary;
    const other = op.endsWith('=') ? op[0] : op + '=';
    if (f.replacement.replace(/\s/g, '') === (value + other + limit).replace(/\s/g, ''))
      return { expression: value.trim(), limit };
  }
}
export function question(f: Finding) {
  const example = boundaryExample(f);
  if (example) return `Should exactly ${example.limit} satisfy this condition?`;
  if (f.operator === 'ArithmeticOperator' || f.operator.startsWith('ReplaceBinaryOperator_')) return 'Which input distinguishes these two calculations?';
  if (f.operator === 'BlockStatement') return 'Which observable result requires this block to run?';
  if (/Conditional|Logical|Equality|ReplaceComparisonOperator/.test(f.operator)) return 'When should this condition change the outcome?';
  return 'What observable behavior distinguishes these versions?';
}
export const interpretations: Record<Status, string> = {
  Killed: 'At least one test detected the change.', Survived: 'The executed tests missed this change.',
  NoCoverage: 'The engine recorded no coverage. Check test selection and instrumentation.',
  Timeout: 'Execution exceeded the mutation timeout.', CompileError: 'The mutation could not compile.',
  RuntimeError: 'Execution failed before a comparison was established.', Ignored: 'The engine excluded this mutation.',
  Pending: 'The engine has no final outcome.'
};
