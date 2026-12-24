CREATE TABLE users (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Emails are stored normalized (trimmed, lowercased) by the app; the index
-- on lower(email) guarantees uniqueness even if a caller bypasses that.
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
