type Outcome = { returned: unknown } | { threw: string };
export type Example = { fn: string; name?: string; args: unknown[]; expected?: Outcome };
export type Plan = { cases: Example[]; open: string[]; basis: 'examples' | 'source examples' | 'requirement' | 'characterization' };

export const caseName = (c: Example, i: number) => c.name ?? ((c.expected ? 'Example ' : 'Observed ') + (i + 1) + ' · ' + c.fn + '(' + c.args.map(a => JSON.stringify(a)).join(', ') + ')');
