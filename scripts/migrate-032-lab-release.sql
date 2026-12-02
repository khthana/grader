-- Lab Result Release + Lab Category Score (#163): when a Lab's results were
-- released to Students (null = not released; releasing again keeps the first
-- time), and the Course's Lab Category Score setting — the total the category
-- is scaled to and how many of the lowest percentages are dropped.
ALTER TABLE labs
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS lab_scale_to NUMERIC(6,2) NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS lab_drop_lowest INTEGER NOT NULL DEFAULT 0;
