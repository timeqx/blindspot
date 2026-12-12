import { appendFileSync, copyFileSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { check, metrics, question } from './evidence.js';
import { engineName, escape, type Run } from './report.js';
import { budgetSeconds } from './runner.js';
import { scan } from './workflow.js';

function literal(value: string) {
  return '<pre>' + escape(stripVTControlCharacters(value).slice(0, 4000)) + '</pre>';
}

function scanSummary(run: Run) {
  const lines = ['## Blindspot mutation scan', '', 'Run `' + run.id + '` · **' + run.state + '**'];
  if (run.changes) {
    lines.push('', `Compared with merge base \`${run.changes.mergeBase.slice(0, 12)}\` · ${run.changes.ranges.length} changed ranges.`);
  }
  if (run.baseline) {
    lines.push('', `Baseline · ${run.baseline.passed.length} passed, ${run.baseline.failed.length} failed.`);
  }
  if (run.state === 'complete') {
    const { counts, score } = metrics(run.findings);
    lines.push('', engineName(run) + ' score · **' + (score === null ? 'unavailable' : Number(score.toFixed(1)) + '%') + '**',
      '', Object.entries(counts).filter(([, n]) => n > 0).map(([status, n]) => `${status} ${n}`).join(' · ') || 'No mutations generated.');
    const review = run.findings.filter(f => f.status === 'Survived' || f.status === 'NoCoverage').slice(0, 5);
    if (review.length) {
      lines.push('', '### Findings to review', '', literal(review.map(f =>
        `${f.id}  ${f.file}:${f.start.line}  ${f.status}\n` +
        (f.status === 'NoCoverage' ? 'Check which tests execute this line.' : question(f))).join('\n\n')));
    }
  } else if (run.state === 'no-changes') {
    lines.push('', 'No eligible production lines changed. Baseline and mutation execution were skipped.');
  } else {
    lines.push('', '**Execution error** · The scan could not establish a completed result.', '', literal(run.diagnostics.join('\n')));
  }
  lines.push('', 'Report artifact · `blindspot-' + run.id + '`', '');
  return lines.join('\n');
}

async function main() {
  const { GITHUB_WORKSPACE, GITHUB_STEP_SUMMARY, GITHUB_OUTPUT, RUNNER_TEMP } = process.env;
  check(GITHUB_WORKSPACE && GITHUB_STEP_SUMMARY && GITHUB_OUTPUT && RUNNER_TEMP, 'Missing GitHub Actions runner paths.');
  const workspace = realpathSync(GITHUB_WORKSPACE);
  const root = realpathSync(path.resolve(workspace, process.env.BLINDSPOT_PACKAGE || '.'));
  const relative = path.relative(workspace, root);
  check(relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative),
    'Select a package inside the checked-out workspace.');
  const { dir, run, success } = await scan(root, process.env.BLINDSPOT_SCOPE || '.',
    budgetSeconds(process.env.BLINDSPOT_BUDGET), process.env.BLINDSPOT_SINCE || undefined);

  const artifact = path.join(RUNNER_TEMP, 'blindspot-' + run.id);
  mkdirSync(artifact);
  const files = ['index.html', 'report.json'];
  if (run.raw) files.push(run.raw.file);
  const framework = run.adapter?.framework ?? 'vitest';
  if (run.baseline) files.push('baseline.' + framework + '.json');
  if (run.baselineRepeat) files.push('baseline-repeat.' + framework + '.json');
  for (const name of files) {
    const source = path.join(dir, name);
    check(lstatSync(source).isFile(), 'Expected a regular report file.');
    copyFileSync(source, path.join(artifact, name));
  }
  appendFileSync(GITHUB_STEP_SUMMARY, scanSummary(run) + '\n');
  appendFileSync(GITHUB_OUTPUT, `run-id=${run.id}\nstate=${run.state}\n`);
  console.log(`Blindspot scan ${run.id} · ${run.state}. See the job summary for details.`);
  if (!success) process.exitCode = 2;
}

main().catch(error => {
  const reason = error instanceof Error ? error.message : String(error);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Blindspot execution error\n\n' + literal(reason) + '\n');
  }
  console.error('Blindspot could not prepare the scan report. See the job summary for details.');
  process.exitCode = 1;
});
