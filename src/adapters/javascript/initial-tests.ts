import ts from 'typescript';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { check, record } from '../../evidence.js';
import type { Framework } from './project.js';

import { caseName, type Example, type Plan } from '../../core/plan.js';

type Entry = { name: string; params: readonly ts.ParameterDeclaration[]; body: ts.Node; docs: string[] };

function documentedCases(node: ts.Node) {
  return ts.getJSDocTags(node).filter(tag => tag.tagName.text === 'example' && typeof tag.comment === 'string')
    .map(tag => String(tag.comment).trim());
}

function exportsOf(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const entries: Entry[] = [];
  const locals = new Map<string, Entry>();
  for (const node of tree.statements) {
    const exported = ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
    const docs = documentedCases(node);
    if (ts.isFunctionDeclaration(node) && node.body && !node.asteriskToken) {
      const name = node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ? 'default' : node.name?.text;
      if (name) {
        const entry = { name, params: node.parameters, body: node.body, docs };
        locals.set(name, entry);
        if (exported) entries.push(entry);
      }
    }
    if (ts.isVariableStatement(node)) for (const decl of node.declarationList.declarations) {
      const fn = decl.initializer;
      if (ts.isIdentifier(decl.name) && fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && !fn.asteriskToken) {
        const entry = { name: decl.name.text, params: fn.parameters, body: fn.body, docs };
        locals.set(entry.name, entry);
        if (exported) entries.push(entry);
      }
    }
  }
  function add(name: string, value: ts.Expression, docs: string[]) {
    const fn = ts.isIdentifier(value) ? locals.get(value.text) : undefined;
    if (fn) entries.push({ ...fn, name, docs: [...fn.docs, ...docs] });
    else if ((ts.isArrowFunction(value) || ts.isFunctionExpression(value)) && !value.asteriskToken)
      entries.push({ name, params: value.parameters, body: value.body, docs });
  }
  for (const node of tree.statements) {
    if (ts.isExportAssignment(node) && !node.isExportEquals) {
      add('default', node.expression, documentedCases(node)); continue;
    }
    if (ts.isExportDeclaration(node) && !node.moduleSpecifier && !node.isTypeOnly &&
      node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const spec of node.exportClause.elements) {
        const local = locals.get((spec.propertyName ?? spec.name).text);
        if (!spec.isTypeOnly && local) entries.push({ ...local, name: spec.name.text });
      }
      continue;
    }
    if (!ts.isExpressionStatement(node) || !ts.isBinaryExpression(node.expression) ||
      node.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
    const { left, right } = node.expression;
    const target = left.getText();
    const docs = documentedCases(node);
    if (target === 'module.exports' && ts.isObjectLiteralExpression(right)) {
      for (const p of right.properties) {
        if (ts.isShorthandPropertyAssignment(p)) add(p.name.text, p.name, docs);
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) add(p.name.text, p.initializer, docs);
        if (ts.isMethodDeclaration(p) && ts.isIdentifier(p.name) && p.body && !p.asteriskToken)
          entries.push({ name: p.name.text, params: p.parameters, body: p.body, docs: [...docs, ...documentedCases(p)] });
      }
    } else if (target === 'module.exports') add('default', right, docs);
    else if (ts.isPropertyAccessExpression(left) && ['exports', 'module.exports'].includes(left.expression.getText()))
      add(left.name.text, right, docs);
  }
  return entries;
}

