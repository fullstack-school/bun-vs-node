const express = require('express');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { pool } = require('../db');
const { signToken, requireAuth } = require('../auth');
const { unauthorized, conflict } = require('../errors');
const { EMAIL_RE, requireBody, check, stringError } = require('../validation');

const router = express.Router();

// bcrypt only uses the first 72 bytes of a password; reject longer ones rather
// than silently ignoring the tail.
const MIN_PASSWORD = 8;
const MAX_PASSWORD_BYTES = 72;

// Compared against when the email is unknown so that login takes roughly the
// same time whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', config.bcryptRounds);

const publicUser = (row) => ({ id: row.id, email: row.email, name: row.name, createdAt: row.created_at });
const normalizeEmail = (email) => email.trim().toLowerCase();

router.post('/signup', async (req, res) => {
  const { email, password, name } = requireBody(req);
  const errors = {};

  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim()) || email.length > 254) {
    errors.email = 'A valid email is required';
  }
  if (typeof password !== 'string') {
    errors.password = 'password is required';
  } else if (password.length < MIN_PASSWORD) {
    errors.password = `password must be at least ${MIN_PASSWORD} characters`;
  } else if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    errors.password = `password must be at most ${MAX_PASSWORD_BYTES} bytes`;
  }
  const nameError = stringError(name, { field: 'name', required: true, max: 100 });
  if (nameError) errors.name = nameError;
  check(errors);

  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [normalizeEmail(email), name.trim(), passwordHash],
    );
    const user = rows[0];
    res.status(201).json({ user: publicUser(user), token: signToken(user) });
  } catch (err) {
    if (err.code === '23505') throw conflict('Email is already registered');
    throw err;
  }
});

router.post('/login', async (req, res) => {
  const { email, password } = requireBody(req);
  if (typeof email !== 'string' || typeof password !== 'string') {
    throw unauthorized('Invalid email or password');
  }

  const { rows } = await pool.query(
    'SELECT id, email, name, password_hash, created_at FROM users WHERE lower(email) = $1',
    [normalizeEmail(email)],
  );
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Invalid email or password');

  res.json({ user: publicUser(user), token: signToken(user) });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: { id: req.user.id, email: req.user.email, name: req.user.name } });
});

module.exports = router;
