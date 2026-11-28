-- D1 is the source of truth for administrator identities and sessions.
-- Passwords are stored only as salted, iterated hashes.
CREATE TABLE IF NOT EXISTS auth_users (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  username TEXT UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin')),
  password_hash TEXT,
  password_salt TEXT,
  password_iterations INTEGER,
  password_algorithm TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  firebase_allowed INTEGER NOT NULL DEFAULT 1 CHECK (firebase_allowed IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_users_role_idx ON auth_users(role);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE REFERENCES auth_users(email) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_expires_idx ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_attempts (
  id TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_attempts_reset_idx ON auth_attempts(reset_at);
