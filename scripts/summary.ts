// Prints results/suites.json and results/bench.json as Markdown tables, for the job summary.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SuiteResult } from '../src/suite.ts';
import { WAYS } from '../src/ways.ts';

const dir = join(import.meta.dirname, '..', 'results');
const suites: SuiteResult[] = JSON.parse(readFileSync(join(dir, 'suites.json'), 'utf8'));
console.log(
  '### Each suite, each way\n\n| App | Way | Pass | Fail | Seconds | Most common error |\n|---|---|---|---|---|---|',
);
for (const r of suites) {
  const label = WAYS.find((w) => w.id === r.way)?.label ?? r.way;
  console.log(
    `| ${r.app} | \`${label}\` | ${r.pass} | ${r.fail} | ${r.seconds} | ${r.fail || !r.tests ? (r.topError ?? '') : ''} |`,
  );
}
const bench = JSON.parse(readFileSync(join(dir, 'bench.json'), 'utf8'));
const m = bench.machine;
console.log(
  `\n### Requests per second, median of ${m.rounds} rounds of ${m.seconds} s\n\n${m.cpu}, ${m.vcpus} vCPU, ${m.runner}, Node ${m.node}, Bun ${m.bun}, Postgres ${m.postgres}\n`,
);
console.log(
  '| Endpoint @ connections | Node req/s | Bun req/s | Bun / Node | Node p99 ms | Bun p99 ms |\n|---|---|---|---|---|---|',
);
for (const key of Object.keys(bench.summary.node).filter((k) => k.includes('@'))) {
  const n = bench.summary.node[key];
  const b = bench.summary.bun[key];
  console.log(
    `| ${key} | ${n.rps} | ${b.rps} | ${(b.rps / n.rps).toFixed(2)}x | ${n.p99} | ${b.p99} |`,
  );
}
for (const k of ['startMs', 'idleMb', 'peakMb'])
  console.log(`| ${k} | ${bench.summary.node[k]} | ${bench.summary.bun[k]} | | | |`);
