-- Google sign-ins that do not yet have an admin account remain pending until a super-admin approves them.
CREATE TABLE IF NOT EXISTS admin_applications (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  firebase_uid TEXT NOT NULL UNIQUE,
  display_name TEXT,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  requested_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewed_by TEXT COLLATE NOCASE
);
CREATE INDEX IF NOT EXISTS admin_applications_status_requested_idx
  ON admin_applications(status, requested_at ASC);