function samples(param: ts.ParameterDeclaration, body: ts.Node, javascript: boolean): unknown[] {
  const kind = (param.type ?? ts.getJSDocType(param))?.kind;
  if (kind === ts.SyntaxKind.StringKeyword) return ['', 'example', '  '];
  if (kind === ts.SyntaxKind.BooleanKeyword) return [false, true];
  if (kind === ts.SyntaxKind.ArrayType) return [[]];
  if (kind !== undefined && kind !== ts.SyntaxKind.NumberKeyword) return [];
  const values = new Set([0, 1, -1]);
  let numeric = kind === ts.SyntaxKind.NumberKeyword;
  function visit(node: ts.Node) {
    if (ts.isBinaryExpression(node) && /^(?:[<>]=?|===?|!==?)$/.test(node.operatorToken.getText())) {
      const other = node.left.getText() === param.name.getText() ? node.right : node.right.getText() === param.name.getText() ? node.left : undefined;
      if (other && /^-?\d+(?:\.\d+)?$/.test(other.getText())) {
        numeric = true;
        const n = Number(other.getText());
        for (const v of [n - 1, n, n + 1]) if (Number.isFinite(v) && values.size < 12) values.add(v);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  if (numeric) return [...values];
  return javascript && ts.isIdentifier(param.name) ? [0, 1, '', null] : [];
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
      f.params.length === 1 && (f.params[0].type?.kind === ts.SyntaxKind.NumberKeyword ||
        (!file.endsWith('.ts') && !f.params[0].type)));
    if (rule && predicate) {
      const threshold = Number(rule[1].replaceAll(',', ''));
      check(Number.isSafeInteger(Math.ceil(threshold)) && threshold + 1 > threshold, 'Supply a representable shipping threshold.');
      for (const value of [threshold, threshold + (rule[2].toLowerCase() === 'more' ? 1 : -1)]) cases.push({ fn: predicate.name, args: [value], expected: { returned: true } });
    } else open.push('Rerun with --examples in place of --requirement, supplying the inputs and expected outcomes.');
    return { cases, open, basis: 'requirement' };
  }
  const documented = [...new Set(entries.flatMap(entry => entry.docs))];
  if (documented.length) {
    for (const text of documented.slice(0, 64)) {
      const example = documentedExample(text, entries);
      if (example) cases.push(example); else open.push('Translate the source @example into an explicit JSON case.');
    }
    return { cases, open: [...new Set(open)], basis: 'source examples' };
  }
  for (const entry of entries) {
    const values = entry.params.map(param => samples(param, entry.body, !file.endsWith('.ts')));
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

export function testSource(file: string, plan: Plan, framework: Framework = 'vitest', root?: string) {
  const tsFile = file.endsWith('.ts');
  const from = JSON.stringify('./' + path.posix.basename(file, tsFile ? '.ts' : ''));
  const commonModule = file.endsWith('.cjs') || file.endsWith('.js') && root &&
    JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).type !== 'module';
  const common = framework === 'jest' && commonModule;
  const api = framework === 'jest' ? '@jest/globals' : 'vitest';
  const lines = [common ? "const { expect, it } = require('@jest/globals');" : "import { expect, it } from '" + api + "';",
    common ? 'const subject = require(' + from + ');' : 'import * as subject from ' + from + ';', '',
    'async function observe(call' + (tsFile ? ': () => unknown' : '') + ') {', '  try { return { returned: await call() }; }',
    '  catch (error) { return { threw: error instanceof Error ? error.message : String(error) }; }', '}', ''];
  plan.cases.forEach((c, i) => {
    // Parsing JSON preserves keys such as __proto__ and allows explicit invalid-input examples.
    const args = JSON.stringify(c.args);
    const argCode = args.includes('"__proto__"') ? 'JSON.parse(' + JSON.stringify(args) + ')' : args;
    const member = 'subject[' + JSON.stringify(c.fn) + ']';
    let callable = member;
    if (common && c.fn === 'default') callable = '(' + member + ' ?? subject)';
    else if (!common && commonModule && c.fn !== 'default') callable = '(' + member + ' ?? subject.default?.[' + JSON.stringify(c.fn) + '])';
    const call = 'await observe(() => Reflect.apply(' + (tsFile ? callable : 'fn') + ', undefined, ' + argCode + '))';
    const expected = JSON.stringify(c.expected);
    const value = expected?.includes('"__proto__"') ? 'JSON.parse(' + JSON.stringify(expected) + ')' : expected;
    lines.push('it(' + JSON.stringify(caseName(c, i)) + ', async () => {',
      ...(tsFile ? [] : ['  const fn = ' + callable + ';',
        '  if (typeof fn !== "function") throw new TypeError(' + JSON.stringify('Expected a callable export: ' + c.fn) + ');']),
      '  expect(' + call + ').' + (c.expected ? 'toStrictEqual(' + value + ');' : 'toMatchInlineSnapshot();'), '});', '');
  });
  for (const reason of plan.open) lines.push('it.todo(' + JSON.stringify(reason) + ');');
  return lines.join('\n') + '\n';
}
