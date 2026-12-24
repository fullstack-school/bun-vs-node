// What config a suite sees under each runner, from fixtures/env-probe (the first lines of run1's test helper).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runProbe } from '../src/probe.ts';
import { BUN } from '../src/ways.ts';

test("node --test: the helper's test defaults win, because dotenv never overwrites a set variable", () => {
  const p = runProbe(['node', '--test', 'probe.test.js']);
  assert.deepEqual(p, {
    BCRYPT_ROUNDS: '4',
    JWT_SECRET: 'test-jwt-secret',
    NODE_ENV: null,
    DATABASE_URL: null,
  });
});

test('bun test: .env loads before the first line of the helper, so the dev values win', () => {
  const p = runProbe([BUN, 'test']);
  assert.equal(p.BCRYPT_ROUNDS, '10');
  assert.equal(p.JWT_SECRET, 'dev-secret-from-dotenv');
});

test('bun test sets NODE_ENV=test and reads .env.test, which Node never loads', () => {
  const p = runProbe([BUN, 'test']);
  assert.equal(p.NODE_ENV, 'test');
  assert.equal(p.DATABASE_URL, 'postgres://localhost/app_test_from_env_test');
});

test("bun test --no-env-file: the helper's defaults win again", () => {
  const p = runProbe([BUN, 'test', '--no-env-file']);
  assert.equal(p.BCRYPT_ROUNDS, '4');
  assert.equal(p.JWT_SECRET, 'test-jwt-secret');
  assert.equal(p.DATABASE_URL, null);
});

test('running a node:test file directly with bun fails: node:test needs bun test', () => {
  assert.throws(
    () => runProbe([BUN, 'probe.test.js']),
    /Cannot use test outside of the test runner/,
  );
});
