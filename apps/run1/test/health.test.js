const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { app, db, request, migrate } = require('./helpers');

describe('GET /health', () => {
  before(migrate);
  after(() => db.pool.end());

  it('reports ok when the database is reachable', async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok', database: 'ok' });
  });

  it('does not require authentication', async () => {
    const res = await request(app).get('/health').set('Authorization', 'Bearer garbage');
    assert.equal(res.status, 200);
  });

  it('returns 503 when the database is unavailable', async (t) => {
    t.mock.method(db, 'query', async () => {
      throw new Error('connection refused');
    });
    const res = await request(app).get('/health');
    assert.equal(res.status, 503);
    assert.deepEqual(res.body, { status: 'error', database: 'unavailable' });
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: 'Not found' });
  });
});
