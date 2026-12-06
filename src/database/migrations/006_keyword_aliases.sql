-- Optional literal OR alternatives for each existing AND keyword.
ALTER TABLE keywords_sub ADD COLUMN keyword1_aliases TEXT DEFAULT NULL;
ALTER TABLE keywords_sub ADD COLUMN keyword2_aliases TEXT DEFAULT NULL;
ALTER TABLE keywords_sub ADD COLUMN keyword3_aliases TEXT DEFAULT NULL;
ALTER TABLE keywords_sub ADD COLUMN keyword4_aliases TEXT DEFAULT NULL;
ALTER TABLE keywords_sub ADD COLUMN keyword5_aliases TEXT DEFAULT NULL;
