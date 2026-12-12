import type { Finding } from '../evidence.js';
import type { Budget, Suite } from './execution.js';
import type { Plan } from './plan.js';
import { javascriptAdapter } from '../adapters/javascript/index.js';
import { pythonProject } from '../adapters/python/project.js';
import { pythonAdapter } from '../adapters/python/index.js';

export interface ProjectAdapter {
  id: string;
  testPath(file: string): string;
  setup(root: string, file: string, out: string, budget: Budget): Promise<void>;
  replay(source: string, mutation: Finding): string;
  framework: string;
  tools: Record<string, string>;
  capabilities: readonly string[];
  productionFile(file: string): boolean;
  generate(file: string, source: string, requirement: string | undefined, examples: unknown, work: string, out: string, budget: Budget): Promise<{ plan: Plan; content: string }>;
  preflight(work: string, out: string, budget: Budget): Promise<void>;
  suite(work: string, out: string, budget: Budget, label: string, file?: string, name?: string, update?: boolean): Promise<Suite>;
  mutate(work: string, out: string, budget: Budget, label: string, files: string[], baseline?: Suite): Promise<{ findings: Finding[]; sources: Record<string, string> }>;
}

export function discoverAdapter(root: string): ProjectAdapter {
  return pythonProject(root) ? pythonAdapter(root) : javascriptAdapter(root);
}
