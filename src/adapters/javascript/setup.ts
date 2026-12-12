import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { check } from '../../evidence.js';
import { json, localFile } from '../../project.js';
import type { Budget } from '../../core/execution.js';
import { detectFramework, environment, toolPins } from './project.js';

export async function setup(root: string, file: string, dir: string, budget: Budget) {
  const framework = detectFramework(root), tools = toolPins(framework);
  const manifest = json(path.join(root, 'package.json'));
  const configureTS = framework === 'jest' && file.endsWith('.ts') && !manifest.jest &&
    !readdirSync(root).some(name => name.startsWith('jest.config.'));
  if (!configureTS) {
    try { environment(root); return; } catch { /* Install the pinned tools below. */ }
  }
  const setupArgs = ['install', '--save-dev', '--save-exact', '--include=dev', '--package-lock=true', '--ignore-scripts', '--no-audit', '--no-fund',
    ...Object.entries(tools).map(([name, version]) => name + '@' + version),
    ...(configureTS ? ['ts-jest@29.4.15', 'typescript@5.9.3'] : [])];
  check(!manifest.workspaces, 'Bootstrap setup requires a single npm package.');
  check(!manifest.packageManager || String(manifest.packageManager).startsWith('npm@'), 'This project declares ' + manifest.packageManager + '. Bootstrap setup supports npm.');
  for (const file of ['package.json', 'package-lock.json']) if (existsSync(path.join(root, file))) localFile(root, file);
  const bin = path.dirname(process.execPath);
  const npm = [process.env.npm_execpath, path.join(bin, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js')].find(p => p && path.basename(p) === 'npm-cli.js' && existsSync(p));
  check(npm, 'Run npm ' + setupArgs.join(' ') + ' in the selected package, then repeat bootstrap.');
  const result = await budget.run(root, [npm, ...setupArgs, '--prefix', root, '--workspaces=false'], dir, 'setup');
  check(result.code === 0, 'npm setup failed. ' + result.tail.slice(-1200));
  if (configureTS) writeFileSync(path.join(root, 'jest.config.cjs'),
    "module.exports = { transform: { '^.+\\\\.ts$': ['ts-jest', { tsconfig: { module: 'CommonJS', isolatedModules: true } }] } };\n", { flag: 'wx' });
}
