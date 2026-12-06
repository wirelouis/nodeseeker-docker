-- Only new, explicitly queued posts are eligible for automatic retry.
ALTER TABLE posts ADD COLUMN push_retry_at INTEGER DEFAULT NULL;
ALTER TABLE posts ADD COLUMN push_retry_until INTEGER DEFAULT NULL;
ALTER TABLE posts ADD COLUMN push_attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_posts_retry ON posts(push_status, push_retry_at);
