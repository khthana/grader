-- Graded Quiz Category Score settings (#146): the total the category is scaled
-- to and how many of the lowest percentages are dropped, per Course offering.
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS graded_quiz_scale_to NUMERIC(6,2) NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS graded_quiz_drop_lowest INTEGER NOT NULL DEFAULT 0;
