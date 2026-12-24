// Shared test setup. Tests run against the real database in DATABASE_URL
// (from the environment or .env) and truncate all tables between tests.
require('dotenv').config({ quiet: true });
process.env.JWT_SECRET ||= 'test-secret';
process.env.BCRYPT_ROUNDS = '4'; // keep hashing fast in tests

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set to run the tests');

const request = require('supertest');
const { migrate } = require('../scripts/migrate');
const { createApp } = require('../src/app');
const { pool } = require('../src/db');

const app = createApp();

async function setupDb() {
  await migrate(process.env.DATABASE_URL, { log: () => {} });
}

async function resetDb() {
  await pool.query('TRUNCATE tasks, project_members, projects, users RESTART IDENTITY CASCADE');
}

let counter = 0;
async function signup(overrides = {}) {
  counter += 1;
  const body = {
    email: `user${counter}@example.com`,
    password: 'password123',
    name: `User ${counter}`,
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
  const res = await request(app).post(`/projects/${projectId}/members`).set(owner.auth).send({ userId: member.user.id });
  if (res.status !== 201) throw new Error(`addMember failed: ${res.status} ${JSON.stringify(res.body)}`);
}

async function createTask(user, projectId, body) {
  const res = await request(app).post(`/projects/${projectId}/tasks`).set(user.auth).send(body);
  if (res.status !== 201) throw new Error(`createTask failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.task;
}

module.exports = { app, pool, request, setupDb, resetDb, signup, createProject, addMember, createTask };
