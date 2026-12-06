-- Extend subscriptions without replacing existing records.
ALTER TABLE keywords_sub ADD COLUMN keyword4 TEXT DEFAULT NULL;
ALTER TABLE keywords_sub ADD COLUMN keyword5 TEXT DEFAULT NULL;
ALTER TABLE keywords_sub ADD COLUMN exclude_keywords TEXT DEFAULT NULL;
