-- 1 point per Test Case (was 10). An io Problem's max is the sum of its Test
-- Case scores, so every io Problem, its Test Cases and its Submissions' points
-- (earned, max, manual) are divided by 10; unit Problems are untouched.
--
-- Runs once: guarded by test_cases.score's column default, which this script
-- moves from 10 to 1 — a second run (or a DB built from the new schema.sql)
-- changes nothing. Aborts, changing nothing, if any Test Case score is not a
-- multiple of 10 (divide those by hand first).
DO $$
BEGIN
  IF (SELECT column_default FROM information_schema.columns
      WHERE table_name = 'test_cases' AND column_name = 'score') IS DISTINCT FROM '10' THEN
    RAISE NOTICE 'migrate-043: already applied — nothing to do';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM test_cases WHERE score % 10 <> 0) THEN
    RAISE EXCEPTION 'migrate-043: some test_cases.score is not a multiple of 10 — fix those first';
  END IF;

  UPDATE submissions s
     SET points_earned = ROUND(s.points_earned / 10, 2),
         points_max    = ROUND(s.points_max / 10, 2),
         manual_score  = ROUND(s.manual_score / 10, 2)
    FROM problems p
   WHERE p.id = s.problem_id AND p.problem_type = 'io';

  UPDATE test_cases SET score = score / 10;

  UPDATE problems p
     SET score = COALESCE((SELECT SUM(t.score) FROM test_cases t WHERE t.problem_id = p.id), 0)
   WHERE p.problem_type = 'io';

  ALTER TABLE test_cases ALTER COLUMN score SET DEFAULT 1;
END $$;
