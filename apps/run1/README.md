# Task Tracker API

Small REST API for a team task tracker, built with Express 5 and PostgreSQL (`pg`).

## Setup

```sh
npm install
cp .env.example .env      # then edit DATABASE_URL / JWT_SECRET
npm run migrate           # applies migrations/*.sql in order (idempotent)
npm start
```

Configuration is read from `.env`; real environment variables take precedence.

| Variable         | Default | Notes                         |
| ---------------- | ------- | ----------------------------- |
| `DATABASE_URL`   | —       | required                      |
| `JWT_SECRET`     | —       | required                      |
| `PORT`           | `3000`  |                               |
| `JWT_EXPIRES_IN` | `1h`    | any `jsonwebtoken` duration   |
| `BCRYPT_ROUNDS`  | `10`    |                               |

## Tests

```sh
DATABASE_URL=postgres://... npm test
```

The suite runs against the real database (falling back to `.env`). It applies
migrations, then **truncates all app tables before each test**, so point it at
a dedicated database. Test files run one at a time because they share it.

## API

Send `Authorization: Bearer <token>` on everything except `/health`, `/auth/signup` and `/auth/login`.
Errors look like `{ "error": "...", "details": { "field": "message" } }`.

| Method | Path | Notes |
| ------ | ---- | ----- |
| GET    | `/health` | `200 {status:"ok"}` or `503` if the DB can't be reached |
| POST   | `/auth/signup` | `{email, name, password}` (password 8–72 chars) → `201 {user, token}` |
| POST   | `/auth/login` | `{email, password}` → `{user, token}` |
| GET    | `/auth/me` | current user |
| POST   | `/projects` | `{name, description?}`; the creator becomes owner and member |
| GET    | `/projects` | projects you are a member of |
| GET    | `/projects/:id` | |
| DELETE | `/projects/:id` | owner only |
| GET    | `/projects/:id/members` | |
| POST   | `/projects/:id/members` | owner only; `{userId}` or `{email}` |
| DELETE | `/projects/:id/members/:userId` | owner only; unassigns that user's tasks |
| POST   | `/projects/:id/tasks` | `{title, description?, status?, dueDate?, assigneeId?}` |
| GET    | `/projects/:id/tasks` | `?status=todo,done&page=1&limit=20` (limit ≤ 100) |
| GET    | `/projects/:id/tasks/:taskId` | |
| PATCH  | `/projects/:id/tasks/:taskId` | any subset of the task fields; `null` clears nullable ones |
| DELETE | `/projects/:id/tasks/:taskId` | |

- `status` is one of `todo`, `in_progress`, `done` (default `todo`).
- `dueDate` is a `YYYY-MM-DD` calendar date.
- `assigneeId` has to be a member of the project.
- Any project member can manage tasks. If you aren't a member, the project returns `404`.
- The task list is ordered by id and returns `{ data, pagination: { page, limit, total, totalPages } }`.
