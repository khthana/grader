-- Graded Quizzes — automatic scoring and Result Release (#140, ADR 0014).
-- Idempotent; mirrors schema.sql.

-- When the attempt's automatic scores were written (null = not yet). Set
-- once, by whichever request first finds it submitted — a submit, or the
-- first read after the deadline.
ALTER TABLE graded_attempts ADD COLUMN IF NOT EXISTS graded_at TIMESTAMPTZ;

-- One row per (attempt × question): the automatic score against the Version
-- the attempt sat, its maximum and what it was judged on (`detail`: a trace's
-- line diff, a fill's per-blank result). `auto_points` null = a short answer
-- waiting for staff.
CREATE TABLE IF NOT EXISTS graded_attempt_scores (
  attempt_id   INTEGER NOT NULL REFERENCES graded_attempts(id) ON DELETE CASCADE,
  question_id  TEXT NOT NULL,
  version_id   INTEGER NOT NULL REFERENCES graded_quiz_versions(id) ON DELETE CASCADE,
  auto_points  NUMERIC(6,2),
  max_points   NUMERIC(6,2) NOT NULL,
  detail       JSONB NOT NULL DEFAULT '{}',
  scored_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (attempt_id, question_id)
);
