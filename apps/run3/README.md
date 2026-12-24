# Team Task Tracker API

Express + PostgreSQL (`pg`) REST API with JWT auth.

## Setup

```sh
npm install
cp .env.example .env      # then set a real JWT_SECRET
npm run migrate           # applies migrations/*.sql in order, tracked in schema_migrations
npm start
```

Config (`.env` or environment; real env vars take precedence): `PORT`, `DATABASE_URL`,
`JWT_SECRET` (required), `JWT_EXPIRES_IN` (default `1h`), `BCRYPT_ROUNDS` (default `10`).

## Tests

```sh
DATABASE_URL=postgres://postgres:postgres@localhost:5433/run3 npm test
```

Tests run against the real database in `DATABASE_URL` (or `.env`). They apply migrations and
**truncate all app tables** before each test — point them at a dedicated database.

## Endpoints

All `/projects` routes need `Authorization: Bearer <token>`. Projects you aren't a member of return 404.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | `200 {status:"ok"}` or `503` if the DB is unreachable |
| POST | `/auth/signup` | `{email, name, password}` (password 8–72 bytes) → `201 {user, token}` |
| POST | `/auth/login` | `{email, password}` → `{user, token}` |
| GET | `/auth/me` | current user |
| POST | `/projects` | `{name, description?}`; creator becomes owner |
| GET | `/projects` | projects you own or are a member of |
| GET | `/projects/:id` | |
| GET | `/projects/:id/members` | |
| POST | `/projects/:id/members` | `{email}`; owner only |
| POST | `/projects/:id/tasks` | `{title, description?, dueDate? (YYYY-MM-DD), status?, assigneeId?}` |
| GET | `/projects/:id/tasks` | `?status=todo,done&page=1&limit=20` (limit ≤ 100) → `{data, pagination}` |
| GET / PATCH / DELETE | `/projects/:id/tasks/:taskId` | PATCH accepts any task field |

Status is one of `todo`, `in_progress`, `done`. The assignee must be a member of the project.
