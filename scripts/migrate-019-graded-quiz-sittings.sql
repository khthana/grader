-- Graded Quizzes — Sitting Windows and Graded Attempts (#136, ADR 0014).
-- Idempotent; mirrors schema.sql.

-- The time per person staff set; null = the file's time_limit_min.
ALTER TABLE graded_quizzes ADD COLUMN IF NOT EXISTS time_limit_override_min INTEGER
  CHECK (time_limit_override_min > 0);

-- One window per (Graded Quiz × Group); group_key '' = ไม่ระบุกลุ่ม. Half-open
-- [opens_at, closes_at). access_code is drawn anew whenever opens_at is set or moved.
CREATE TABLE IF NOT EXISTS graded_quiz_windows (
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  group_key      TEXT    NOT NULL,
  opens_at       TIMESTAMPTZ,
  closes_at      TIMESTAMPTZ,
  access_code    TEXT,
  PRIMARY KEY (graded_quiz_id, group_key)
);

-- A Student's sitting. deadline_at = min(start + time per person, window close),
-- set at start. Submitted = submitted_at set, or derived once past deadline_at.
-- At most one counted attempt (voided_at IS NULL) per (quiz, user) — enforced
-- by the repository inside a transaction (pg-mem has no partial unique index).
CREATE TABLE IF NOT EXISTS graded_attempts (
  id              SERIAL PRIMARY KEY,
  graded_quiz_id  INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_id      INTEGER NOT NULL REFERENCES graded_quiz_versions(id) ON DELETE CASCADE,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deadline_at     TIMESTAMPTZ NOT NULL,
  submitted_at    TIMESTAMPTZ,
  submit_reason   TEXT CHECK (submit_reason IS NULL OR submit_reason IN ('user', 'timeout', 'instructor')),
  voided_at       TIMESTAMPTZ,
  voided_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  void_reason     TEXT,
  variant_map     JSONB NOT NULL DEFAULT '{}',
  choice_order    JSONB NOT NULL DEFAULT '{}',
  question_order  JSONB NOT NULL DEFAULT '{}',
  answers         JSONB NOT NULL DEFAULT '{}',
  source          TEXT NOT NULL DEFAULT 'window' CHECK (source IN ('window', 'makeup')),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS graded_attempts_quiz_user ON graded_attempts (graded_quiz_id, user_id);
