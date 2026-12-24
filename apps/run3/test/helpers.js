// Shared test setup. Tests run against the real database in DATABASE_URL
// (falling back to .env); every table is truncated before each test.
process.env.JWT_SECRET ||= 'test-secret';
process.env.BCRYPT_ROUNDS = '4'; // keep hashing fast in tests

const request = require('supertest');
const config = require('../src/config');
const db = require('../src/db');
const { createApp } = require('../src/app');
const { migrate } = require('../scripts/migrate');

const app = createApp();

async function setupDatabase() {
  await migrate(config.databaseUrl, { log: () => {} });
}

async function resetDatabase() {
  await db.query('TRUNCATE tasks, project_members, projects, users RESTART IDENTITY CASCADE');
}

async function closeDatabase() {
  await db.pool.end();
}

let userCounter = 0;
async function createUser(overrides = {}) {
  userCounter += 1;
  const body = {
    email: `user${userCounter}@example.com`,
    name: `User ${userCounter}`,
    password: 'correct horse battery',
    ...overrides,
  };
  const res = await request(app).post('/auth/signup').send(body).expect(201);
  return { ...res.body.user, token: res.body.token, password: body.password };
}

async function createProject(user, body = { name: 'Project' }) {
  const res = await request(app)
    .post('/projects')
    .set('Authorization', `Bearer ${user.token}`)
    .send(body)
    .expect(201);
  return res.body.project;
}

async function createTask(user, projectId, body = {}) {
  const res = await request(app)
    .post(`/projects/${projectId}/tasks`)
    .set('Authorization', `Bearer ${user.token}`)
    .send({ title: 'Task', ...body })
    .expect(201);
  return res.body.task;
}

async function addMember(owner, projectId, member) {
  await request(app)
    .post(`/projects/${projectId}/members`)
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ email: member.email })
    .expect(201);
}

// Authenticated request helper: api(user).get('/path')
function api(user) {
  const agent = request(app);
  const wrap = (method) => (url) => {
    const req = agent[method](url);
    return user ? req.set('Authorization', `Bearer ${user.token}`) : req;
  };
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), delete: wrap('delete') };
}

module.exports = {
  app,
  db,
  config,
  request,
  api,
  setupDatabase,
  resetDatabase,
  closeDatabase,
  createUser,
  createProject,
  createTask,
  addMember,
};
