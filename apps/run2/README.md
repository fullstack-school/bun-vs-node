# Task Tracker API

Express + PostgreSQL REST API for a team task tracker.

## Setup

```sh
npm install
cp .env.example .env   # then set JWT_SECRET (and DATABASE_URL if different)
npm run migrate        # applies migrations/*.sql in order; safe to re-run
npm start
```

Config (`.env` or environment): `DATABASE_URL`, `JWT_SECRET` (both required), `PORT` (3000), `JWT_EXPIRES_IN` (1h), `BCRYPT_ROUNDS` (12).

## Tests

`npm test` runs migrations and then the suite against the database in `DATABASE_URL`.
**It truncates all tables between tests**, so point it at a disposable database.

## Endpoints

All routes except `/health`, `/auth/signup` and `/auth/login` need `Authorization: Bearer <token>`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | `200 {status:"ok"}`, or `503` if the database is unreachable |
| POST | `/auth/signup` | `{email, password, name}` → `201 {user, token}` |
| POST | `/auth/login` | `{email, password}` → `{user, token}` |
| GET | `/auth/me` | current user |
| POST | `/projects` | `{name, description?}`; the caller becomes the owner |
| GET | `/projects` | projects the caller owns or is a member of |
| GET | `/projects/:id` | |
| GET | `/projects/:id/members` | |
| POST | `/projects/:id/members` | owner only; `{userId}` or `{email}` |
| POST | `/projects/:id/tasks` | `{title, dueDate?: "YYYY-MM-DD", status?: todo\|in_progress\|done, assigneeId?}` |
| GET | `/projects/:id/tasks` | `?status=todo,done&page=1&limit=20` (limit ≤ 100) → `{data, pagination:{page,limit,total,totalPages}}` |
| GET/PATCH/DELETE | `/projects/:id/tasks/:taskId` | PATCH accepts any subset of the task fields |

Any project member can manage that project's tasks, and an assignee has to be a member.
If you aren't a member, a project returns 404, so you can't tell whether it exists.
Validation errors come back as `400 {error, details: {field: message}}`.
