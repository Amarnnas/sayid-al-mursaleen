PRAGMA foreign_keys = ON;

-- JSON payload columns intentionally preserve every Firestore field during migration.
CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 999,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS categories_slug_uq ON categories(slug);
CREATE INDEX IF NOT EXISTS categories_order_idx ON categories(sort_order, created_at);
CREATE TABLE IF NOT EXISTS lectures (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT,
  short_slug TEXT,
  created_at INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  downloads INTEGER NOT NULL DEFAULT 0,
  audio_key TEXT,
  archive_url TEXT,
  payload TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lectures_slug_uq ON lectures(slug) WHERE slug IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lectures_short_slug_uq ON lectures(short_slug) WHERE short_slug IS NOT NULL;
CREATE INDEX IF NOT EXISTS lectures_created_idx ON lectures(created_at DESC);
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS announcements_active_created_idx ON announcements(is_active, created_at DESC);
CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS short_links (
  slug TEXT PRIMARY KEY,
  lecture_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS short_links_lecture_idx ON short_links(lecture_id);
CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}'
);
