// Shared test setup. Tests run against the real database in DATABASE_URL
// (falling back to the value in .env). Every test starts from empty tables.
process.env.JWT_SECRET ||= 'test-jwt-secret';
process.env.BCRYPT_ROUNDS ||= '4'; // keep hashing fast in tests

const request = require('supertest');
const db = require('../src/db');
const { runMigrations } = require('../src/migrate');
const { createApp } = require('../src/app');

const app = createApp();

async function migrate() {
  const client = await db.pool.connect();
  try {
    await runMigrations(client);
  } finally {
    client.release();
  }
}

async function resetDb() {
  await db.query('TRUNCATE tasks, project_members, projects, users RESTART IDENTITY CASCADE');
}

let userCounter = 0;
async function signup(overrides = {}) {
  userCounter += 1;
  const body = {
    email: `user${userCounter}-${Date.now()}@example.com`,
    name: `User ${userCounter}`,
    password: 'correct horse battery',
    ...overrides,
  };
  const res = await request(app).post('/auth/signup').send(body);
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...res.body, password: body.password, auth: { Authorization: `Bearer ${res.body.token}` } };
}

async function createProject(user, body = { name: 'Project' }) {
  const res = await request(app).post('/projects').set(user.auth).send(body);
  if (res.status !== 201) throw new Error(`createProject failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.project;
}

async function addMember(owner, projectId, member) {
  const res = await request(app)
    .post(`/projects/${projectId}/members`)
    .set(owner.auth)
    .send({ userId: member.user.id });
  if (res.status !== 201) throw new Error(`addMember failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.member;
}

async function createTask(user, projectId, body) {
  const res = await request(app).post(`/projects/${projectId}/tasks`).set(user.auth).send(body);
  if (res.status !== 201) throw new Error(`createTask failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.task;
}

module.exports = { app, db, request, migrate, resetDb, signup, createProject, addMember, createTask };
