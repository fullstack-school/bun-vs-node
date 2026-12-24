// npm run bench: apps/run1's server on Node and on Bun, the same Postgres behind both.
// BENCH_SECONDS (default 10) per load, BENCH_ROUNDS (default 3), BENCH_CONNECTIONS (default 1,10,50,100).
// Uses DATABASE_URL when set (CI's Postgres service), else an embedded Postgres. Writes results/bench.json.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, release } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import {
  APP,
  endpoints,
  load,
  memory,
  type Runtime,
  seed,
  startServer,
  stopServer,
} from '../src/bench.ts';
import { startPostgres } from '../src/postgres.ts';
import { BUN } from '../src/ways.ts';

const seconds = Number(process.env.BENCH_SECONDS ?? 10);
const rounds = Number(process.env.BENCH_ROUNDS ?? 3);
const connections = (process.env.BENCH_CONNECTIONS ?? '1,10,50,100').split(',').map(Number);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const db = await startPostgres();
await db.createDatabase('bench');
const url = db.url('bench');
execFileSync('node', ['scripts/migrate.js'], {
  cwd: APP,
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'ignore',
});
const c = new pg.Client({ connectionString: url });
await c.connect();
const postgres = (await c.query('SHOW server_version')).rows[0].server_version;
await c.end();

type Sample = { runtime: Runtime; round: number; endpoint: string; connections: number } & Awaited<
  ReturnType<typeof load>
>;
const samples: Sample[] = [];
const starts: Record<Runtime, number[]> = { node: [], bun: [] };
const mem: Record<Runtime, { idleMb: number[]; peakMb: number[] }> = {
  node: { idleMb: [], peakMb: [] },
  bun: { idleMb: [], peakMb: [] },
};

try {
  for (let round = 1; round <= rounds; round++) {
    // Alternate which runtime goes first, so neither always gets the warmer machine.
    const order: Runtime[] = round % 2 ? ['node', 'bun'] : ['bun', 'node'];
    for (const runtime of order) {
      for (let i = 0; i < 5; i++) {
        const s = await startServer(runtime, url);
        starts[runtime].push(s.startMs);
        await stopServer(s);
      }
      const server = await startServer(runtime, url);
      mem[runtime].idleMb.push(memory(server.proc.pid as number).rssMb);
      const eps = endpoints(await seed());
      await load({ ...eps.health, connections: 10, duration: 3 }); // warm-up
      await load({ ...eps.tasks, connections: 10, duration: 3 });
      for (const [endpoint, opts] of Object.entries(eps)) {
        for (const n of connections) {
          const r = await load({ ...opts, connections: n, duration: seconds });
          samples.push({ runtime, round, endpoint, connections: n, ...r });
          console.log(
            `round ${round} ${runtime.padEnd(4)} ${endpoint.padEnd(6)} c=${String(n).padStart(3)} ${String(r.rps).padStart(6)} req/s  p50 ${r.p50} ms  p99 ${r.p99} ms${r.errors || r.non2xx ? `  errors ${r.errors} non2xx ${r.non2xx}` : ''}`,
          );
        }
      }
      mem[runtime].peakMb.push(memory(server.proc.pid as number).peakMb);
      await stopServer(server);
    }
  }
} finally {
  await db.stop();
}

const summary: Record<string, unknown> = {};
for (const runtime of ['node', 'bun'] as Runtime[]) {
  const rows: Record<string, unknown> = {};
  for (const endpoint of ['health', 'tasks', 'login']) {
    for (const n of connections) {
      const xs = samples.filter(
        (s) => s.runtime === runtime && s.endpoint === endpoint && s.connections === n,
      );
      rows[`${endpoint}@${n}`] = {
        rps: median(xs.map((x) => x.rps)),
        p99: median(xs.map((x) => x.p99)),
      };
    }
  }
  summary[runtime] = {
    ...rows,
    startMs: Math.round(median(starts[runtime])),
    idleMb: median(mem[runtime].idleMb),
    peakMb: median(mem[runtime].peakMb),
  };
}
const machine = {
  date: new Date().toISOString(),
  cpu: cpus()[0].model,
  vcpus: availableParallelism(),
  kernel: release(),
  node: process.version,
  bun: execFileSync(BUN, ['--version'], { encoding: 'utf8' }).trim(),
  postgres,
  runner: process.env.RUNNER_NAME
    ? `${process.env.ImageOS ?? ''} ${process.env.ImageVersion ?? ''}`.trim()
    : 'local',
  seconds,
  rounds,
};
mkdirSync(join(import.meta.dirname, '..', 'results'), { recursive: true });
const out = { machine, summary, samples };
writeFileSync(
  join(import.meta.dirname, '..', 'results', 'bench.json'),
  `${JSON.stringify(out, null, 2)}\n`,
);
console.log(JSON.stringify({ machine, summary }, null, 2));
