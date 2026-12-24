const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { isValidDate, parseIdParam, parseIntQuery, Validator } = require('../src/validation');

describe('validation helpers', () => {
  it('isValidDate accepts real calendar dates only', () => {
    for (const d of ['2027-01-01', '2028-02-29', '1999-12-31']) assert.equal(isValidDate(d), true, d);
    for (const d of ['2027-02-29', '2100-02-29', '2027-04-31', '2027-00-10', '2027-1-1', '0000-01-01', '']) {
      assert.equal(isValidDate(d), false, d);
    }
  });

  it('parseIdParam only accepts positive integers', () => {
    assert.equal(parseIdParam('42'), 42);
    for (const v of ['0', '-1', '01', '1e3', '1.0', 'abc', '', '99999999999999999']) {
      assert.equal(parseIdParam(v), null, v);
    }
  });

  it('parseIntQuery applies fallback and bounds', () => {
    const opts = { fallback: 20, min: 1, max: 100 };
    assert.equal(parseIntQuery('limit', undefined, opts), 20);
    assert.equal(parseIntQuery('limit', '', opts), 20);
    assert.equal(parseIntQuery('limit', '5', opts), 5);
    assert.throws(() => parseIntQuery('limit', '0', opts), { status: 400 });
    assert.throws(() => parseIntQuery('limit', '101', opts), { status: 400 });
    assert.throws(() => parseIntQuery('limit', ['1', '2'], opts), { status: 400 });
  });

  it('Validator collects errors from every field', () => {
    const v = new Validator();
    v.string('name', undefined, { required: true });
    v.email('email', 'bad');
    v.id('userId', 0);
    assert.throws(() => v.done(), (err) => {
      assert.equal(err.status, 400);
      assert.deepEqual(Object.keys(err.details).sort(), ['email', 'name', 'userId']);
      return true;
    });
  });
});
