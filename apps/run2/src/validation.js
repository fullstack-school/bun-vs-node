const { badRequest } = require('./errors');

const TASK_STATUSES = ['todo', 'in_progress', 'done'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_INT = 2147483647; // Postgres INTEGER upper bound

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireBody(req) {
  if (!isPlainObject(req.body)) throw badRequest('Request body must be a JSON object');
  return req.body;
}

/** Throws a 400 listing every field error collected in `errors`, if any. */
function check(errors) {
  if (Object.keys(errors).length > 0) throw badRequest('Validation failed', errors);
}

function isValidDate(value) {
  const match = typeof value === 'string' && DATE_RE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function isId(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_INT;
}

/** Parses a route/query id ("42") into a number, or throws 400. */
function parseId(raw, name = 'id') {
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw) || Number(raw) > MAX_INT) {
    throw badRequest(`Invalid ${name}`);
  }
  return Number(raw);
}

/** Validates an optional non-empty string field; returns an error message or null. */
function stringError(value, { field, required, max }) {
  if (value === undefined || value === null) return required ? `${field} is required` : null;
  if (typeof value !== 'string') return `${field} must be a string`;
  if (required && value.trim() === '') return `${field} must not be empty`;
  if (value.length > max) return `${field} must be at most ${max} characters`;
  return null;
}

module.exports = {
  TASK_STATUSES,
  EMAIL_RE,
  isPlainObject,
  requireBody,
  check,
  isValidDate,
  isId,
  parseId,
  stringError,
};
