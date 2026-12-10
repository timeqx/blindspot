import ts from 'typescript';
import path from 'node:path';
import { check, record } from './evidence.js';

type Entry = { name: string; params: readonly ts.ParameterDeclaration[]; body: ts.Node; docs: string[] };
type Outcome = { returned: unknown } | { threw: string };
export type Example = { fn: string; args: unknown[]; expected?: Outcome };
export type Plan = { cases: Example[]; open: string[]; basis: 'examples' | 'source examples' | 'requirement' | 'characterization' };

function exportsOf(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const entries: Entry[] = [];
  for (const node of tree.statements) {
    if (!ts.canHaveModifiers(node) || !ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const docs = ts.getJSDocTags(node).filter(tag => tag.tagName.text === 'example' && typeof tag.comment === 'string')
      .map(tag => String(tag.comment).trim());
    if (ts.isFunctionDeclaration(node) && node.body && !node.asteriskToken) {
      const name = node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ? 'default' : node.name?.text;
      if (name) entries.push({ name, params: node.parameters, body: node.body, docs });
    }
    if (ts.isVariableStatement(node)) for (const decl of node.declarationList.declarations) {
      const fn = decl.initializer;
      if (ts.isIdentifier(decl.name) && fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && !fn.asteriskToken)
        entries.push({ name: decl.name.text, params: fn.parameters, body: fn.body, docs });
    }
  }
  return entries;
}

function samples(param: ts.ParameterDeclaration, body: ts.Node): unknown[] {
  const kind = param.type?.kind;
  if (kind === ts.SyntaxKind.StringKeyword) return ['', 'example', '  '];
  if (kind === ts.SyntaxKind.BooleanKeyword) return [false, true];
  if (kind === ts.SyntaxKind.ArrayType) return [[]];
  if (kind !== ts.SyntaxKind.NumberKeyword) return [];
  const values = new Set([0, 1, -1]);
  function visit(node: ts.Node) {
    if (ts.isBinaryExpression(node) && /^(?:[<>]=?|===?|!==?)$/.test(node.operatorToken.getText())) {
      const other = node.left.getText() === param.name.getText() ? node.right : node.right.getText() === param.name.getText() ? node.left : undefined;
      if (other && /^-?\d+(?:\.\d+)?$/.test(other.getText())) {
        const n = Number(other.getText());
        for (const v of [n - 1, n, n + 1]) if (Number.isFinite(v) && values.size < 12) values.add(v);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  return [...values];
}

function documentedExample(text: string, entries: Entry[]): Example | undefined {
  const call = /^(\w+)\((.*)\)\s*(?:\/\/\s*)?(=>|throws)\s*(.+)$/s.exec(text);
  if (!call || !entries.some(f => f.name === call[1])) return;
  try {
    const args: unknown[] = JSON.parse('[' + call[2] + ']');
    const value = JSON.parse(call[4]);
    if (call[3] === '=>') return { fn: call[1], args, expected: { returned: value } };
    if (typeof value === 'string') return { fn: call[1], args, expected: { threw: value } };
  } catch { /* Prose and non-JSON examples need an explicit expectation. */ }
}

export function planTests(file: string, source: string, requirement?: string, examples?: unknown): Plan {
  check(requirement === undefined || examples === undefined, 'A test plan requires a single source of expectations.');
  const entries = exportsOf(file, source);
  const cases: Example[] = [], open: string[] = [];
  if (examples !== undefined) {
    check(Array.isArray(examples) && examples.length > 0 && examples.length <= 64, 'Supply 1–64 JSON examples.');
    for (const row of examples) {
      check(record(row) && typeof row.fn === 'string' && entries.some(f => f.name === row.fn) && Array.isArray(row.args) &&
        Object.hasOwn(row, 'returns') !== Object.hasOwn(row, 'throws') && (!Object.hasOwn(row, 'throws') || typeof row.throws === 'string'),
        'Each example needs an exported function name in fn, an args array, and exactly one of returns or throws.');
      cases.push({ fn: row.fn, args: row.args, expected: typeof row.throws === 'string' ? { threw: row.throws } : { returned: row.returns } });
    }
    return { cases, open, basis: 'examples' };
  }
  if (requirement) {
    const explicit = documentedExample(requirement.trim(), entries);
    if (explicit) return { cases: [explicit], open, basis: 'requirement' };
    // A positive eligibility rule only specifies results on the qualifying side.
    const rule = /^\w+ (?:of|aged|with (?:a )?\w+ of) [₱$€£]?(\d+(?:,\d{3})*(?:\.\d+)?) or (more|less) qualify for ([a-z]+(?: [a-z]+)*)\.?$/i.exec(requirement.trim());
    const predicate = rule && entries.find(f => f.name.toLowerCase() === 'qualifiesfor' + rule[3].toLowerCase().replaceAll(' ', '') &&
      f.params.length === 1 && f.params[0].type?.kind === ts.SyntaxKind.NumberKeyword);
    if (rule && predicate) {
      const threshold = Number(rule[1].replaceAll(',', ''));
      check(Number.isSafeInteger(Math.ceil(threshold)) && threshold + 1 > threshold, 'Supply a representable shipping threshold.');
      for (const value of [threshold, threshold + (rule[2].toLowerCase() === 'more' ? 1 : -1)]) cases.push({ fn: predicate.name, args: [value], expected: { returned: true } });
    } else open.push('Rerun with --examples in place of --requirement, supplying the inputs and expected outcomes.');
    return { cases, open, basis: 'requirement' };
  }
  const documented = entries.flatMap(entry => entry.docs);
  if (documented.length) {
    for (const text of documented.slice(0, 64)) {
      const example = documentedExample(text, entries);
      if (example) cases.push(example); else open.push('Translate the source @example into an explicit JSON case.');
    }
    return { cases, open: [...new Set(open)], basis: 'source examples' };
  }
  for (const entry of entries) {
    const values = entry.params.map(param => samples(param, entry.body));
    if (values.some(v => !v.length) || entry.params.some(p => p.dotDotDotToken)) {
      open.push(entry.name + ' needs explicit input examples.'); continue;
    }
    const base = values.map(v => v[0]);
    const inputs = [base];
    for (const [i, choices] of values.entries()) {
      for (const value of choices.slice(1)) inputs.push(base.map((v, j) => j === i ? value : v));
    }
    for (let i = entry.params.length - 1; i >= 0 && (entry.params[i].questionToken || entry.params[i].initializer); i--)
      inputs.push(base.slice(0, i));
    for (const args of inputs) {
      if (cases.length === 64) { open.push('Additional examples exceed the 64-case preview limit.'); break; }
      cases.push({ fn: entry.name, args });
    }
    if (cases.length === 64) break;
  }
  if (!entries.length) open.push('Select a module with an exported function declaration or function-valued variable.');
  return { cases, open, basis: 'characterization' };
}

export const caseName = (c: Example, i: number) => (c.expected ? 'Example ' : 'Observed ') + (i + 1) + ' · ' + c.fn + '(' + c.args.map(a => JSON.stringify(a)).join(', ') + ')';

export function testSource(file: string, plan: Plan) {
  const from = './' + path.posix.basename(file, '.ts');
  const lines = ["import { expect, it } from 'vitest';", 'import * as subject from ' + JSON.stringify(from) + ';', '',
    'async function observe(call: () => unknown) {', '  try { return { returned: await call() }; }',
    '  catch (error) { return { threw: error instanceof Error ? error.message : String(error) }; }', '}', ''];
  plan.cases.forEach((c, i) => {
    // Parsing JSON preserves keys such as __proto__ and allows explicit invalid-input examples.
    const args = JSON.stringify(c.args);
    const argCode = args.includes('"__proto__"') ? 'JSON.parse(' + JSON.stringify(args) + ')' : args;
    const call = 'await observe(() => Reflect.apply(subject[' + JSON.stringify(c.fn) + '], undefined, ' + argCode + '))';
    const expected = JSON.stringify(c.expected);
    const value = expected?.includes('"__proto__"') ? 'JSON.parse(' + JSON.stringify(expected) + ')' : expected;
    lines.push('it(' + JSON.stringify(caseName(c, i)) + ', async () => {',
      '  expect(' + call + ').' + (c.expected ? 'toStrictEqual(' + value + ');' : 'toMatchInlineSnapshot();'), '});', '');
  });
  for (const reason of plan.open) lines.push('it.todo(' + JSON.stringify(reason) + ');');
  return lines.join('\n') + '\n';
}
