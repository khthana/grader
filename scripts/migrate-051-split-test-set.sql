-- #225: Split Test Set — a Test Case may belong to one Group (enrollments.study_group).
-- '' = Shared (every Group runs it), which is every case that exists today.
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS group_key TEXT NOT NULL DEFAULT '';
