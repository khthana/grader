-- #181: a Student's first start on a Version verified with another compiler /
-- Valgrind is logged once per opening of the Sitting Window or Make-up.
ALTER TABLE graded_quiz_windows ADD COLUMN IF NOT EXISTS toolchain_logged_for TIMESTAMPTZ;
ALTER TABLE graded_quiz_makeups ADD COLUMN IF NOT EXISTS toolchain_logged_for TIMESTAMPTZ;
