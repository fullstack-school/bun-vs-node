const jwt = require('jsonwebtoken');
const config = require('./config');
const { pool } = require('./db');
const { unauthorized } = require('./errors');

function signToken(user) {
  return jwt.sign({ sub: String(user.id) }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
  });
}

/**
 * Express middleware: requires a valid `Authorization: Bearer <jwt>` header
 * whose subject is an existing user. Sets req.user = { id, email, name }.
 */
async function requireAuth(req, res, next) {
  const match = /^Bearer (\S+)$/.exec(req.get('authorization') || '');
  if (!match) throw unauthorized();

  let payload;
  try {
    payload = jwt.verify(match[1], config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized('Invalid or expired token');
  }
  if (typeof payload.sub !== 'string' || !/^[1-9]\d{0,9}$/.test(payload.sub)) {
    throw unauthorized('Invalid or expired token');
  }

  const { rows } = await pool.query('SELECT id, email, name FROM users WHERE id = $1', [Number(payload.sub)]);
  if (rows.length === 0) throw unauthorized('Invalid or expired token');

  req.user = rows[0];
  next();
}

module.exports = { signToken, requireAuth };
