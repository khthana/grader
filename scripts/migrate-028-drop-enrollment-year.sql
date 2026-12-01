-- The Enrollment's cohort year (enrollments.year, shown as ปีการศึกษา on the
-- Roster) told nothing: everyone on a Course offering's Roster is in that
-- offering's year. The column and every use of it are gone (also from
-- schema.sql). The code no longer reads it, so running this late is harmless.
ALTER TABLE enrollments DROP COLUMN IF EXISTS year;
