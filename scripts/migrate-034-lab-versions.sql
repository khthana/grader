-- #165 A new Lab Version → regrade + Lab Manual Score history.
-- The Lab's current Version: the one Students submit to and are scored on. A
-- new Version becomes current only once its Fixtures pass (and it is newer than
-- the current one); until then the old one stays. Existing Labs: their newest.
ALTER TABLE labs
  ADD COLUMN IF NOT EXISTS current_version_id INTEGER REFERENCES lab_versions(id) ON DELETE SET NULL;
UPDATE labs SET current_version_id = (
  SELECT v.id FROM lab_versions v WHERE v.lab_id = labs.id ORDER BY v.version_no DESC LIMIT 1
) WHERE current_version_id IS NULL;

-- A Lab Manual Score a regrade onto a new Version couldn't keep (its rubric
-- item lost its manual part or changed its manual full marks): the old points,
-- who gave them, and why it was cleared. The item is waiting to be scored again.
CREATE TABLE IF NOT EXISTS lab_manual_score_history (
  id            SERIAL PRIMARY KEY,
  submission_id INTEGER       NOT NULL REFERENCES lab_submissions(id) ON DELETE CASCADE,
  rubric_id     TEXT          NOT NULL,
  points        NUMERIC(6,2)  NOT NULL,
  graded_by     INTEGER       REFERENCES users(id) ON DELETE SET NULL,
  graded_at     TIMESTAMPTZ   NOT NULL,
  bulk          BOOLEAN       NOT NULL DEFAULT FALSE,
  version_no    INTEGER       NOT NULL,
  reason        TEXT          NOT NULL,
  moved_at      TIMESTAMPTZ   NOT NULL
);
CREATE INDEX IF NOT EXISTS lab_manual_score_history_submission ON lab_manual_score_history (submission_id);
