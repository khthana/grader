-- #143: Extend, Void and Make-up Sitting of Graded Quizzes.
ALTER TABLE graded_attempts ADD COLUMN IF NOT EXISTS extended_at TIMESTAMPTZ;
ALTER TABLE graded_attempts ADD COLUMN IF NOT EXISTS extended_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- At most one counted attempt per (Graded Quiz × Student).
CREATE UNIQUE INDEX IF NOT EXISTS graded_attempts_one_counted ON graded_attempts (graded_quiz_id, user_id) WHERE voided_at IS NULL;

CREATE TABLE IF NOT EXISTS graded_quiz_makeups (
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opens_at       TIMESTAMPTZ NOT NULL,
  closes_at      TIMESTAMPTZ NOT NULL,
  access_code    TEXT NOT NULL,
  reason         TEXT NOT NULL,
  granted_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (graded_quiz_id, user_id)
);
