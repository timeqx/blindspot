import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { check, hash } from '../../evidence.js';
import { json } from '../../core/files.js';

export type Framework = 'vitest' | 'jest';
export const testFile = (file: string) => /\.(test|spec)\.(?:ts|[cm]?js)$/i.test(file);
export function productionFile(file: string) {
  return /\.(?:ts|[cm]?js)$/i.test(file) && !/\.(d|spec|test|config|generated|gen)\.(?:ts|[cm]?js)$/i.test(file) &&
    !/(^|\/)(__tests__|tests?|fixtures|__fixtures__|scripts|tools)(\/|$)/i.test(file);
}

export function detectFramework(root: string): Framework {
  const file = path.join(root, 'package.json');
  check(existsSync(file), 'Select a single JavaScript or TypeScript npm package containing package.json.');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const choice = pkg.blindspot?.framework;
  if (choice !== undefined) {
    check(choice === 'jest' || choice === 'vitest', 'Set blindspot.framework in package.json to jest or vitest.');
    return choice;
  }
  const files = readdirSync(root);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const detected = (['jest', 'vitest'] as const).filter(name => deps[name] || (name === 'jest' && pkg.jest) ||
    files.some(f => f.startsWith(name + '.config.')) || new RegExp('(?:^|\\s)' + name + '(?:$|\\s)').test(pkg.scripts?.test ?? ''));
  check(detected.length <= 1, 'Both Jest and Vitest are configured. Set blindspot.framework in package.json.');
  return detected[0] ?? 'vitest';
}

export function toolPins(framework: Framework): Record<string, string> {
  return { [framework]: framework === 'jest' ? '30.5.2' : '4.1.12', '@stryker-mutator/core': '10.1.1',
    ['@stryker-mutator/' + framework + '-runner']: '10.1.1' };
}

export function environment(root: string) {
  check(process.versions.node === '26.13.1', 'Execution is validated with Node 26.13.1. Use that version for local scans and verification.');
  check(existsSync(path.join(root, 'package.json')), 'Run inside a single npm package containing package.json.');
  check(!json(path.join(root, 'package.json')).workspaces, 'npm workspaces are outside the supported single-package layout.');
  check(existsSync(path.join(root, 'package-lock.json')), 'A package-lock.json is required. Install dependencies with npm first.');
  const lock = json(path.join(root, 'package-lock.json'));
  check(lock.packages && !Object.values(lock.packages).some((p: any) => p.link), 'Use a modern npm lockfile without linked workspace dependencies.');
  const modules = path.join(root, 'node_modules');
  const pins = toolPins(detectFramework(root));
  for (const [name, version] of Object.entries(pins)) {
    const manifest = path.join(modules, name, 'package.json');
    check(existsSync(manifest) && json(manifest).version === version && lock.packages['node_modules/' + name]?.version === version,
      `Install and lock ${name}@${version} locally in this package.`);
  }
  const installedLock = path.join(modules, '.package-lock.json');
  check(existsSync(installedLock), 'Missing npm installation lock in node_modules. Run npm ci.');
  return { node: process.version, platform: process.platform, arch: process.arch, tools: pins,
    installedLock: hash(readFileSync(installedLock)), env: { NODE_ENV: 'test', CI: '1', TZ: process.env.TZ ?? null, LANG: process.env.LANG ?? null } };
}
