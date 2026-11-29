-- Course Features (#122, #123): which parts of a Course offering are switched off.
-- Stores the switched-off list, so the empty default leaves every existing course
-- with every Feature on (no data migration).
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS disabled_features TEXT[] NOT NULL DEFAULT '{}';
