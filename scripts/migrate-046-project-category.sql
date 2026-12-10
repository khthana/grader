-- Project Milestone flag + Project Category Score (#213): a Lab marked
-- 'project' counts toward the Course's Project Category Score instead of the
-- Lab Category Score; the Project one has its own setting (scaled to, lowest
-- dropped), like the Lab one (migrate-032).
ALTER TABLE labs
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'lab' CHECK (category IN ('lab', 'project'));
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS project_scale_to NUMERIC(6,2) NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS project_drop_lowest INTEGER NOT NULL DEFAULT 0;
