// Runs one app's suite one way and reads the counts from the runner's own summary.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Way } from './ways.ts';

export type SuiteResult = {
  app: string;
  way: string;
  exit: number;
  tests: number;
  pass: number;
  fail: number;
  seconds: number;
  topError: string | null;
};

const num = (out: string, re: RegExp) => Number(out.match(re)?.[1] ?? 0);

/** The error line printed most often, so a run that fails 57 tests names its one cause. */
export function topError(out: string): string | null {
  const counts = new Map<string, number>();
  for (const m of out.matchAll(/^\s*(?:error: |\w*Error: )(.+)$/gm)) {
    const line = m[0].trim().slice(0, 160);
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  let best: string | null = null;
  let n = 0;
  for (const [line, c] of counts) if (c > n) [best, n] = [line, c];
  return best;
}

export function parseCounts(out: string): { tests: number; pass: number; fail: number } {
  if (/^ℹ tests \d+/m.test(out)) {
    const tests = num(out, /^ℹ tests (\d+)/m);
    const pass = num(out, /^ℹ pass (\d+)/m);
    // node counts tests cancelled by a failed hook apart from fails: both are tests that didn't pass.
    return { tests, pass, fail: tests - pass };
  }
  const ran = num(out, /^Ran (\d+) tests? across/m);
  return { tests: ran, pass: num(out, /^\s*(\d+) pass$/m), fail: num(out, /^\s*(\d+) fail$/m) };
}

/**
 * Each app keeps its config in .env, copied from .env.example the way its README says.
 * DATABASE_URL from the environment wins over .env under both runtimes.
 */
export function runSuite(appDir: string, way: Way, databaseUrl: string): SuiteResult {
  const dotenv = join(appDir, '.env');
  if (!existsSync(dotenv)) copyFileSync(join(appDir, '.env.example'), dotenv);
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: databaseUrl };
  delete env.NODE_ENV;
  delete env.NODE_TEST_CONTEXT; // set when this runs inside node --test; the child would report to us
  const t0 = performance.now();
  const r = spawnSync(way.cmd[0], way.cmd.slice(1), {
    cwd: appDir,
    env,
    encoding: 'utf8',
    timeout: 180_000,
  });
  const seconds = (performance.now() - t0) / 1000;
  const out = `${r.stdout}\n${r.stderr}`.replaceAll(`${appDir}/`, '');
  return {
    app: appDir.split('/').at(-1) ?? appDir,
    way: way.id,
    exit: r.status ?? -1,
    ...parseCounts(out),
    seconds: Math.round(seconds * 10) / 10,
    topError: topError(out),
  };
}
