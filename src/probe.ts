// Runs fixtures/env-probe one way and returns the config its test printed.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

export type Probe = {
  BCRYPT_ROUNDS: string;
  JWT_SECRET: string;
  NODE_ENV: string | null;
  DATABASE_URL: string | null;
};

export const PROBE_DIR = join(import.meta.dirname, '..', 'fixtures', 'env-probe');

export function runProbe(cmd: string[]): Probe {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['NODE_ENV', 'DATABASE_URL', 'BCRYPT_ROUNDS', 'JWT_SECRET', 'NODE_TEST_CONTEXT'])
    delete env[k];
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd: PROBE_DIR, env, encoding: 'utf8' });
  const line = `${r.stdout}\n${r.stderr}`.match(/PROBE (\{.*\})/);
  if (!line) throw new Error(`no PROBE line from ${cmd.join(' ')}:\n${r.stdout}\n${r.stderr}`);
  return JSON.parse(line[1]);
}
