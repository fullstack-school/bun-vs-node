# bun-vs-node

[![ci](https://github.com/fullstack-school/bun-vs-node/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/bun-vs-node/actions/workflows/ci.yml) [![measure](https://github.com/fullstack-school/bun-vs-node/actions/workflows/measure.yml/badge.svg)](https://github.com/fullstack-school/bun-vs-node/actions/workflows/measure.yml) [![Node 24.7+](https://img.shields.io/badge/node-24.7%2B-2f6f4f)](https://nodejs.org) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/bun-vs-node)

Runs the test suites of three Express and Postgres APIs that Claude Code built, under Node and five ways under Bun, and times the same server on both runtimes with Postgres behind it.

<!-- run -->
```console
$ npm run -s suites -- run1
run1  node --test                         84 pass   0 fail  … s
run1  node --test --test-isolation=none   25 pass  59 fail  … s  Error: Cannot use a pool after calling end on the pool
run1  bun --bun run test                 no tests ran  … s  error: Module not found 'test/**/*.test.js'
run1  bun test                            … fail  … s  error: Cannot use a pool after calling end on the pool
run1  bun test --isolate                  84 pass   0 fail  … s
run1  bun test --isolate --no-env-file    84 pass   0 fail  … s
```

## What it shows

The article is [Bun vs Node: does your test suite pass on Bun?](https://fullstack.school/bun-vs-node/).

- All three suites (84, 102 and 95 tests) pass under `node --test` and fail mostly under `bun test`. Every
  failure is the same error: `bun test` loads every file into one process, and the first file's
  `after(() => db.pool.end())` closes the pg pool that every other file imported. Node's own runner fails the
  same way with `--test-isolation=none`.
- `bun test --isolate` passes all 281 tests. The app code needed no change.
- Bun reads `.env` before the first line of the test helper runs, so run1's `process.env.BCRYPT_ROUNDS ||= '4'`
  loses to the `.env` value of 10 and its suite takes about 15 s instead of 3. `bun test` also sets
  `NODE_ENV=test` and reads `.env.test`, which Node never loads. `--no-env-file` (or `env = false` in
  `bunfig.toml`) puts the defaults back.
- `bun --bun run test` runs nothing: Bun has no `--test` flag, so it reads the glob as a file name.
- The `measure` workflow times run1's server on both runtimes on an `ubuntu-24.04` runner with a Postgres 17
  service: requests per second for `/health`, the Postgres-backed task list and login, at 1 to 100 connections,
  plus start time and memory. Its job summary has the table; the article quotes one run.

## Run it

```bash
git clone https://github.com/fullstack-school/bun-vs-node.git && cd bun-vs-node
npm install        # also installs each app from its own lockfile, and Bun 1.5.0 from npm
npm test           # every finding above as a test, on a throwaway embedded Postgres
npm run suites     # all three apps, every way; writes results/suites.json
npm run bench      # Node vs Bun, about 13 minutes; BENCH_SECONDS and BENCH_ROUNDS shorten it
```

Set `DATABASE_URL` to use your own Postgres instead of the embedded one. Each app gets its own database on it.

## Use it in your project

Run your existing `node:test` suite on Bun with a fresh module registry per file and without Bun's `.env`
loading, so it sees the same config Node gives it:

```bash
bun test --isolate --no-env-file
```

Then compare the counts with `node --test`. The ways this repo tries are in `src/ways.ts`:

<!-- include: src/ways.ts#ways -->
```ts
export const WAYS: Way[] = [
  // What the agent wrote in package.json: one child process per test file.
  { id: 'node', label: 'node --test', cmd: ['node', '--test', '--test-concurrency=1', GLOB] },
  // Node's own runner with every file imported into one process, the way bun test runs them.
  {
    id: 'node-one-process',
    label: 'node --test --test-isolation=none',
    cmd: ['node', '--test', '--test-isolation=none', GLOB],
  },
  // npm test through Bun, with node aliased to bun.
  { id: 'bun-run', label: 'bun --bun run test', cmd: [BUN, '--bun', 'run', 'test'] },
  // Bun's test runner as it comes.
  { id: 'bun-test', label: 'bun test', cmd: [BUN, 'test'] },
  // A fresh global and module registry per file.
  { id: 'bun-isolate', label: 'bun test --isolate', cmd: [BUN, 'test', '--isolate'] },
  // Isolated, and without Bun's automatic .env loading.
  {
    id: 'bun-isolate-no-env',
    label: 'bun test --isolate --no-env-file',
    cmd: [BUN, 'test', '--isolate', '--no-env-file'],
  },
];
```

## How it works

| File | What it does |
|---|---|
| `apps/run1`, `run2`, `run3` | The three APIs as Claude Code wrote them, from the prompt in `apps/PROMPT.md` |
| `src/ways.ts` | The six commands each suite runs under |
| `src/suite.ts` | Runs one suite one way and reads the pass and fail counts from the runner's summary |
| `src/postgres.ts` | `DATABASE_URL` when set, otherwise an embedded Postgres; one database per app |
| `fixtures/env-probe` | The first lines of run1's test helper, printing the config each runner gives it |
| `src/bench.ts`, `scripts/bench.ts` | Starts run1's server under each runtime and drives it with autocannon |
| `.github/workflows/measure.yml` | The suites and the bench on `ubuntu-24.04` with a Postgres 17 service |

## What the tests prove

- Each app passes every test under `node --test`, the way its agent ran it.
- Each app fails more than half its tests under `bun test`, and the most common error is the ended pool.
- Each app fails the same way under `node --test --test-isolation=none`.
- Each app passes every test under `bun test --isolate`.
- `bun --bun run test` runs no tests and exits with an error.
- Under `node --test` the helper's test defaults win; under `bun test` the `.env` values do, `NODE_ENV` is `test`
  and `.env.test` is read; with `--no-env-file` the defaults win again.
- A `node:test` file run directly with `bun` throws "Cannot use test outside of the test runner".

## Limits

- One app shape: Express 5, pg, bcryptjs and jsonwebtoken, CommonJS, no native addons. An app with `sharp`,
  `pg-native`, `async_hooks`-based tracing or an APM agent has more to check.
- How many tests fail under plain `bun test` depends on which file Bun loads first, which is directory order.
- The bench runs the load generator, the server and Postgres on one 4-vCPU runner, so they share the CPU. The
  numbers move between runs and runners; compare the ratio, not the absolute values.
- Bun 1.5.0 and Node 24. Both change fast: rerun `npm test` on newer versions before you trust this.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/bun-vs-node/issues).
