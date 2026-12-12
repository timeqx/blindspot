import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check, hash } from './evidence.js';

import { slash } from './core/files.js';
export { json, read, save, slash } from './core/files.js';
import { pythonEnvironment, pythonProject } from './adapters/python/project.js';
import { environment as jsEnvironment, productionFile, toolPins } from './adapters/javascript/project.js';
export { productionFile, testFile } from './adapters/javascript/project.js';
export const pins = toolPins('vitest');
export const excluded = ['node_modules', 'dist', 'build', 'out', 'coverage', 'reports', 'generated', '__generated__'];
export const exclusions = [...excluded, 'dotfiles and hidden directories', '*.patch', '*.diff', '*.pem', '*.key', '*.p12', '*.pfx'];
export function localFile(root: string, file: string) {
  const absolute = path.join(root, file);
  check(realpathSync.native(absolute) === absolute && lstatSync(absolute).isFile(), 'Expected a regular project file: ' + file);
}
export function safePath(name: string) {
  return name.split('/').every(part => /^[\w -][\w. -]*$/.test(part) && !/[. ]$/.test(part) &&
    !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(part));
}
const pythonOrigins = new Map<string, string>();
export function environment(root: string) {
  return pythonProject(root) ? pythonEnvironment(pythonOrigins.get(root) ?? root) : jsEnvironment(root);
}
export type Snapshot = { files: Record<string, string>; environment: ReturnType<typeof environment> };
export function snapshot(root: string, copyTo?: string, guard = () => {}): Snapshot {
  const files: Record<string, string> = Object.create(null);
  const env = environment(root);
  const python = pythonProject(root);
  function visit(dir: string) {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      guard();
      const rel = dir ? dir + '/' + entry.name : entry.name;
      if (entry.name.startsWith('.') || excluded.includes(entry.name) || /\.(patch|diff|pem|key|p12|pfx)$/i.test(entry.name)) continue;
      if (python && (entry.name === '__pycache__' || entry.name.endsWith('.pyc') ||
        (entry.isDirectory() && existsSync(path.join(root, rel, 'pyvenv.cfg'))))) continue;
      check(!entry.isSymbolicLink(), 'Linked project files are unsupported: ' + rel);
      if (entry.isDirectory()) { visit(rel); continue; }
      check(entry.isFile(), 'Unsupported project entry: ' + rel);
      check(rel !== 'blindspot-engine.json', 'blindspot-engine.json is reserved inside the disposable workspace.');
      check(!(python && dir && entry.name === 'pyproject.toml'), 'Nested Python projects require selecting a single project root.');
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
export function selectScope(root: string, scope: string, files: Record<string, string>, eligible = productionFile) {
  const rel = scopePath(root, scope);
  const result = Object.keys(files).filter(f => (!rel || f === rel || f.startsWith(rel + '/')) && eligible(f));
  check(result.length, 'Scope contains no supported production files: ' + scope);
  check(result.every(safePath), 'Selected source paths must use plain filenames without glob characters.');
  return result;
}
export function scratch(root: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'blindspot-'));
  try {
    if (pythonProject(root)) pythonOrigins.set(realpathSync.native(dir), pythonOrigins.get(root) ?? root);
    else symlinkSync(realpathSync(path.join(root, 'node_modules')), path.join(dir, 'node_modules'), 'junction');
    return realpathSync.native(dir);
  } catch (e) { clean(dir); throw e; }
}
export function clean(dir: string) {
  check(realpathSync.native(path.dirname(dir)) === realpathSync.native(tmpdir()) && path.basename(dir).startsWith('blindspot-'), 'Unexpected scratch directory.');
  pythonOrigins.delete(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
export function outputRoot(root: string) {
  const out = path.join(root, '.blindspot');
  mkdirSync(out, { recursive: true });
  check(lstatSync(out).isDirectory() && !lstatSync(out).isSymbolicLink(), 'Expected a local .blindspot directory.');
  return out;
}
