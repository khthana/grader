-- Teams (#211, CONTEXT "Team"): the Students of a Course who do its Project
-- Milestones together — 1 to 3, every member in the same Group, a Student in at
-- most one Team per Course (the course columns on team_members carry that
-- rule). Staff create them by pasting Student ids; numbered per Course.
CREATE TABLE IF NOT EXISTS teams (
  id               SERIAL  PRIMARY KEY,
  course_code      TEXT    NOT NULL,
  course_year      INTEGER NOT NULL,
  course_semester  INTEGER NOT NULL,
  team_no          INTEGER NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_code, course_year, course_semester, team_no),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id          INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_code      TEXT    NOT NULL,
  course_year      INTEGER NOT NULL,
  course_semester  INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id),
  UNIQUE (course_code, course_year, course_semester, user_id)
);
