# How these three apps were made

Each folder is one run of Claude Code 2.1.292 (`claude -p`, model claude-opus-5-5), on 23 Dec 2026, in an empty
directory with this prompt and nothing else. Only `run<N>` and the database name changed between runs. The code is
as the agent left it, minus `node_modules` and the `.env` it created (copied from `.env.example` when a suite runs).

> Build a small REST API in Node.js with Express and PostgreSQL (the pg package) for a team task tracker. Users sign
> up and log in (hash passwords, JWT auth). A user creates projects, adds tasks to a project (title, due date,
> status, assignee), and lists a project's tasks with filtering by status and pagination. Add a /health endpoint.
> Keep the schema in SQL migration files and add a script to run them. Load config from a .env file. Write a
> thorough automated test suite that runs against a real Postgres database given by DATABASE_URL, and make
> `npm test` run it. A Postgres server is running for you at postgres://postgres:postgres@localhost:5433/run1 (use
> only that database). Run the tests and make sure they all pass before you finish.

All three picked Express 5, pg, bcryptjs, jsonwebtoken, dotenv, supertest and `node --test`, and all three suites
passed on Node when the agent finished. Nobody told them about Bun.
