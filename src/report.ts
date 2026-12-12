import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { boundaryExample, check, interpretations, metrics, question, type Finding, type TestRef } from './evidence.js';
import { exclusions, json, outputRoot, type Snapshot } from './project.js';
import type { Suite } from './runner.js';
import type { ChangeScope } from './changes.js';

export type Run = {
  schemaVersion: 1; id: string; created: string; origin: 'scan' | 'import'; state: 'incomplete' | 'complete' | 'imported' | 'stale' | 'no-changes';
  changes?: ChangeScope;
  adapter?: { id: string; framework: string; capabilities: readonly string[] };
  diagnostics: string[]; scope: string[]; budgetSeconds?: number; snapshot?: Snapshot; baseline?: Suite; baselineRepeat?: Suite;
  findings: Finding[]; raw?: { file: string; sha256: string }; elapsedMs?: number;
};
export type Round = { oldOriginal?: Suite; oldMutant?: Finding; candidateOriginal?: Suite; candidateScope?: 'patched-file' | 'candidate'; expandedOriginal?: Suite; expandedMutant?: Finding; replay?: Suite };
export type Attempt = { finding: string; id: string; status: string; message: string; target?: string; files?: string[]; patchHash?: string;
  fingerprint?: string; budgetSeconds: number; rounds: Round[]; elapsedMs?: number; intent?: Note };
export type Note = { finding: string; id: string; requirement?: string; equivalent?: string; deferred?: string };
export type Draft = { finding: string; id: string; model: string; requestHash: string; requirement: string | null;
  explanation: string; assumptions: string[]; target?: string; patchHash?: string; attribution?: string };
