// Starts apps/run1's server under one runtime and drives it with autocannon from this (Node) process.
import { type ChildProcess, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import autocannon from 'autocannon';
import { BUN } from './ways.ts';

export const APP = join(import.meta.dirname, '..', 'apps', 'run1');
export const RUNTIMES = { node: ['node', 'src/server.js'], bun: [BUN, 'src/server.js'] } as const;
export type Runtime = keyof typeof RUNTIMES;

const PORT = 4100;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Server = { proc: ChildProcess; startMs: number };

/** Spawn the server and time it until /health (a SELECT 1) first answers 200. */
export async function startServer(runtime: Runtime, databaseUrl: string): Promise<Server> {
  const [cmd, ...args] = RUNTIMES[runtime];
  const env = {
    ...process.env,
    PORT: String(PORT),
    DATABASE_URL: databaseUrl,
    JWT_SECRET: 'bench-secret-not-for-production',
    BCRYPT_ROUNDS: '10',
    NODE_ENV: 'production',
  };
  const t0 = performance.now();
  const proc = spawn(cmd, args, { cwd: APP, env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`${runtime} server exited with ${proc.exitCode}`);
    try {
      if ((await fetch(`${BASE}/health`)).ok) break;
    } catch {}
    await sleep(2);
  }
  return { proc, startMs: performance.now() - t0 };
}

export async function stopServer(s: Server): Promise<void> {
  const gone = new Promise((r) => s.proc.once('exit', r));
  s.proc.kill('SIGTERM');
  await Promise.race([gone, sleep(5000)]);
  if (s.proc.exitCode === null && s.proc.signalCode === null) {
    s.proc.kill('SIGKILL');
    await gone;
  }
}

/** Resident memory now and at its peak, in MB, from /proc (Linux only). */
export function memory(pid: number): { rssMb: number; peakMb: number } {
  const status = readFileSync(`/proc/${pid}/status`, 'utf8');
  const kb = (key: string) => Number(status.match(new RegExp(`${key}:\\s+(\\d+)`))?.[1] ?? 0);
  return {
    rssMb: Math.round(kb('VmRSS') / 102.4) / 10,
    peakMb: Math.round(kb('VmHWM') / 102.4) / 10,
  };
}

/** A user, a project and 100 tasks, half of them todo, through the API itself. */
export async function seed(): Promise<{
  auth: Record<string, string>;
  email: string;
  tasksPath: string;
}> {
  const json = { 'content-type': 'application/json' };
  const email = `bench-${Date.now()}@example.com`;
  const post = async (path: string, body: unknown, headers: Record<string, string>) => {
    const res = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
    if (res.status !== 201) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const signup = await post(
    '/auth/signup',
    { email, name: 'Bench', password: 'correct horse battery' },
    json,
  );
  const auth = { ...json, authorization: `Bearer ${signup.token}` };
  const { project } = await post('/projects', { name: 'Bench' }, auth);
  for (let i = 0; i < 100; i++) {
    await post(
      `/projects/${project.id}/tasks`,
      { title: `Task ${i}`, status: i % 2 ? 'todo' : 'done' },
      auth,
    );
  }
  return { auth, email, tasksPath: `/projects/${project.id}/tasks?status=todo&limit=20` };
}

// #region endpoints
// Three routes from the agent's API, from no work to all CPU:
//   health  GET /health: one SELECT 1
//   tasks   GET /projects/:id/tasks?status=todo: JWT verify, then four queries (the user, the project,
//           then the page of tasks and its count side by side)
//   login   POST /auth/login: one SELECT, then a bcryptjs compare at cost 10 (pure JavaScript)
export function endpoints(s: Awaited<ReturnType<typeof seed>>) {
  return {
    health: { url: `${BASE}/health` },
    tasks: { url: BASE + s.tasksPath, headers: s.auth },
    login: {
      url: `${BASE}/auth/login`,
      method: 'POST' as const,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: s.email, password: 'correct horse battery' }),
    },
  };
}
// #endregion

export type Load = { rps: number; p50: number; p99: number; errors: number; non2xx: number };

export async function load(opts: autocannon.Options): Promise<Load> {
  const r = await autocannon(opts);
  return {
    rps: Math.round(r.requests.average),
    p50: r.latency.p50,
    p99: r.latency.p99,
    errors: r.errors + r.timeouts,
    non2xx: r.non2xx,
  };
}
