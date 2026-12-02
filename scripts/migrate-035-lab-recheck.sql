-- #166 The Runner Identity changed → re-check the current Version's Fixtures.
-- A re-check never touches fixtures_status (the Version passed once, so open
-- Lab Windows keep taking submissions); it is kept apart: pending while queued,
-- failed when the Fixtures no longer pass (new Lab Windows / Extensions can't
-- open — 409), cleared when they pass (the new identity is then stored above).
-- recheck_identity = the Runner Identity the last re-check was queued for, so
-- one change queues one re-check.
ALTER TABLE lab_versions ADD COLUMN IF NOT EXISTS recheck_status TEXT
  CHECK (recheck_status IS NULL OR recheck_status IN ('pending', 'failed'));
ALTER TABLE lab_versions ADD COLUMN IF NOT EXISTS recheck_identity TEXT;
ALTER TABLE lab_versions ADD COLUMN IF NOT EXISTS recheck_report JSONB;
ALTER TABLE lab_versions ADD COLUMN IF NOT EXISTS recheck_error TEXT;
ALTER TABLE lab_versions ADD COLUMN IF NOT EXISTS rechecked_at TIMESTAMPTZ;
