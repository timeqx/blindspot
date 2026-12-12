import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { envPython } from '../dist/adapters/python/project.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
for (const manager of ['venv', 'uv', 'poetry']) {
  test('Python environment with ' + manager, t => {
    const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'blindspot-' + manager + '-')));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
    const env = { ...process.env, POETRY_VIRTUALENVS_IN_PROJECT: 'true', UV_PYTHON_DOWNLOADS: 'never' };
    delete env.BLINDSPOT_PYTHON;
    delete env.VIRTUAL_ENV;
    delete env.UV_PROJECT_ENVIRONMENT;
    const run = (executable, ...args) => {
      const r = spawnSync(executable, args, { cwd: root, env, encoding: 'utf8', timeout: 180_000 });
      if (r.error) throw r.error;
      assert.equal(r.status, 0, r.stdout + r.stderr);
      return r.stdout;
    };
    const project = '[project]\nname = "blindspot-fixture"\nversion = "0.1.0"\nrequires-python = ">=3.11,<4"\n';
    const deps = '[dependency-groups]\ndev = ["pytest==9.2.0", "cosmic-ray==8.9.0"]\n';
    const manifest = project + (manager === 'venv' ? '' : deps);
    writeFileSync(path.join(root, 'pyproject.toml'), manifest);
    writeFileSync(path.join(root, 'shipping.py'), 'def eligible(n):\n    return n >= 100\n');
    if (manager === 'uv') run('uv', 'sync');
    if (manager === 'poetry') run('poetry', 'install', '--no-root', '--no-interaction');
    const preview = run(process.execPath, cli, 'bootstrap', 'shipping.py', '--setup', '--requirement', 'eligible(100) => true');
    const id = preview.match(/--accept (\S+)/)?.[1];
    assert.ok(id, preview);
    assert.match(run(process.execPath, cli, 'doctor'), /pytest.*Python/);
    assert.match(run(process.execPath, cli, 'bootstrap', 'shipping.py', '--accept', id), /1 killed/);
    const reports = path.join(root, '.blindspot');
    const scan = readdirSync(reports).find(name => !name.startsWith('bootstrap-'));
    const report = JSON.parse(readFileSync(path.join(reports, scan, 'report.json'), 'utf8'));
    assert.equal(report.findings[0].coveredBy.length, 1);
    assert.deepEqual(Object.keys(report.snapshot.files).filter(name => name.includes('site-packages')), []);
    assert.equal(readFileSync(path.join(root, 'pyproject.toml'), 'utf8'), manifest);
    const command = JSON.parse(readFileSync(path.join(reports, scan, 'baseline.command.json'), 'utf8'));
    assert.equal(path.normalize(command.executable), envPython(path.join(root, '.venv')));
  });
}
