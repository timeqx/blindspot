import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
for (const [framework, ext, common] of [['vitest', 'js', false], ['jest', 'js', true], ['jest', 'ts', false],
  ['vitest', 'cjs', true], ['jest', 'mjs', false]]) {
  test(framework + ' / .' + ext + ' generates tests and verifies a surviving boundary', t => {
    const root = mkdtempSync(path.join(tmpdir(), 'blindspot-adapter-'));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
    const write = (file, content) => writeFileSync(path.join(root, file), content);
    const read = (...parts) => JSON.parse(readFileSync(path.join(root, ...parts), 'utf8'));
    const run = (args, status = 0) => {
      const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', timeout: 180_000,
        env: { ...process.env, npm_config_prefer_offline: 'true' } });
      if (r.error) throw r.error;
      assert.equal(r.status, status, r.stdout + r.stderr);
      return r.stdout;
    };
    const latest = () => read('.blindspot', readdirSync(path.join(root, '.blindspot')).filter(s => s.startsWith('bootstrap-')).sort().at(-1), 'bootstrap.json');
    write('package.json', JSON.stringify({ private: true, name: 'adapter-test', type: common || ext === 'ts' ? 'commonjs' : 'module', scripts: { test: framework } }));
    const file = 'shipping.' + ext;
    const source = (common ? 'exports.qualifiesForFreeShipping = function' : 'export function qualifiesForFreeShipping') +
      '(subtotal' + (ext === 'ts' ? ': number' : '') + ') { return subtotal >= 100; }\n';
    write(file, source.replace('>=', '>'));
    const bootstrap = ['bootstrap', file], rule = ['--requirement', 'Orders of 100 or more qualify for free shipping.'];
    run([...bootstrap, '--setup', ...rule], 2);
    assert.equal(latest().state, 'conflict', JSON.stringify(latest().diagnostics));
    const doctor = run(['doctor']);
    assert.ok(doctor.includes(framework) && doctor.includes(ext === 'ts' ? 'TypeScript' : 'JavaScript'));
    write(file, source);
    run(bootstrap);
    assert.equal(latest().plan.basis, 'characterization');
    assert.equal(latest().repeat.passed.length, latest().plan.cases.length);
    write('cases.json', JSON.stringify([80, 120].map(n => ({ fn: 'qualifiesForFreeShipping', args: [n], returns: n >= 100 }))));
    run([...bootstrap, '--examples', 'cases.json']);
    const p = latest();
    assert.equal(p.state, 'ready');
    assert.ok(!existsSync(path.join(root, p.target)));
    run([...bootstrap, '--accept', p.id]);
    const id = latest().scanId, report = () => read('.blindspot', id, 'report.json');
    const f = report().findings.find(m => m.replacement === 'subtotal > 100');
    assert.equal(f?.status, 'Survived');
    assert.equal(report().adapter.framework, framework);
    // Module-format cases exercise the whole generation, acceptance and scan path.
    if (ext === 'cjs' || ext === 'mjs') return;
    const api = framework === 'jest' ? '@jest/globals' : 'vitest';
    const target = 'boundary.test.' + ext;
    function patch(n) {
      const lines = [common ? "const { expect, it } = require('@jest/globals');" : "import { expect, it } from '" + api + "';",
        common ? "const { qualifiesForFreeShipping } = require('./shipping.js');" : "import { qualifiesForFreeShipping } from './shipping" + (ext === 'ts' ? '' : '.js') + "';",
        "it('checks the boundary', () => {", '  expect(qualifiesForFreeShipping(' + n + ')).toBe(true);', '});'];
      write('candidate.patch', ['--- /dev/null', '+++ b/' + target, '@@ -0,0 +1,5 @@', ...lines.map(l => '+' + l), ''].join('\n'));
    }
    const verify = ['verify', f.id, '--run', id, '--patch', 'candidate.patch'];
    patch(100);
    run(verify);
    assert.equal(report().attempts.at(-1).status, 'detected');
    const prompt = run(['prompt', f.id, '--run', id]);
    assert.ok(prompt.includes("from '" + api + "'"));
    const draft = JSON.parse(run(['draft', f.id, '--run', id]));
    assert.equal(JSON.parse(draft.input).file, file);
    if (framework === 'jest' && common) {
      patch(120); run(verify, 2);
      assert.equal(report().attempts.at(-1).status, 'ineffective');
      write(file, source + '\n'); run(verify, 2);
      assert.equal(report().attempts.at(-1).status, 'stale');
    }
  });
}
