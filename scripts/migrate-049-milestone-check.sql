-- #219: a Graded Quiz of kind 'check' (Milestone Check), tied to one Project Milestone.
ALTER TABLE graded_quizzes DROP CONSTRAINT IF EXISTS graded_quizzes_kind_check;
ALTER TABLE graded_quizzes ADD CONSTRAINT graded_quizzes_kind_check CHECK (kind IN ('quiz', 'exit', 'check'));
ALTER TABLE graded_quizzes ADD COLUMN IF NOT EXISTS milestone_lab_id INTEGER REFERENCES labs(id) ON DELETE SET NULL;
