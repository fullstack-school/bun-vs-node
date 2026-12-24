// Each finding is a test: the three agent-built suites run under Node and under Bun against one Postgres.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { type Postgres, startPostgres } from '../src/postgres.ts';
import { runSuite } from '../src/suite.ts';
import { WAYS } from '../src/ways.ts';

const APPS = ['run1', 'run2', 'run3'];
const way = (id: string) => {
  const w = WAYS.find((x) => x.id === id);
  if (!w) throw new Error(id);
  return w;
};
let pg: Postgres;
const run = (app: string, id: string) =>
  runSuite(join(import.meta.dirname, '..', 'apps', app), way(id), pg.url(app));
const POOL_ENDED = 'Cannot use a pool after calling end on the pool';

before(async () => {
  pg = await startPostgres();
  for (const app of APPS) await pg.createDatabase(app);
});
after(() => pg.stop());

for (const app of APPS) {
  describe(app, () => {
    test('passes every test under node --test, the way its agent ran it', () => {
      const r = run(app, 'node');
      assert.ok(r.tests > 80, `${r.tests} tests`);
      assert.equal(r.fail, 0);
    });

    test('fails under bun test: every file shares one pg pool, and the first to finish ends it', () => {
      const r = run(app, 'bun-test');
      assert.equal(r.tests, run(app, 'node').tests, 'bun test finds the same tests');
      assert.ok(r.fail > r.tests / 2, `${r.fail} of ${r.tests} failed`);
      assert.match(r.topError ?? '', new RegExp(POOL_ENDED));
    });

    test("fails the same way on Node's own runner with every file in one process", () => {
      const r = run(app, 'node-one-process');
      assert.ok(r.fail > 0);
      assert.match(r.topError ?? '', new RegExp(POOL_ENDED));
    });

    test('passes every test under bun test --isolate', () => {
      const r = run(app, 'bun-isolate-no-env');
      assert.equal(r.fail, 0);
      assert.equal(r.pass, run(app, 'node').pass);
    });
  });
}

test('bun --bun run test runs no tests: Bun has no --test flag and reads the glob as a file', () => {
  const r = run('run1', 'bun-run');
  assert.equal(r.tests, 0);
  assert.notEqual(r.exit, 0);
  assert.match(r.topError ?? '', /Module not found/);
});
