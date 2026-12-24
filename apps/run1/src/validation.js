const { badRequest } = require('./errors');

const TASK_STATUSES = ['todo', 'in_progress', 'done'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireBody(body) {
  if (!isPlainObject(body)) throw badRequest('Request body must be a JSON object');
  return body;
}

/** Collects field errors and throws a single 400 listing all of them. */
class Validator {
  constructor() {
    this.errors = {};
  }

  add(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
  }

  string(field, value, { required = false, max = 1000, min = 1, trim = true } = {}) {
    if (value === undefined || value === null) {
      if (required) this.add(field, 'is required');
      return value === null && !required ? null : undefined;
    }
    if (typeof value !== 'string') {
      this.add(field, 'must be a string');
      return undefined;
    }
    const v = trim ? value.trim() : value;
    if (v.length < min) this.add(field, required ? 'is required' : `must be at least ${min} characters`);
    else if (v.length > max) this.add(field, `must be at most ${max} characters`);
    return v;
  }

  email(field, value) {
    const v = this.string(field, value, { required: true, max: 254 });
    if (typeof v === 'string' && v && !EMAIL_RE.test(v)) this.add(field, 'must be a valid email address');
    return typeof v === 'string' ? v.toLowerCase() : v;
  }

  date(field, value) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string' || !isValidDate(value)) {
      this.add(field, 'must be a valid date in YYYY-MM-DD format');
      return undefined;
    }
    return value;
  }

  status(field, value, { required = false } = {}) {
    if (value === undefined) {
      if (required) this.add(field, 'is required');
      return undefined;
    }
    if (!TASK_STATUSES.includes(value)) {
      this.add(field, `must be one of: ${TASK_STATUSES.join(', ')}`);
      return undefined;
    }
    return value;
  }

  id(field, value, { nullable = false } = {}) {
    if (value === undefined) return undefined;
    if (value === null && nullable) return null;
    if (!Number.isSafeInteger(value) || value <= 0) {
      this.add(field, 'must be a positive integer');
      return undefined;
    }
    return value;
  }

  done() {
    if (Object.keys(this.errors).length > 0) {
      throw badRequest('Validation failed', this.errors);
    }
  }
}

function isValidDate(value) {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    y >= 1 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}

/** Parse a positive integer route parameter; invalid ids are treated as 404. */
function parseIdParam(value) {
  if (!/^[1-9]\d{0,15}$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** Parse a positive integer query parameter with bounds; throws 400 on bad input. */
function parseIntQuery(name, raw, { fallback, min, max }) {
  if (raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw badRequest('Validation failed', { [name]: 'must be an integer' });
  }
  const n = Number(raw);
  if (n < min || n > max) {
    throw badRequest('Validation failed', { [name]: `must be between ${min} and ${max}` });
  }
  return n;
}

module.exports = {
  TASK_STATUSES,
  Validator,
  requireBody,
  isValidDate,
  parseIdParam,
  parseIntQuery,
};
