import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check, hash } from './evidence.js';

export const pins = { vitest: '4.1.12', '@stryker-mutator/core': '10.1.1', '@stryker-mutator/vitest-runner': '10.1.1' };
export const excluded = ['node_modules', 'dist', 'build', 'out', 'coverage', 'reports', 'generated', '__generated__'];
export const exclusions = [...excluded, 'dotfiles and hidden directories', '*.patch', '*.diff', '*.pem', '*.key', '*.p12', '*.pfx'];
export const slash = (s: string) => s.split(path.sep).join('/');
export const read = (file: string) => readFileSync(file, 'utf8');
export const json = (file: string) => JSON.parse(read(file));
export const save = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
export const testFile = (name: string) => /\.(test|spec)\.ts$/i.test(name);
export function safePath(name: string) {
  return name.split('/').every(part => /^[\w -][\w. -]*$/.test(part) && !/[. ]$/.test(part) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(part));
}
export function environment(root: string) {
  check(process.versions.node === '26.13.1', 'Execution is validated with Node 26.13.1. Use that version for local scans and verification.');
  check(existsSync(path.join(root, 'package.json')), 'Run inside a single npm package containing package.json.');
  check(!json(path.join(root, 'package.json')).workspaces, 'npm workspaces are outside the supported single-package layout.');
  check(existsSync(path.join(root, 'package-lock.json')), 'A package-lock.json is required. Install dependencies with npm first.');
  const lock = json(path.join(root, 'package-lock.json'));
  check(lock.packages && !Object.values(lock.packages).some((p: any) => p.link), 'Use a modern npm lockfile without linked workspace dependencies.');
  const modules = path.join(root, 'node_modules');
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
export type Snapshot = { files: Record<string, string>; environment: ReturnType<typeof environment> };
export function snapshot(root: string, copyTo?: string, guard = () => {}): Snapshot {
  const files: Record<string, string> = Object.create(null);
  const env = environment(root);
  function visit(dir: string) {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      guard();
      const rel = dir ? dir + '/' + entry.name : entry.name;
      if (entry.name.startsWith('.') || excluded.includes(entry.name) || /\.(patch|diff|pem|key|p12|pfx)$/i.test(entry.name)) continue;
      check(!entry.isSymbolicLink(), 'Linked project files are unsupported: ' + rel);
      if (entry.isDirectory()) { visit(rel); continue; }
      check(entry.isFile(), 'Unsupported project entry: ' + rel);
      check(rel !== 'blindspot-engine.json', 'blindspot-engine.json is reserved inside the disposable workspace.');
      check(!(dir && entry.name === 'package.json'), 'Nested npm packages are unsupported: ' + rel);
      const contents = readFileSync(path.join(root, rel));
      if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(rel)) {
        check(!/@(?:vitest|jest)-environment\s+(?!node\b)\S+/.test(contents.toString()), 'Only Node test environments are supported: ' + rel);
      }
      files[rel] = hash(contents);
      if (copyTo) {
        const dest = path.join(copyTo, rel);
        mkdirSync(path.dirname(dest), { recursive: true });
        writeFileSync(dest, contents, { flag: 'wx' });
      }
    }
  }
  visit('');
  return { files, environment: env };
}
export function scopePath(root: string, scope: string) {
  const rel = slash(path.relative(root, path.resolve(root, scope)));
  check(rel === '' || safePath(rel), 'Select a literal file or directory inside the project.');
  return rel;
}
export function productionFile(file: string) {
  return /\.ts$/i.test(file) && !/\.(d|spec|test|config|generated|gen)\.ts$/i.test(file) &&
    !/(^|\/)(__tests__|tests?|fixtures|__fixtures__|scripts|tools)(\/|$)/i.test(file);
}
export function selectScope(root: string, scope: string, files: Record<string, string>) {
  const rel = scopePath(root, scope);
  const result = Object.keys(files).filter(f => (!rel || f === rel || f.startsWith(rel + '/')) && productionFile(f));
  check(result.length, 'Scope contains no supported production TypeScript files: ' + scope);
  check(result.every(safePath), 'Selected source paths must use plain filenames without glob characters.');
  return result;
}
export function scratch(root: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'blindspot-'));
  try {
    symlinkSync(realpathSync(path.join(root, 'node_modules')), path.join(dir, 'node_modules'), 'junction');
    return realpathSync.native(dir);
  } catch (e) { clean(dir); throw e; }
}
export function clean(dir: string) {
  check(realpathSync.native(path.dirname(dir)) === realpathSync.native(tmpdir()) && path.basename(dir).startsWith('blindspot-'), 'Unexpected scratch directory.');
  rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
export function outputRoot(root: string) {
  const out = path.join(root, '.blindspot');
  mkdirSync(out, { recursive: true });
  check(lstatSync(out).isDirectory() && !lstatSync(out).isSymbolicLink(), 'Expected a local .blindspot directory.');
  return out;
}
