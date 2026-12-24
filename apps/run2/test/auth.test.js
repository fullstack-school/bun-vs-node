const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { app, pool, request, setupDb, resetDb, signup } = require('./helpers');

describe('auth', () => {
  before(setupDb);
  beforeEach(resetDb);
  after(() => pool.end());

  describe('POST /auth/signup', () => {
    it('creates a user and returns a token without the password hash', async () => {
      const res = await request(app)
        .post('/auth/signup')
        .send({ email: 'Alice@Example.com ', password: 'supersecret', name: ' Alice ' });
      assert.equal(res.status, 201);
      assert.equal(res.body.user.email, 'alice@example.com');
      assert.equal(res.body.user.name, 'Alice');
      assert.equal(typeof res.body.user.id, 'number');
      assert.equal(res.body.user.password_hash, undefined);
      assert.equal(res.body.user.passwordHash, undefined);
      const payload = jwt.verify(res.body.token, process.env.JWT_SECRET);
      assert.equal(payload.sub, String(res.body.user.id));
      assert.ok(payload.exp > payload.iat);
    });

    it('stores a bcrypt hash, not the plaintext password', async () => {
      await signup({ email: 'bob@example.com', password: 'plaintext-pw' });
      const { rows } = await pool.query("SELECT password_hash FROM users WHERE email = 'bob@example.com'");
      assert.notEqual(rows[0].password_hash, 'plaintext-pw');
      assert.match(rows[0].password_hash, /^\$2[aby]\$\d{2}\$/);
    });

    it('rejects a duplicate email case-insensitively', async () => {
      await signup({ email: 'dup@example.com' });
      const res = await request(app)
        .post('/auth/signup')
        .send({ email: 'DUP@example.com', password: 'password123', name: 'Dup' });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'Email is already registered');
    });

    it('handles concurrent duplicate signups with a single success', async () => {
      const body = { email: 'race@example.com', password: 'password123', name: 'Race' };
      const results = await Promise.all([1, 2, 3].map(() => request(app).post('/auth/signup').send(body)));
      const statuses = results.map((r) => r.status).sort();
      assert.deepEqual(statuses, [201, 409, 409]);
    });

    const invalid = [
      ['missing email', { password: 'password123', name: 'X' }, 'email'],
      ['malformed email', { email: 'not-an-email', password: 'password123', name: 'X' }, 'email'],
      ['non-string email', { email: 42, password: 'password123', name: 'X' }, 'email'],
      ['missing password', { email: 'a@b.co', name: 'X' }, 'password'],
      ['short password', { email: 'a@b.co', password: 'short', name: 'X' }, 'password'],
      ['password over 72 bytes', { email: 'a@b.co', password: 'é'.repeat(40), name: 'X' }, 'password'],
      ['missing name', { email: 'a@b.co', password: 'password123' }, 'name'],
      ['blank name', { email: 'a@b.co', password: 'password123', name: '   ' }, 'name'],
    ];
    for (const [label, body, field] of invalid) {
      it(`rejects ${label}`, async () => {
        const res = await request(app).post('/auth/signup').send(body);
        assert.equal(res.status, 400);
        assert.equal(res.body.error, 'Validation failed');
        assert.ok(res.body.details[field], `expected error for ${field}`);
      });
    }

    it('reports all field errors at once', async () => {
      const res = await request(app).post('/auth/signup').send({});
      assert.equal(res.status, 400);
      assert.deepEqual(Object.keys(res.body.details).sort(), ['email', 'name', 'password']);
    });

    it('rejects malformed JSON', async () => {
      const res = await request(app).post('/auth/signup').set('Content-Type', 'application/json').send('{"email":');
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'Malformed JSON body');
    });

    it('rejects a non-object body', async () => {
      const res = await request(app).post('/auth/signup').send([1, 2]);
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'Request body must be a JSON object');
    });

    it('rejects a missing body', async () => {
      const res = await request(app).post('/auth/signup');
      assert.equal(res.status, 400);
    });
  });

  describe('POST /auth/login', () => {
    it('returns a token for valid credentials (email is case-insensitive)', async () => {
      const user = await signup({ email: 'carol@example.com', password: 'correct-horse' });
      const res = await request(app).post('/auth/login').send({ email: ' CAROL@example.com', password: 'correct-horse' });
      assert.equal(res.status, 200);
      assert.equal(res.body.user.id, user.user.id);
      const me = await request(app).get('/auth/me').set('Authorization', `Bearer ${res.body.token}`);
      assert.equal(me.status, 200);
      assert.equal(me.body.user.email, 'carol@example.com');
    });

    it('rejects a wrong password', async () => {
      await signup({ email: 'dave@example.com', password: 'correct-horse' });
      const res = await request(app).post('/auth/login').send({ email: 'dave@example.com', password: 'wrong-horse' });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid email or password');
      assert.equal(res.body.token, undefined);
    });

    it('gives the same error for an unknown email', async () => {
      const res = await request(app).post('/auth/login').send({ email: 'ghost@example.com', password: 'whatever1' });
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid email or password');
    });

    it('rejects missing or non-string credentials', async () => {
      for (const body of [{}, { email: 'a@b.co' }, { email: ['a@b.co'], password: 'x' }, { email: 'a@b.co', password: 123 }]) {
        const res = await request(app).post('/auth/login').send(body);
        assert.equal(res.status, 401, JSON.stringify(body));
      }
    });
  });

  describe('token handling', () => {
    it('requires a token on protected routes', async () => {
      const res = await request(app).get('/auth/me');
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Authentication required');
    });

    it('rejects a non-Bearer scheme', async () => {
      const user = await signup();
      const res = await request(app).get('/auth/me').set('Authorization', `Basic ${user.token}`);
      assert.equal(res.status, 401);
    });

    it('rejects a garbage token', async () => {
      const res = await request(app).get('/auth/me').set('Authorization', 'Bearer not.a.jwt');
      assert.equal(res.status, 401);
      assert.equal(res.body.error, 'Invalid or expired token');
    });

    it('rejects a token signed with another secret', async () => {
      const user = await signup();
      const forged = jwt.sign({ sub: String(user.user.id) }, 'some-other-secret');
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${forged}`);
      assert.equal(res.status, 401);
    });

    it('rejects an expired token', async () => {
      const user = await signup();
      const expired = jwt.sign({ sub: String(user.user.id), exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET);
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${expired}`);
      assert.equal(res.status, 401);
    });

    it('rejects an unsigned (alg=none) token', async () => {
      const user = await signup();
      const unsigned = jwt.sign({ sub: String(user.user.id) }, null, { algorithm: 'none' });
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${unsigned}`);
      assert.equal(res.status, 401);
    });

    it('rejects a valid token for a user that no longer exists', async () => {
      const user = await signup();
      await pool.query('DELETE FROM users WHERE id = $1', [user.user.id]);
      const res = await request(app).get('/auth/me').set(user.auth);
      assert.equal(res.status, 401);
    });

    it('rejects a token with a malformed subject', async () => {
      const token = jwt.sign({ sub: 'abc' }, process.env.JWT_SECRET);
      const res = await request(app).get('/auth/me').set('Authorization', `Bearer ${token}`);
      assert.equal(res.status, 401);
    });
  });
});
