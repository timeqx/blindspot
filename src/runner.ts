import { discoverAdapter } from './core/adapter.js';
import type { Budget } from './core/execution.js';

export * from './core/execution.js';

export function preflight(work: string, out: string, budget: Budget) {
  return discoverAdapter(work).preflight(work, out, budget);
}
export function suite(work: string, out: string, budget: Budget, label: string, file?: string, name?: string, update?: boolean) {
  return discoverAdapter(work).suite(work, out, budget, label, file, name, update);
}
export function mutate(work: string, out: string, budget: Budget, label: string, files: string[]) {
  return discoverAdapter(work).mutate(work, out, budget, label, files);
}
