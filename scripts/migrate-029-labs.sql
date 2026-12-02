-- Labs — ปฏิบัติการ (#160, ADR 0017): a Lab, its Lab Versions (one per Lab Pack
-- upload, numbered by the system) and the queue the lab-worker runs. Idempotent;
-- mirrors schema.sql.
CREATE TABLE IF NOT EXISTS labs (
  id               SERIAL PRIMARY KEY,
  course_code      TEXT    NOT NULL,
  course_year      INTEGER NOT NULL,
  course_semester  INTEGER NOT NULL,
  week_id          INTEGER REFERENCES weeks(id) ON DELETE SET NULL,
  title            TEXT    NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- A Version is never edited, except for its Fixtures result. pack = the parsed
-- pack.json (camelCase LabPack); overlay = { path: base64 }; fixtures =
-- [{ name, files: { path: base64 }, expected }]. Usable only once passed.
CREATE TABLE IF NOT EXISTS lab_versions (
  id               SERIAL PRIMARY KEY,
  lab_id           INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  version_no       INTEGER NOT NULL,
  pack             JSONB   NOT NULL,
  overlay          JSONB   NOT NULL DEFAULT '{}',
  fixtures         JSONB   NOT NULL DEFAULT '[]',
  notices          JSONB   NOT NULL DEFAULT '[]',
  fixtures_status  TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (fixtures_status IN ('pending', 'passed', 'failed')),
  fixtures_report  JSONB,
  -- Why the Fixtures could not be checked at all (the Runner refused the job).
  fixtures_error   TEXT,
  -- The Runner Identity the Fixtures were checked on (#166 re-checks on a change).
  compiler         TEXT,
  valgrind         TEXT,
  image_digest     TEXT,
  checked_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (lab_id, version_no)
);

-- The lab-worker's queue: claimed once (queued → running … RETURNING) by
-- priority, then age; a run left running past its time goes back to queued.
CREATE TABLE IF NOT EXISTS lab_runs (
  id               SERIAL PRIMARY KEY,
  kind             TEXT    NOT NULL CHECK (kind IN ('fixtures', 'submission', 'regrade')),
  priority         INTEGER NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued', 'running', 'done', 'error', 'superseded')),
  lab_version_id   INTEGER NOT NULL REFERENCES lab_versions(id) ON DELETE CASCADE,
  queued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  tries            INTEGER NOT NULL DEFAULT 0,
  result           JSONB,
  error            TEXT
);
CREATE INDEX IF NOT EXISTS lab_runs_queue ON lab_runs (status, priority, queued_at);
