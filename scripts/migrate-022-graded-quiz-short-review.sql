-- Graded Quizzes — short-answer review by rubric (#142, ADR 0014).
-- Idempotent; mirrors schema.sql.

-- Staff review of a short answer: ticked rubric ids, the points (the score
-- from then on), the reason when they differ from the rubric's sum, the
-- comment to the Student and who reviewed it. reviewed_at null = not yet.
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS review_points NUMERIC(6,2);
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS review_rubric_ids JSONB NOT NULL DEFAULT '[]';
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS review_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS review_comment TEXT NOT NULL DEFAULT '';
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE graded_attempt_scores ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
