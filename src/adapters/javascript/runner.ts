import { existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { check, parseReport, type TestRef } from '../../evidence.js';
import { json, save, slash } from '../../core/files.js';
import type { Budget, Suite } from '../../core/execution.js';
import type { Framework } from './project.js';

const vitest = 'node_modules/vitest/vitest.mjs';
const jest = ['--experimental-vm-modules', 'node_modules/jest/bin/jest.js'];
const stryker = 'node_modules/@stryker-mutator/core/bin/stryker.js';
export async function preflight(framework: Framework, work: string, out: string, budget: Budget) {
  if (framework === 'jest') {
    // Evaluate the resolved configuration in the budgeted child. Config-file logging
    // and the size of the configuration must not affect the structured check.
    const probe = [
      "import { readConfigs } from 'jest-config';",
      "import { realpathSync } from 'node:fs';",
      "import path from 'node:path';",
      "const root = realpathSync.native(process.cwd());",
      "const { configs, globalConfig } = await readConfigs({ $0: 'jest', _: [], ci: true }, [root]);",
      "const [c] = configs;",
      "if (configs.length !== 1 || realpathSync.native(c.rootDir) !== root ||",
      "    !c.testEnvironment.split(path.sep).join('/').includes('/node_modules/jest-environment-node/') ||",
      "    globalConfig.watch || globalConfig.watchAll || globalConfig.updateSnapshot === 'all')",
      "  throw Error('Use one Node-mode Jest project rooted in the package.');"
    ].join('\n');
    const result = await budget.run(work, ['--experimental-vm-modules', '--input-type=module', '-e', probe], out, 'preflight');
    check(result.code === 0, 'Jest configuration check failed. ' + result.tail.slice(-1500));
    return;
  }
  const probe = [
    "import { resolveConfig } from 'vitest/node';",
    "import { realpathSync } from 'node:fs';",
    "const { vitestConfig: c } = await resolveConfig({watch:false});",
    "if(c.environment !== 'node' || c.browser?.enabled || c.projects?.length || c.retry || realpathSync.native(c.root) !== realpathSync.native(process.cwd()))",
    "throw Error('Use one Node-mode Vitest project with the package root and retries disabled.');"
  ].join('\n');
  const result = await budget.run(work, ['--input-type=module', '-e', probe], out, 'preflight');
  check(result.code === 0, 'Vitest configuration check failed. ' + result.tail.slice(-1500));
}
export async function suite(framework: Framework, work: string, out: string, budget: Budget, label: string, filter?: string, name?: string, recordSnapshots = false): Promise<Suite> {
  const dest = path.join(out, label + '.' + framework + '.json');
  const args = framework === 'vitest'
    ? [vitest, 'run', '--maxWorkers=1', '--no-file-parallelism', '--reporter=json', ...(filter ? [filter] : [])]
    : [...jest, '--runInBand', '--ci', '--no-cache', '--json', ...(filter ? ['--runTestsByPath', filter] : [])];
  if (recordSnapshots) args.push(framework === 'vitest' ? '--update' : '--updateSnapshot');
  if (name) args.push('--testNamePattern', '^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  const { code, tail } = await budget.run(work, [...args, '--outputFile=' + dest], out, label);
  check(existsSync(dest), framework + ' produced no structured result. ' + tail.slice(-900));
  const report = json(dest);
  check(Array.isArray(report.testResults), 'Invalid ' + framework + ' results for ' + label);
  const passed: TestRef[] = [], failed: Suite['failed'] = [], errors: string[] = [];
  if (report.numRuntimeErrorTestSuites > 0) errors.push('A test suite encountered a runtime error.');
  for (const test of report.testResults) {
    const file = slash(path.relative(work, test.name));
    check(!file.startsWith('../') && !path.isAbsolute(file), 'Test runner selected tests outside the snapshot.');
    for (const assertion of test.assertionResults) {
      const ref = { file, name: assertion.fullName.trim() };
      if (framework === 'jest' && assertion.invocations > 1) errors.push('Jest retried ' + ref.file + ': ' + ref.name);
      if (assertion.status === 'passed') passed.push(ref);
      if (assertion.status === 'failed') failed.push({ ...ref, messages: assertion.failureMessages ?? [] });
    }
    if (test.status === 'failed' && (!test.assertionResults.some((a: any) => a.status === 'failed') || (framework === 'vitest' && test.message)))
      errors.push(test.message || 'Suite failed during collection or setup: ' + file);
  }
  if (!passed.length && !failed.length) errors.push('No executed tests.');
  return { pass: code === 0 && report.success === true && passed.length > 0 && !failed.length && !errors.length,
    passed, failed, errors, skipped: report.numPendingTests + report.numTodoTests };
}
export async function mutate(framework: Framework, work: string, out: string, budget: Budget, label: string, scope: string[]) {
  const dest = path.join(out, label + '.stryker.json');
  const runnerOptions = framework === 'vitest' ? { vitest: { related: false } }
    : { jest: { enableFindRelatedTests: false }, testRunnerNodeArgs: ['--experimental-vm-modules'] };
  const config = { mutate: scope, testRunner: framework, ...runnerOptions, inPlace: false, incremental: false,
    concurrency: 1, coverageAnalysis: 'perTest', reporters: ['json'], plugins: ['@stryker-mutator/' + framework + '-runner'],
    jsonReporter: { fileName: dest }, thresholds: { break: null }, ignorePatterns: ['blindspot-engine.json'],
    allowConsoleColors: false };
  save(path.join(work, 'blindspot-engine.json'), config);
  save(path.join(out, label + '.config.json'), config);
  try {
    const { code, tail } = await budget.run(work, [stryker, 'run', 'blindspot-engine.json'], out, label);
    check(code === 0 && existsSync(dest), 'Stryker did not complete. ' + tail.slice(-1500));
    return parseReport(json(dest));
  } finally { unlinkSync(path.join(work, 'blindspot-engine.json')); }
}
