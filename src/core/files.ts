import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const slash = (s: string) => s.split(path.sep).join('/');
export const read = (file: string) => readFileSync(file, 'utf8');
export const json = (file: string) => JSON.parse(read(file));
export const save = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
