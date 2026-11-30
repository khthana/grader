-- Graded Quizzes — แบบทดสอบย่อย (#135, ADR 0014): the Graded Quiz and its
-- Versions. Idempotent; mirrors schema.sql.
CREATE TABLE IF NOT EXISTS graded_quizzes (
  id               SERIAL PRIMARY KEY,
  course_code      TEXT    NOT NULL,
  course_year      INTEGER NOT NULL,
  course_semester  INTEGER NOT NULL,
  week_id          INTEGER REFERENCES weeks(id) ON DELETE SET NULL,
  -- The file's `key`: one per course; a re-import must keep it.
  quiz_key         TEXT    NOT NULL,
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL DEFAULT '',
  time_limit_min   INTEGER NOT NULL CHECK (time_limit_min > 0),
  released_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_code, course_year, course_semester, quiz_key),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- Every import writes a new Version; a Version is never edited, except for its
-- verify result. content = the parsed file (questions, variants, answers).
CREATE TABLE IF NOT EXISTS graded_quiz_versions (
  id              SERIAL PRIMARY KEY,
  graded_quiz_id  INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  version_no      INTEGER NOT NULL,
  content         JSONB   NOT NULL,
  max_score       NUMERIC(7,2) NOT NULL,
  verify_status   TEXT    NOT NULL DEFAULT 'pending'
                  CHECK (verify_status IN ('pending', 'passed', 'failed', 'not-needed')),
  verify_report   JSONB,
  compiler_version TEXT,
  image_digest    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (graded_quiz_id, version_no)
);
