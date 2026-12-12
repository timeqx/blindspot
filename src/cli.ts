#!/usr/bin/env node
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { check } from './evidence.js';
import { draft } from './draft.js';
import { clean, scratch, snapshot } from './project.js';
import { loadRun } from './report.js';
import { Budget, budgetSeconds } from './core/execution.js';
import { discoverAdapter } from './core/adapter.js';
import { analyze, find, inspect, note, printRun, prompt, scan, verify } from './workflow.js';

const help = `blindspot.  Test the tests.

From the root of a trusted local project:

  blindspot doctor
  blindspot bootstrap <module> [--setup] [--requirement "rule" | --examples cases.json] [--budget seconds]
  blindspot bootstrap <module> --accept <preview-id> [--budget seconds]
  blindspot scan <source|folder> [--budget seconds]
  blindspot scan [source|folder] --since <git-ref> [--budget seconds]
  blindspot analyze --from <mutation-report.json>
  blindspot note <BS-id> (--requirement "rule" | --unresolved | --equivalent "reason" | --defer "reason")
  blindspot prompt <BS-id> [--requirement "rule"]
  blindspot draft <BS-id> [--send <preview-sha256>]
  blindspot inspect <BS-id> --patch <candidate.patch>
  blindspot verify <BS-id> --patch <candidate.patch> [--budget seconds]

Review commands use the latest run. Select an earlier run with --run <run-id>.
Each run writes .blindspot/<run-id>/index.html and report.json. Default budget: 300 seconds.`;
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || ['help','--help','-h'].includes(command) || args.includes('--help')) { console.log(help); return; }
  const flags: Record<string, string[]> = {
    doctor: ['budget'], bootstrap: ['budget','setup','requirement','examples','accept'], scan: ['budget','since'], analyze: ['from'], note: ['run','requirement','unresolved','equivalent','defer'],
    prompt: ['run','requirement'], draft: ['run','send'], inspect: ['run','patch'], verify: ['run','patch','budget']
  };
  check(Object.hasOwn(flags, command), 'Unknown command. Use blindspot --help.');
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: Object.fromEntries(flags[command]
    .map(key => [key, { type: ['unresolved', 'setup'].includes(key) ? 'boolean' : 'string' }])) });
  const arg = (name: string) => {
    const value = values[name];
    check(value === undefined || (typeof value === 'string' && value.trim()), 'Missing value for --' + name);
    return value as string | undefined;
  };
  const need = (key: string) => { const v = arg(key); check(v, 'Supply --' + key + '.'); return v; };
  const root = realpathSync(process.cwd());
  const seconds = budgetSeconds(arg('budget'));
  const since = arg('since');
  check(since ? positionals.length <= 1 : positionals.length === (['doctor','analyze'].includes(command) ? 0 : 1), 'Unexpected or missing positional argument. Use blindspot --help.');
  const [item] = positionals;
  if (command === 'bootstrap') {
    const { bootstrap } = await import('./bootstrap.js');
    if (!await bootstrap(root, item, { seconds, setup: values.setup === true, requirement: arg('requirement'),
      examples: arg('examples'), accept: arg('accept') })) process.exitCode = 2;
    return;
  }
  if (command === 'analyze') { analyze(root, need('from')); return; }
  if (command === 'doctor') {
    const b = new Budget(seconds);
    let work: string | undefined, out: string | undefined;
    try {
      snapshot(root, undefined, b.check);
      work = scratch(root); out = mkdtempSync(path.join(tmpdir(), 'blindspot-'));
      const inspected = snapshot(root, work, b.check);
      const adapter = discoverAdapter(root);
      await adapter.preflight(work, out, b);
      const sources = Object.keys(inspected.files).filter(adapter.productionFile);
      const languages = [...new Set(sources.map(file => adapter.id === 'python' ? 'Python' : file.endsWith('.ts') ? 'TypeScript' : 'JavaScript'))];
      console.log('Ready · single project · ' + adapter.framework + ' · ' + (languages.join(', ') || 'no supported source files') +
        '\nCapabilities: ' + adapter.capabilities.join(', ') + '\n' + JSON.stringify(inspected.environment, null, 2));
    } finally { b.close(); if (out) clean(out); if (work) clean(work); }
    return;
  }
  if (command === 'scan') {
    const { dir, run, success } = await scan(root, item ?? '.', seconds, since);
    printRun(dir, run);
    if (!success) process.exitCode = 2;
    return;
  }
  const { run, dir } = loadRun(root, arg('run'));
  const f = find(run, item);
  if (command === 'inspect') { console.log(inspect(root, run, f, need('patch'))); return; }
  if (command === 'verify') { if (!await verify(root, dir, run, f, need('patch'), seconds)) process.exitCode = 2; return; }
  if (command === 'note') check([values.requirement, values.unresolved, values.equivalent, values.defer].filter(Boolean).length === 1,
    'Choose one of --requirement, --unresolved, --equivalent or --defer.');
  const entry = note(dir, run, f, values.unresolved ? '' : arg('requirement'), arg('equivalent'), arg('defer'));
  if (command === 'draft') { await draft(root, dir, run, f, entry?.requirement || null, arg('send')); return; }
  if (command === 'prompt') console.log(stripVTControlCharacters(prompt(dir, run, f, entry)));
  else console.log(`Saved ${f.id} review in ${path.join(dir,'index.html')}`);
}
main().catch(error => {
  console.error('blindspot: ' + stripVTControlCharacters(error instanceof Error ? error.message : String(error))); process.exitCode = 1;
});
