// A Postgres for the suites: DATABASE_URL when it's set (CI's service container),
// otherwise a throwaway embedded server. Each app gets its own database.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

export type Postgres = {
  url: (db: string) => string;
  createDatabase: (db: string) => Promise<void>;
  stop: () => Promise<void>;
};

export async function startPostgres(): Promise<Postgres> {
  let base = process.env.DATABASE_URL;
  let stop = async () => {};
  if (!base) {
    const dir = mkdtempSync(join(tmpdir(), 'bun-vs-node-pg-'));
    const port = await freePort();
    const server = new EmbeddedPostgres({
      databaseDir: dir,
      port,
      user: 'postgres',
      password: 'postgres',
      persistent: false,
      onLog: () => {},
      onError: () => {},
    });
    await server.initialise();
    await server.start();
    base = `postgres://postgres:postgres@localhost:${port}/postgres`;
    stop = async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    };
  }
  const root = new URL(base);
  const url = (db: string) => {
    const u = new URL(root);
    u.pathname = `/${db}`;
    return u.toString();
  };
  return {
    url,
    stop,
    async createDatabase(db) {
      const c = new pg.Client({ connectionString: base });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
      await c.query(`CREATE DATABASE ${db}`);
      await c.end();
    },
  };
}
