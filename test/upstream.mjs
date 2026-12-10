// Optional networked compatibility trials. Run after building Blindspot and installing the shipping fixture.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../dist/workflow.js';

const tools = fileURLToPath(new URL('../examples/shipping/', import.meta.url));
const trials = [
  { repo: 'unjs/pathe', commit: 'bc7477a01f0bd60ada017add8142c9f9d69ccdc5', prefix: '',
    scope: 'src/_internal.ts', files: ['src/_internal.ts', 'src/_path.ts', 'src/_glob.ts', 'src/utils.ts', 'test/utils.spec.ts'] },
  { repo: 'dcastil/tailwind-merge', commit: '74c854dd4183a8a112630ad9642ca62b72d43e7f', prefix: 'packages/tailwind-merge/',
    scope: 'src/lib/tw-join.ts', files: ['src/lib/tw-join.ts', 'tests/tw-join.test.ts'],
    extra: ['src/index.ts', "export { twJoin } from './lib/tw-join';\n"] },
  { repo: 'date-fns/date-fns', commit: 'a9739fb3e5384a810e90d7376446f6d84ecc5029', prefix: 'pkgs/core/',
    scope: 'src/quartersToMonths/index.ts', files: ['src/constants/index.ts', 'src/quartersToMonths/index.ts', 'src/quartersToMonths/test.ts'],
    extra: ['vitest.config.mjs', "export default { test: { include: ['src/quartersToMonths/test.ts'] } };\n"] }
];
for (const trial of trials) {
  const root = mkdtempSync(path.join(tmpdir(), 'blindspot-trial-'));
  try {
    for (const file of ['package.json', 'package-lock.json']) cpSync(path.join(tools, file), path.join(root, file));
    symlinkSync(path.join(tools, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    for (const file of trial.files) {
      const url = `https://raw.githubusercontent.com/${trial.repo}/${trial.commit}/${trial.prefix}${file}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw Error(`HTTP ${response.status} fetching ${file}`);
      const dest = path.join(root, file);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, Buffer.from(await response.arrayBuffer()));
    }
    if (trial.extra) writeFileSync(path.join(root, trial.extra[0]), trial.extra[1]);
    const { run, dir, success } = await scan(root, trial.scope, 120);
    const { metrics } = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8'));
    console.log(JSON.stringify({ repo: trial.repo, commit: trial.commit, scope: trial.scope, state: run.state,
      baseline: run.baseline?.passed.length, counts: metrics.counts, score: metrics.score, elapsedMs: run.elapsedMs,
      diagnostics: run.diagnostics, rawSha256: run.raw?.sha256 }));
    if (!success) process.exitCode = 1;
  } catch (error) {
    console.error(trial.repo, error.message); process.exitCode = 1;
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
}