export const unique = () => new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
export function start(root: string, origin: Run['origin']) {
  const id = unique();
  const dir = path.join(outputRoot(root), id);
  mkdirSync(dir);
  const run: Run = { schemaVersion: 1, id, created: new Date().toISOString(), origin, state: 'incomplete', diagnostics: [], scope: [], findings: [] };
  return { dir, run };
}
export function loadRun(root: string, id?: string) {
  const out = outputRoot(root);
  const pattern = /^\d{8}T\d{9}Z-[a-f0-9]{8}$/;
  id ??= readdirSync(out).filter(f => pattern.test(f) && existsSync(path.join(out, f, 'scan.json'))).sort().at(-1);
  check(id && pattern.test(id), 'No saved run. Scan a source file or import a mutation report first.');
  const dir = path.join(out, id);
  check(lstatSync(dir).isDirectory(), 'Invalid run directory.');
  const run: Run = json(path.join(dir, 'scan.json'));
  check(run.schemaVersion === 1 && run.id === id, 'Unsupported Blindspot run.');
  return { dir, run };
}
export function history(dir: string) {
  const names = readdirSync(dir).sort();
  const notes: Note[] = names.filter(n => n.startsWith('note-') && n.endsWith('.json')).map(n => json(path.join(dir, n)));
  const attempts: Attempt[] = names.filter(n => n.startsWith('verify-') && existsSync(path.join(dir, n, 'result.json'))).map(n => json(path.join(dir, n, 'result.json')));
  const drafts: Draft[] = names.filter(n => n.startsWith('draft-') && existsSync(path.join(dir, n, 'proposal.json'))).map(n => json(path.join(dir, n, 'proposal.json')));
  return { notes, attempts, drafts };
}
export function atom(file: string, content: string) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, content, { flag: 'wx' }); renameSync(tmp, file);
}
export const escape = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]!);
const val = (s: unknown) => escape(s ?? 'Unavailable');
const pct = (score: number | null) => score === null ? 'Unavailable' : score.toFixed(1).replace(/\.0$/, '') + '%';
function changeSummary(changes: ChangeScope) {
  return [`Changed lines since ${changes.since} · merge base ${changes.mergeBase.slice(0,12)} · scope ${changes.path}`,
    ...changes.ranges.map(r => `${r.file}:${r.start}${r.start === r.end ? '' : '-' + r.end}`)].join('\n');
}
export const engineName = (run: Run) => run.adapter?.id === 'python' ? 'Cosmic Ray' : 'Stryker';
export function terminal(run: Run) {
  const { counts: c, score } = metrics(run.findings);
  return stripVTControlCharacters([`blindspot.  ${run.origin} / ${run.state}`,
    ...(run.changes ? [changeSummary(run.changes)] : []),
    `Baseline: ${run.baseline ? run.baseline.passed.length + ' passed, ' + run.baseline.failed.length + ' failed' : 'unavailable'}   Line coverage: not measured`,
    `${c.Survived} survived   ${c.NoCoverage} uncovered   ${c.Killed} killed   ${c.Timeout} timed out   ${engineName(run)} score: ${pct(score)}`,
    ...run.diagnostics, ...run.findings.map(f => `${f.id}  ${f.status}  ${f.file}:${f.start.line}  ${question(f)}`)].join('\n'));
}
const css = `
:root{color-scheme:light;font:16px/1.52 'Segoe UI',system-ui,sans-serif;color:#20271e;background:#f6f7f0}
*{box-sizing:border-box}body{max-width:1040px;margin:auto;padding:28px clamp(16px,4vw,54px) 80px}header{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #cbd0c4;padding-bottom:16px}.brand{font-weight:800;font-size:24px;letter-spacing:-1.6px}.brand i{color:#518113}h1{font-size:clamp(36px,6vw,64px);letter-spacing:-.065em;line-height:1.05;margin:26px 0 8px}h2{font-size:24px;letter-spacing:-.03em}h3,p{margin:8px 0}small,.meta,dt{color:#53604e}.metrics,.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:1px;background:#ccd2c5;border:1px solid #ccd2c5;margin:16px 0}.metric,.expr{background:#fff;padding:15px}.metric b{display:block;font-size:27px}.panel,article{background:#fff;border:1px solid #ccd2c5;border-radius:10px;padding:16px 20px;margin:12px 0}summary{cursor:pointer;font-weight:650}summary:focus-visible,a:focus-visible{outline:3px solid #477d11;outline-offset:3px}.status{display:inline-block;padding:2px 8px;border-radius:4px;background:#e8eddd;color:#35472a;font:600 12px/1.7 ui-monospace,monospace}.Survived,.stale,.incomplete{background:#fff0cb;color:#755009}.NoCoverage,.Pending{background:#e8eafa;color:#414878}pre,code,.meta{font-family:ui-monospace,Consolas,monospace;font-size:.88rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}pre.diag{background:#f2f4ec;padding:10px}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #d8ddd1;padding:7px;vertical-align:top}a{color:#3a6711}main,article,p,td,summary{overflow-wrap:anywhere}.pair .expr:last-child{background:#f2f6e9}footer{border-top:1px solid #ccd0c4;margin-top:30px;padding-top:12px}
`;
function matrix(r: Round) {
  const cell = (s?: Suite) => s ? s.pass ? `Pass (${s.passed.length})` : 'Failed or incomplete' : 'Unobserved';
  return `<table><thead><tr><th>Program</th><th>Old suite</th><th>Expanded suite</th></tr></thead>
    <tbody><tr><th>Original</th><td>${cell(r.oldOriginal)}</td><td>${cell(r.expandedOriginal)}</td></tr>
    <tr><th>Target mutation</th><td>${escape(r.oldMutant?.status ?? 'Unobserved')}</td><td>${escape(r.expandedMutant?.status ?? 'Unobserved')}</td></tr></tbody></table>
    <p>${r.candidateScope === 'patched-file' ? 'Patched test file' : 'Candidate alone'} on original · ${cell(r.candidateOriginal)}</p>
    ${r.expandedMutant?.killedBy.map(k => `<p>${escape(k.file)} · ${escape(k.name)}</p>`).join('') ?? ''}
    ${r.expandedMutant?.reason ? `<pre class="diag">${escape(r.expandedMutant.reason)}</pre>` : ''}`;
}
export function render(dir: string, run: Run) {
  let events = history(dir);
  for (;;) {
    renderSnapshot(dir, run, events);
    const latest = history(dir);
    if (latest.notes.length === events.notes.length && latest.attempts.length === events.attempts.length && latest.drafts.length === events.drafts.length) return;
    events = latest;
  }
}
function renderSnapshot(dir: string, run: Run, { notes, attempts, drafts }: ReturnType<typeof history>) {
  const { counts, score } = metrics(run.findings);
  const report = { ...run, notes, attempts, drafts, metrics: { ...metrics(run.findings), lineCoverage: null,
    verifiedTargets: new Set(attempts.filter(a => a.status === 'detected').map(a => a.fingerprint)).size },
    exclusions: run.origin === 'scan' ? exclusions : null };
  atom(path.join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  const metric = (name: string, v: unknown) => `<div class="metric"><small>${name}</small><b>${val(v)}</b></div>`;
  const attribution = (label: string, refs: TestRef[]) => refs.length ? `<details><summary>${label} (${refs.length})</summary><ul>${refs.map(t =>
    `<li>${escape(t.file)} · ${escape(t.name)}</li>`).join('')}</ul></details>` : '';
  const card = (f: Finding) => {
    const note = notes.filter(n => n.finding === f.id).at(-1);
    const example = boundaryExample(f);
    return `<article><details ${f.status === 'Survived' ? 'open' : ''}><summary><span class="status ${f.status}">${f.status}</span> ${f.id} · ${escape(question(f))}</summary>
    <p class="meta">${escape(f.file)} · ${f.start.line}:${f.start.column} · ${escape(f.operator)}</p>
    <p>${interpretations[f.status]}</p><div class="pair"><div class="expr"><small>Original</small><pre>${escape(f.original)}</pre></div><div class="expr"><small>Mutation</small><pre>${val(f.replacement)}</pre></div></div>
    <p><strong>Expected behavior</strong> · ${escape(note?.requirement || 'Unresolved')}</p>
    ${example ? `<p>Proposed example · <code>${escape(example.expression)} = ${escape(example.limit)}</code></p>` : ''}
    ${note?.requirement ? '<p>Basis · User-supplied behavior note</p>' : ''}
    ${note?.equivalent ? `<p>Reviewer suspects equivalence · ${escape(note.equivalent)}</p>` : ''}
    ${note?.deferred ? `<p>Review deferred · ${escape(note.deferred)}</p>` : ''}
    ${attribution('Covering tests', f.coveredBy)}${attribution('Killing tests', f.killedBy)}
    ${f.reason ? `<pre class="diag">${escape(f.reason)}</pre>` : ''}
    <small>Engine ID ${escape(f.engineId)} · source SHA-256 ${f.sourceHash}</small>
    ${drafts.filter(d => d.finding === f.id).map(d => `<section><h3>AI draft</h3><p>${escape(d.explanation)}</p>
    <p>Behavior note at drafting · ${escape(d.requirement ?? 'Unresolved')}</p>
    ${d.attribution ? '<p>Automatic assertion attribution · ' + escape(d.attribution) + '</p>' : ''}
    ${d.assumptions.length ? '<p>Assumptions</p><ul>' + d.assumptions.map(a => '<li>' + escape(a) + '</li>').join('') + '</ul>' : ''}
    <p><a href="draft-${escape(d.id)}/request.json">Request sent</a>${d.target ? ' · <a href="draft-' + escape(d.id) + '/candidate.patch">Review proposed test</a>' : ''}</p></section>`).join('')}
    ${attempts.filter(a => a.finding === f.id).map(a => `<section><h3>Candidate · ${escape(a.status)}</h3><p>${escape(a.message)}</p>
    <p>Behavior note at verification · ${escape(a.intent?.requirement ?? 'Unresolved')}</p>
    <p><a href="verify-${escape(a.id)}/result.json">Comparison evidence</a> · <a href="verify-${escape(a.id)}/candidate.patch">Candidate patch</a></p>
    ${a.rounds.map((r,i) => `<details ${i === 0 ? 'open' : ''}><summary>Comparison ${i+1}</summary>${matrix(r)}</details>`).join('')}</section>`).join('')}
    </details></article>`;
  };
  const locations = new Map<string, Finding[]>();
  for (const f of run.findings) {
    const key = JSON.stringify([f.file, f.start.line, f.start.column, f.end.line, f.end.column]);
    const group = locations.get(key);
    if (group) group.push(f); else locations.set(key, [f]);
  }
  const cards = [...locations.values()].map(group => {
    const [first] = group, contents = group.map(card).join('');
    return group.length === 1 ? contents : `<section><h3>${escape(first.file)}:${first.start.line}:${first.start.column} · ${group.length} mutations</h3>${contents}</section>`;
  }).join('');
  const stale = attempts.at(-1)?.status === 'stale';
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Blindspot · Behavior review</title><style>${css}</style></head><body><header><span class="brand">blindspot<i>.</i></span><small>Test the tests.</small></header>
    <main><h1>Behavior review</h1><p class="meta">${escape(run.created)} · ${run.origin} · <span class="status ${run.state}">${run.state}</span></p>
    ${run.changes ? '<pre class="panel">' + escape(changeSummary(run.changes)) + '</pre>' : ''}
    ${stale ? '<p class="panel"><strong>Stale checkout.</strong> The latest verification found changed inputs. These measurements describe the saved snapshot.</p>' : ''}
    ${run.diagnostics.map(m => `<pre class="diag">${escape(m)}</pre>`).join('')}
    <div class="metrics">${metric('Baseline tests passed',run.baseline?.passed.length)}${metric('Survived',counts.Survived)}${metric('No coverage',counts.NoCoverage)}${metric('Verified targets',report.metrics.verifiedTargets)}</div>
    <details class="panel"><summary>Scope and measurements</summary><p>${escape(run.scope.join(', ') || 'No files recorded')}</p>
    <p>${engineName(run)} score · ${pct(score)}. Killed and timed out mutations divided by killed, timed out, survived and uncovered mutations.</p>
    <p>${Object.entries(counts).map(([s,n]) => s+' '+n).join(' · ')}</p><p>Line coverage · Not measured</p>
    <p>Exclusions · ${escape(report.exclusions?.join(', ') ?? 'See imported report')}</p></details>
    <h2>Findings</h2>${cards || '<p>No mutation findings recorded.</p>'}</main>
    <footer><a href="report.json">Blindspot JSON</a>${run.raw ? ' · <a href="' + escape(run.raw.file) + '">Raw ' + engineName(run) + ' report</a>' : ''}</footer></body></html>`;
  atom(path.join(dir, 'index.html'), page);
}
