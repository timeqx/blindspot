import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { check, hash } from '../../evidence.js';
import { projectEnv } from '../../core/execution.js';

export const pythonPins = { pytest: '9.2.0', 'cosmic-ray': '8.9.0' };
export const pythonTest = (file: string) => /(?:^|\/)(?:test_[\w-]+|[\w-]+_test)\.py$/.test(file);
export const pythonSource = (file: string) => /\.py$/.test(file) && !pythonTest(file) &&
  !/(^|\/)(?:tests?|fixtures|scripts|tools|__pycache__)\//.test(file) && !/(^|\/)(?:conftest|setup|__init__)\.py$/.test(file);

export function pythonProject(root: string) {
  if (existsSync(path.join(root, 'package.json'))) return false;
  const markers = ['pyproject.toml', 'pytest.ini', 'pytest.toml', 'requirements.txt', 'uv.lock', 'poetry.lock', 'setup.py', 'setup.cfg'];
  if (markers.some(name => existsSync(path.join(root, name)))) return true;
  const entries = readdirSync(root, { withFileTypes: true });
  return entries.some(entry => entry.isFile() && pythonSource(entry.name)) ||
    entries.some(entry => entry.isDirectory() && entry.name === 'src' && readdirSync(path.join(root, 'src')).some(pythonSource));
}
export const envPython = (dir: string) => path.join(dir, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
export function interpreter(root: string) {
  if (process.env.BLINDSPOT_PYTHON) {
    check(path.isAbsolute(process.env.BLINDSPOT_PYTHON), 'BLINDSPOT_PYTHON must be an absolute interpreter path.');
    return process.env.BLINDSPOT_PYTHON;
  }
  for (const dir of [path.join(root, '.venv'), path.join(root, 'venv'), process.env.VIRTUAL_ENV]) {
    if (dir && existsSync(envPython(dir))) return envPython(dir);
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}
export function pythonEnvironment(root: string) {
  const probe = [
    'import json, sys, importlib.metadata as metadata',
    'packages = sorted((d.name, d.version) for d in metadata.distributions() if d.name)',
    'print(json.dumps([sys.executable, sys.version, packages]))'
  ].join('\n');
  const r = spawnSync(interpreter(root), ['-I', '-B', '-c', probe], { cwd: root, encoding: 'utf8', env: projectEnv(), timeout: 5000, windowsHide: true });
  check(r.status === 0, 'Cannot inspect Python. Select a Python 3.11+ virtual environment with BLINDSPOT_PYTHON.');
  const [executable, version, distributions] = JSON.parse(r.stdout) as [string, string, [string, string][]];
  check(/^3\.(?:1[1-9]|[2-9]\d)\./.test(version), 'Use Python 3.11 or newer.');
  const installed = Object.fromEntries(distributions.map(([name, version]) => [name.toLowerCase().replaceAll('_', '-'), version]));
  for (const [name, version] of Object.entries(pythonPins)) {
    check(installed[name] === version, 'Install ' + name + '==' + version + ' in the selected Python environment.');
  }
  return { node: process.version, platform: process.platform, arch: process.arch, tools: { ...pythonPins, python: version.split(' ')[0] },
    installedLock: hash(JSON.stringify([executable, version, distributions, process.env.PYTEST_ADDOPTS, process.env.PYTEST_PLUGINS])),
    env: { NODE_ENV: 'test', CI: '1', TZ: process.env.TZ ?? null, LANG: process.env.LANG ?? null } };
}
