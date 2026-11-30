-- Add YouTube metadata to the existing lecture records without rewriting or
-- deleting any legacy payload. The partial unique index allows multiple
-- audio-only/legacy lectures with no YouTube id.
ALTER TABLE lectures ADD COLUMN youtube_video_id TEXT;
ALTER TABLE lectures ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'
  CHECK (visibility IN ('public', 'hidden'));
CREATE UNIQUE INDEX lectures_youtube_video_id_uq
  ON lectures(youtube_video_id) WHERE youtube_video_id IS NOT NULL;

CREATE TABLE youtube_sync_logs (
  id TEXT PRIMARY KEY,
  sync_type TEXT NOT NULL CHECK (sync_type IN ('cron', 'manual', 'import')),
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'failed')),
  imported_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  error_details TEXT
);
CREATE INDEX youtube_sync_logs_started_idx ON youtube_sync_logs(started_at DESC);
CREATE UNIQUE INDEX youtube_sync_one_running_uq ON youtube_sync_logs(status)
  WHERE status='running';
