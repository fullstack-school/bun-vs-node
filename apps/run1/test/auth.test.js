const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, migrate, resetDb, signup } = require('./helpers');
const jwt = require('jsonwebtoken');
const config = require('../src/config');

describe('auth', () => {
  before(migrate);
  beforeEach(resetDb);
  after(() => db.pool.end());

  describe('POST /auth/signup', () => {
    it('creates a user and returns a token without exposing the password', async () => {
      const res = await request(app)
        .post('/auth/signup')
        .send({ email: 'Alice@Example.com', name: ' Alice ', password: 'supersecret1' });
      assert.equal(res.status, 201);
      assert.equal(res.body.user.email, 'alice@example.com');
      assert.equal(res.body.user.name, 'Alice');
      assert.equal(typeof res.body.user.id, 'number');
      assert.ok(res.body.user.createdAt);
      assert.equal(res.body.user.password, undefined);
      assert.equal(res.body.user.passwordHash, undefined);
      assert.equal(typeof res.body.token, 'string');

      const payload = jwt.verify(res.body.token, config.jwtSecret);
      assert.equal(payload.sub, String(res.body.user.id));
      assert.ok(payload.exp > payload.iat);
    });

    it('stores a bcrypt hash, not the plaintext password', async () => {
      await request(app)
        .post('/auth/signup')
        .send({ email: 'bob@example.com', name: 'Bob', password: 'supersecret1' })
        .expect(201);
      const { rows } = await db.query('SELECT password_hash FROM users WHERE email = $1', ['bob@example.com']);
      assert.notEqual(rows[0].password_hash, 'supersecret1');
      assert.match(rows[0].password_hash, /^\$2[aby]\$\d{2}\$/);
    });

    it('rejects duplicate emails case-insensitively', async () => {
      await signup({ email: 'dup@example.com' });
      const res = await request(app)
        .post('/auth/signup')
        .send({ email: 'DUP@example.com', name: 'Dup', password: 'supersecret1' });
      assert.equal(res.status, 409);
      assert.match(res.body.error, /already exists/);
    });

    it('validates all fields and reports every error', async () => {
      const res = await request(app).post('/auth/signup').send({ email: 'not-an-email', password: 'short' });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'Validation failed');
      assert.ok(res.body.details.email);
      assert.ok(res.body.details.name);
      assert.ok(res.body.details.password);
    });

    it('rejects non-string fields', async () => {
      const res = await request(app)
        .post('/auth/signup')
        .send({ email: ['a@b.co'], name: 42, password: { x: 1 } });
      assert.equal(res.status, 400);
      assert.deepEqual(Object.keys(res.body.details).sort(), ['email', 'name', 'password']);
    });

    it('rejects passwords longer than bcrypt can handle', async () => {
      const res = await request(app)
        .post('/auth/signup')
        .send({ email: 'long@example.com', name: 'Long', password: 'x'.repeat(73) });
      assert.equal(res.status, 400);
      assert.ok(res.body.details.password);
    });

    it('rejects a missing or non-object body', async () => {
      let res = await request(app).post('/auth/signup');
      assert.equal(res.status, 400);
      res = await request(app).post('/auth/signup').set('Content-Type', 'application/json').send('[1,2]');
      assert.equal(res.status, 400);
    });

    it('rejects malformed JSON', async () => {
      const res = await request(app)
        .post('/auth/signup')
        .set('Content-Type', 'application/json')
        .send('{"email": ');
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'Malformed JSON body');
    });
  });

  describe('POST /auth/login', () => {
    it('returns a token for valid credentials (email is case-insensitive)', async () => {
      const user = await signup({ email: 'carol@example.com' });
      const res = await request(app)
        .post('/auth/login')
        .send({ email: 'CAROL@example.com', password: user.password });
      assert.equal(res.status, 200);
      assert.equal(res.body.user.id, user.user.id);
      assert.equal(typeof res.body.token, 'string');

      const me = await request(app).get('/auth/me').set('Authorization', `Bearer ${res.body.token}`);
      assert.equal(me.status, 200);
      assert.equal(me.body.user.email, 'carol@example.com');
    });

    it('rejects a wrong password', async () => {
      await signup({ email: 'dave@example.com' });
      const res = await request(app).post('/auth/login').send({ email: 'dave@example.com', password: 'wrong-password' });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid email or password');
      assert.equal(res.body.token, undefined);
    });

    it('rejects an unknown email with the same message', async () => {
      const res = await request(app).post('/auth/login').send({ email: 'ghost@example.com', password: 'whatever123' });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid email or password');
    });

    it('requires email and password', async () => {
      const res = await request(app).post('/auth/login').send({});
      assert.equal(res.status, 400);
      assert.ok(res.body.details.email);
      assert.ok(res.body.details.password);
    });
  });

  describe('authentication middleware', () => {
    it('GET /auth/me returns the current user', async () => {
      const user = await signup();
      const res = await request(app).get('/auth/me').set(user.auth);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.user, user.user);
    });

    it('rejects requests without a token', async () => {
      const res = await request(app).get('/auth/me');
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Authentication required');
    });

    it('rejects non-Bearer schemes', async () => {
      const user = await signup();
      const res = await request(app).get('/auth/me').set('Authorization', `Basic ${user.token}`);
      assert.equal(res.status, 401);
    });

    it('rejects malformed tokens', async () => {
      const res = await request(app).get('/auth/me').set('Authorization', 'Bearer not.a.jwt');
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid or expired token');
    });

    it('rejects tokens signed with a different secret', async () => {
      const user = await signup();
      const forged = jwt.sign({ sub: String(user.user.id) }, 'some-other-secret');
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${forged}`);
      assert.equal(res.status, 401);
    });

    it('rejects unsigned (alg=none) tokens', async () => {
      const user = await signup();
      const unsigned = jwt.sign({ sub: String(user.user.id) }, null, { algorithm: 'none' });
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${unsigned}`);
      assert.equal(res.status, 401);
    });

    it('rejects expired tokens', async () => {
      const user = await signup();
      const expired = jwt.sign(
        { sub: String(user.user.id), exp: Math.floor(Date.now() / 1000) - 60 },
        config.jwtSecret,
      );
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${expired}`);
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid or expired token');
    });

    it('rejects tokens for users that no longer exist', async () => {
      const user = await signup();
      await db.query('DELETE FROM users WHERE id = $1', [user.user.id]);
      const res = await request(app).get('/auth/me').set(user.auth);
      assert.equal(res.status, 401);
    });

    it('rejects tokens with a non-numeric subject', async () => {
      const token = jwt.sign({ sub: 'abc' }, config.jwtSecret);
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${token}`);
      assert.equal(res.status, 401);
    });
  });
});
