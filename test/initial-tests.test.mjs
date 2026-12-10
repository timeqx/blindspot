import assert from 'node:assert/strict';
import test from 'node:test';
import { planTests, testSource } from '../dist/initial-tests.js';

test('documented returns and throws take precedence over observed behavior', () => {
  const source = '/** @example fee(-1) throws "Negative amount" */\nexport const fee = (amount: number) => 0;';
  const plan = planTests('fee.ts', source);
  assert.equal(plan.basis, 'source examples');
  assert.deepEqual(plan.cases, [{fn:'fee', args:[-1], expected:{threw:'Negative amount'}}]);
  const rule = planTests('fee.ts', source, 'fee(12) => 5');
  assert.deepEqual(rule.cases[0].expected, {returned:5});
  assert.throws(() => planTests('fee.ts', source, 'fee(12) => 5', [{fn:'fee', args:[12], returns:0}]), /single source/);
  const unclear = planTests('fee.ts', source, 'Use the holiday rate');
  assert.equal(unclear.cases.length, 0); assert.ok(unclear.open.length);
  assert.throws(() => planTests('fee.ts', source, undefined, [{fn:'other', args:[], returns:1}]));
  assert.throws(() => planTests('fee.ts', source, undefined, [{fn:'fee', args:[], returns:1, throws:'error'}]));
  assert.match(testSource('fee.ts', plan), /toStrictEqual/);
  assert.doesNotMatch(testSource('fee.ts', plan), /toMatchInlineSnapshot/);
});

test('eligibility requirements accept currency and grouped digits', () => {
  const source = 'export function qualifiesForFreeShipping(n: number) { return n > 1000; }';
  const plan = planTests('shipping.ts', source, 'Orders of ₱1,000 or more qualify for free shipping.');
  assert.deepEqual(plan.cases.map(c => c.args), [[1000], [1001]]);
});

test('characterization selects normal, empty, missing and boundary inputs without asserting intent', () => {
  const source = 'export function eligible(n: number, label?: string) { return n > 100 && label; }';
  const plan = planTests('src/fee.ts', source);
  assert.equal(plan.basis, 'characterization');
  for (const args of [[99,''],[100,''],[101,''],[0,'example'],[0]]) assert.ok(plan.cases.some(c => JSON.stringify(c.args) === JSON.stringify(args)));
  assert.ok(plan.cases.every(c => c.expected === undefined));
});
