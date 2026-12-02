-- #180: a "verify ใหม่" claims the current Version while it runs, so "verify ทั้งหมด"
-- skips a quiz someone else is already verifying (claim expires after 5 minutes).
ALTER TABLE graded_quiz_versions ADD COLUMN IF NOT EXISTS verify_started_at TIMESTAMPTZ;
