-- Graded Quizzes — Access Code lockout and Attempt Events (#137, ADR 0014).
-- Idempotent; mirrors schema.sql.

-- Wrong Access Codes per (Graded Quiz × Student), counted against the code they
-- were typed at — a window opening again draws a new code, so the count starts
-- again (#137). Five lock the Student out; staff unlocking deletes the row.
CREATE TABLE IF NOT EXISTS graded_code_lockouts (
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_code    TEXT,
  wrong_count    INTEGER NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (graded_quiz_id, user_id)
);

-- Attempt Events for staff to weigh — never a score by themselves. A wrong
-- Access Code comes before any attempt, so attempt_id is nullable (#137; the
-- paste / visibility kinds arrive with #139).
CREATE TABLE IF NOT EXISTS graded_attempt_events (
  id             SERIAL PRIMARY KEY,
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id     INTEGER REFERENCES graded_attempts(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('wrong_code', 'paste_blocked', 'visibility')),
  at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  detail         JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS graded_attempt_events_quiz_user ON graded_attempt_events (graded_quiz_id, user_id);
