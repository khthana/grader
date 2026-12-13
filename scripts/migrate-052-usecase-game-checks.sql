-- #12 Use Case Game: the checks Students send from the game.
-- Use Case Game checks (#12, `usecase-game/repository.ts`): one row per check a
-- Student made in the static game, sent with its game token. A check sent again
-- (the game retries) is the same (user, scenario, run, check) and is kept once.
CREATE TABLE IF NOT EXISTS usecase_game_checks (
  id              SERIAL PRIMARY KEY,
  course_code     TEXT        NOT NULL,
  course_year     INTEGER     NOT NULL,
  course_semester INTEGER     NOT NULL,
  user_id         INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scenario        TEXT        NOT NULL,
  level           INTEGER     NOT NULL,
  run_no          INTEGER     NOT NULL,
  check_no        INTEGER     NOT NULL,
  checked_at      TIMESTAMPTZ NOT NULL,
  passed          BOOLEAN     NOT NULL,
  mistakes        JSONB       NOT NULL,
  reveals_used    INTEGER     NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE,
  UNIQUE (course_code, course_year, course_semester, user_id, scenario, run_no, check_no)
);
