// The ways to run one app's test suite. Each is the command a developer would try first.
// The bun commands use the bun binary from this repo's node_modules (the npm package "bun").
import { join } from 'node:path';

export const BUN = join(import.meta.dirname, '..', 'node_modules', '.bin', 'bun');
const GLOB = 'test/**/*.test.js';

export type Way = { id: string; label: string; cmd: string[] };

// #region ways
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
// #endregion
