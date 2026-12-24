// npm run suites [-- run1 run2] : every app's suite, every way, as a table and results/suites.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startPostgres } from '../src/postgres.ts';
import { runSuite, type SuiteResult } from '../src/suite.ts';
import { WAYS } from '../src/ways.ts';

const root = join(import.meta.dirname, '..');
const apps = process.argv.slice(2).length ? process.argv.slice(2) : ['run1', 'run2', 'run3'];
const pg = await startPostgres();
const results: SuiteResult[] = [];
try {
  for (const app of apps) {
    await pg.createDatabase(app);
    for (const way of WAYS) {
      const r = runSuite(join(root, 'apps', app), way, pg.url(app));
      results.push(r);
      const counts = r.tests
        ? `${String(r.pass).padStart(3)} pass ${String(r.fail).padStart(3)} fail`
        : 'no tests ran       ';
      console.log(
        `${app}  ${way.label.padEnd(34)} ${counts}  ${String(r.seconds).padStart(5)} s  ${r.fail || !r.tests ? (r.topError ?? '') : ''}`,
      );
    }
  }
} finally {
  await pg.stop();
}
mkdirSync(join(root, 'results'), { recursive: true });
writeFileSync(join(root, 'results', 'suites.json'), `${JSON.stringify(results, null, 2)}\n`);
