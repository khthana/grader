-- Lab Windows + Lab Submissions (#161, ADR 0017): when each Group may submit a
-- Lab, what Students sent, and which queued run checks it. Idempotent; mirrors
-- schema.sql.

-- One window per (Lab × Group); group_key '' = ไม่ระบุกลุ่ม. Read by
-- labs/windows.ts#labWindowState (roundWindow + submissionWindow).
CREATE TABLE IF NOT EXISTS lab_windows (
  lab_id     INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  group_key  TEXT    NOT NULL DEFAULT '',
  opens_at   TIMESTAMPTZ,
  due_at     TIMESTAMPTZ,
  closes_at  TIMESTAMPTZ,
  PRIMARY KEY (lab_id, group_key)
);

-- One upload. files = { packFileName: { text, sha256 } } (UTF-8, BOM stripped);
-- the latest of a (lab, user) is the Counted Lab Submission. result = the
-- checked result_json, logs = each Runner step's full output (staff only).
CREATE TABLE IF NOT EXISTS lab_submissions (
  id              SERIAL PRIMARY KEY,
  lab_id          INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  lab_version_id  INTEGER NOT NULL REFERENCES lab_versions(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  files           JSONB   NOT NULL,
  submitted_at    TIMESTAMPTZ NOT NULL,
  is_late         BOOLEAN NOT NULL DEFAULT FALSE,
  result          JSONB,
  logs            JSONB,
  error           TEXT,
  checked_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS lab_submissions_owner ON lab_submissions (lab_id, user_id);

-- A submission / regrade run names the submission it checks.
ALTER TABLE lab_runs ADD COLUMN IF NOT EXISTS submission_id INTEGER REFERENCES lab_submissions(id) ON DELETE CASCADE;
