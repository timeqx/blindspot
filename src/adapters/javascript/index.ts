import path from 'node:path';
import type { ProjectAdapter } from '../../core/adapter.js';
import { materialize } from '../../evidence.js';
import { detectFramework, productionFile, toolPins } from './project.js';
import { setup } from './setup.js';
import * as runner from './runner.js';

export function javascriptAdapter(root: string): ProjectAdapter {
  const framework = detectFramework(root);
  return {
    id: 'javascript', framework, tools: toolPins(framework),
    capabilities: ['bootstrap', 'suite', 'mutation', 'verification'],
    productionFile, setup, replay: materialize,
    testPath(file) {
      const ext = path.extname(file);
      return file.slice(0, -ext.length) + '.blindspot.test' + (ext === '.cjs' && framework === 'vitest' ? '.mjs' : ext);
    },
    async generate(file, source, requirement, examples) {
      const { planTests, testSource } = await import('./initial-tests.js');
      const plan = planTests(file, source, requirement, examples);
      return { plan, content: testSource(file, plan, framework, root) };
    },
    preflight: (work, out, budget) => runner.preflight(framework, work, out, budget),
    suite: (work, out, budget, label, file, name, update) => runner.suite(framework, work, out, budget, label, file, name, update),
    mutate: (work, out, budget, label, files) => runner.mutate(framework, work, out, budget, label, files)
  };
}
