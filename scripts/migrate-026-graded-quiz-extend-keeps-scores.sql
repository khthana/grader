-- #149: an Extend keeps staff's review / override of a Graded Quiz question
-- whose answer the Student didn't change; a cleared one goes to the history.
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS graded_answer JSONB;
-- A graded attempt's answers are frozen, so its rows were scored from them.
UPDATE graded_attempt_scores s
SET graded_answer = COALESCE(a.answers -> s.question_id, 'null'::jsonb)
FROM graded_attempts a
WHERE a.id = s.attempt_id AND s.graded_answer IS NULL;

ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS cause TEXT NOT NULL DEFAULT 'regrade'
  CHECK (cause IN ('regrade', 'extend'));
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS review_points NUMERIC(6,2);
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS review_rubric_ids JSONB NOT NULL DEFAULT '[]';
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS review_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS review_comment TEXT NOT NULL DEFAULT '';
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS override_points NUMERIC(6,2);
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS override_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE graded_score_history ADD COLUMN IF NOT EXISTS overridden_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
