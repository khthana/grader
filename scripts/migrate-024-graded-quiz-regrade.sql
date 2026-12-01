-- #144: per-Student score override and regrade history of Graded Quizzes.
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS override_points NUMERIC(6,2);
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS override_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS overridden_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS overridden_at TIMESTAMPTZ;

-- The automatic score a regrade replaced — one row per (attempt, question, regrade).
CREATE TABLE IF NOT EXISTS graded_score_history (
  id             SERIAL PRIMARY KEY,
  attempt_id     INTEGER NOT NULL REFERENCES graded_attempts(id) ON DELETE CASCADE,
  question_id    TEXT NOT NULL,
  version_id     INTEGER NOT NULL REFERENCES graded_quiz_versions(id) ON DELETE CASCADE,
  auto_points    NUMERIC(6,2),
  max_points     NUMERIC(6,2) NOT NULL,
  detail         JSONB NOT NULL DEFAULT '{}',
  replaced_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  replaced_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS graded_score_history_attempt ON graded_score_history (attempt_id);
