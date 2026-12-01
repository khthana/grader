-- A Student ID (users.id_code) belongs to one User (CONTEXT.md: Student ID).
-- 1. Store every ID trimmed, a blank one as NULL (= none).
-- 2. Stop — changing nothing else — if two Users still share one: merge those
--    accounts by hand, then run this again. The error lists each ID + emails.
-- 3. Add the unique index (also in schema.sql).
BEGIN;

UPDATE users
SET id_code = NULLIF(btrim(id_code), '')
WHERE id_code IS DISTINCT FROM NULLIF(btrim(id_code), '');

DO $$
DECLARE
  dupes TEXT;
BEGIN
  SELECT string_agg(id_code || ': ' || emails, E'\n' ORDER BY id_code)
  INTO dupes
  FROM (
    SELECT id_code, string_agg(email || ' (id ' || id || ')', ', ' ORDER BY id) AS emails
    FROM users
    WHERE id_code IS NOT NULL
    GROUP BY id_code
    HAVING COUNT(*) > 1
  ) d;

  IF dupes IS NOT NULL THEN
    RAISE EXCEPTION E'Student IDs shared by more than one User — merge them first:\n%', dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS users_id_code_unique ON users (id_code) WHERE id_code IS NOT NULL;

COMMIT;
