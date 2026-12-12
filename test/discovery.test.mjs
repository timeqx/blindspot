import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { discoverAdapter } from '../dist/core/adapter.js';
import { planTests } from '../dist/initial-tests.js';

test('discovery chooses one declared runner and keeps its tooling separate', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'blindspot-discovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = pkg => writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
  project({});
  assert.equal(discoverAdapter(dir).framework, 'vitest');
  project({ scripts: { test: 'jest --runInBand' } });
  const jest = discoverAdapter(dir);
  assert.equal(jest.framework, 'jest');
  assert.ok(jest.tools['@stryker-mutator/jest-runner']);
  assert.equal(jest.tools.vitest, undefined);
  for (const file of ['lib/rule.js', 'lib/rule.cjs', 'lib/rule.mjs', 'lib/rule.ts']) assert.ok(jest.productionFile(file));
  for (const file of ['lib/rule.test.js', 'jest.config.cjs', 'scripts/deploy.mjs', 'src/view.tsx']) assert.ok(!jest.productionFile(file));
  project({ devDependencies: { vitest: '4.1.12' } });
  writeFileSync(path.join(dir, 'jest.config.cjs'), 'module.exports = {};');
  assert.throws(() => discoverAdapter(dir), /Both Jest and Vitest/);
  project({ devDependencies: { vitest: '4.1.12' }, blindspot: { framework: 'jest' } });
  assert.equal(discoverAdapter(dir).framework, 'jest');
  project({ blindspot: { framework: 'unknown' } });
  assert.throws(() => discoverAdapter(dir), /jest or vitest/);
});

test('JavaScript plans follow public exports and keep observation separate from intent', () => {
  const common = 'function hidden(n) { return n; }\nmodule.exports = { publicFn: hidden, other(n) { return n + 1; } };';
  const observed = planTests('module.cjs', common);
  assert.equal(observed.basis, 'characterization');
  assert.deepEqual([...new Set(observed.cases.map(c => c.fn))], ['publicFn', 'other']);
  assert.ok(observed.cases.every(c => c.expected === undefined));
  assert.deepEqual(planTests('module.mjs', 'const f = x => x; export { f as named };', 'named(2) => 2').cases[0].args, [2]);
  assert.deepEqual(planTests('module.mjs', 'export default n => n;', 'default(2) => 2').cases[0].expected, { returned: 2 });
  const docs = planTests('module.cjs', '/** @example price(2) => 4 */\nexports.price = n => n * 2;');
  assert.equal(docs.basis, 'source examples'); assert.equal(docs.cases[0].expected.returned, 4);
});
