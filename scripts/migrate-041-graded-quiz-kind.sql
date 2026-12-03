-- #194: a Graded Quiz is a Quiz (graded exam) or an Exit Ticket (ungraded
-- end-of-class check). Fixed at first import; every existing one is a Quiz.
ALTER TABLE graded_quizzes ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'quiz'
  CHECK (kind IN ('quiz', 'exit'));
