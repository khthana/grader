-- CE-Grader schema — auth walking skeleton (issue #1)
-- Raw SQL, applied via `pg`. Single users table; roles many-to-many.

CREATE TABLE IF NOT EXISTS roles (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE          -- 'Admin' | 'Instructor' | 'TA' | 'Student'
);

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT,                -- bcrypt; nullable for Google-only accounts
  name          TEXT NOT NULL,       -- display name (derived from structured fields when present)
  -- structured name fields (Thai + English) — nullable here, populated by User Management (#4)
  title_th      TEXT,
  first_name_th TEXT,
  last_name_th  TEXT,
  title_en      TEXT,
  first_name_en TEXT,
  last_name_en  TEXT,
  phone         TEXT,
  id_code       TEXT,                -- รหัสนักศึกษา / staff id, optional
  picture       TEXT,
  nickname      TEXT,
  ai_key_cipher TEXT,                -- Personal AI Key, encrypted (#173; migrate-036)
  ai_key_last4  TEXT,
  ai_model      TEXT,                -- AI Model pick, NULL = system default (#176; migrate-037)
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A Student ID belongs to one User; Users without one (most staff) are NULL.
-- Existing DBs: scripts/migrate-027-unique-student-id.sql (checks for duplicates first).
CREATE UNIQUE INDEX IF NOT EXISTS users_id_code_unique ON users (id_code) WHERE id_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);

-- Activity audit log. actor/target emails are snapshots so entries survive
-- user deletion; no FK so a delete log can reference a just-removed user.
CREATE TABLE IF NOT EXISTS user_logs (
  id           SERIAL PRIMARY KEY,
  actor_id     INTEGER,
  actor_email  TEXT,
  action       TEXT NOT NULL,          -- user.create | user.update | user.delete | user.roles | login
  target_id    INTEGER,
  target_email TEXT,
  detail       TEXT,                   -- what changed, when the action alone doesn't say (#111)
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The four roles are fixed for this product.
INSERT INTO roles (name) VALUES ('Admin'), ('Instructor'), ('TA'), ('Student')
ON CONFLICT (name) DO NOTHING;

-- Course domain. Natural composite PK: (code, year, semester) uniquely identifies
-- a course offering. year is Thai Buddhist year (พ.ศ., e.g. 2567).
CREATE TABLE IF NOT EXISTS courses (
  code       TEXT    NOT NULL,
  year       INTEGER NOT NULL,          -- Thai Buddhist year, e.g. 2567
  semester   INTEGER NOT NULL,          -- 1 or 2 (#153; older rows may hold 3)
  name_th    TEXT    NOT NULL,
  name_en    TEXT    NOT NULL,
  program    TEXT,                       -- default program for new enrollments
  language   TEXT    NOT NULL DEFAULT 'python',  -- problems inherit this (#63)
  disabled_features TEXT[] NOT NULL DEFAULT '{}', -- switched-off Course Features (#123)
  graded_quiz_scale_to NUMERIC(6,2) NOT NULL DEFAULT 10, -- Graded Quiz Category Score: scaled to (#146)
  graded_quiz_drop_lowest INTEGER NOT NULL DEFAULT 0,    -- … and the lowest N dropped
  lab_scale_to NUMERIC(6,2) NOT NULL DEFAULT 10,         -- Lab Category Score: scaled to (#163)
  lab_drop_lowest INTEGER NOT NULL DEFAULT 0,            -- … and the lowest N dropped
  project_scale_to NUMERIC(6,2) NOT NULL DEFAULT 10,     -- Project Category Score: scaled to (#213)
  project_drop_lowest INTEGER NOT NULL DEFAULT 0,        -- … and the lowest N dropped
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (code, year, semester),
  CHECK (semester IN (1, 2, 3))
);

-- Which Users (Instructor/TA, by their global role) may manage a Course.
CREATE TABLE IF NOT EXISTS course_instructors (
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (course_code, course_year, course_semester, user_id),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- A Student's membership in a Course's roster. Composite PK eliminates the
-- surrogate id. 'group' is a SQL reserved word, so the column is study_group.
CREATE TABLE IF NOT EXISTS enrollments (
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  study_group     TEXT,
  program         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (course_code, course_year, course_semester, user_id),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- Problem domain. Problems are course-scoped, organised by Week.
-- New courses seed DEFAULT_WEEKS (6) weeks; Instructors can append up to MAX_WEEKS (16).
-- weeks keeps a surrogate id to anchor the problems FK without 5-level cascades.
CREATE TABLE IF NOT EXISTS weeks (
  id              SERIAL PRIMARY KEY,
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  week_no         INTEGER NOT NULL,
  topic           TEXT NOT NULL DEFAULT '',
  is_released     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_code, course_year, course_semester, week_no),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- problems keeps a surrogate id as FK anchor for test_cases and submissions.
-- problem_no is a per-week sequential number used in the public URL.
CREATE TABLE IF NOT EXISTS problems (
  id              SERIAL PRIMARY KEY,
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  week_id         INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  problem_no      INTEGER NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  input_spec      TEXT NOT NULL DEFAULT '',
  output_spec     TEXT NOT NULL DEFAULT '',
  score           INTEGER NOT NULL DEFAULT 10,
  due_at          TIMESTAMPTZ,
  close_at        TIMESTAMPTZ,
  language            TEXT NOT NULL DEFAULT 'python',
  reference_solution  TEXT NOT NULL DEFAULT '',
  problem_type        TEXT NOT NULL DEFAULT 'io',
  function_name       TEXT NOT NULL DEFAULT '',
  starter_code        TEXT NOT NULL DEFAULT '',
  unit_test_code      TEXT NOT NULL DEFAULT '',
  blacklist           TEXT[] NOT NULL DEFAULT '{}',
  whitelist           TEXT[] NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (week_id, problem_no),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS test_cases (
  id              SERIAL PRIMARY KEY,
  problem_id      INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  input           TEXT NOT NULL DEFAULT '',
  expected_output TEXT NOT NULL DEFAULT '',
  is_hidden       BOOLEAN NOT NULL DEFAULT FALSE,
  score           INTEGER NOT NULL DEFAULT 1,  -- 1 point per Test Case (migrate-043)
  sort_order      INTEGER NOT NULL DEFAULT 0,
  -- Split Test Set (#225, migrate-051): the Group (enrollments.study_group) this
  -- case belongs to; '' = Shared. A Problem's cases are all '' or all named.
  group_key       TEXT NOT NULL DEFAULT ''
);

-- course_code/year/semester stored for fast per-course queries without joining
-- up through problems → weeks → courses.
CREATE TABLE IF NOT EXISTS submissions (
  id              SERIAL PRIMARY KEY,
  problem_id      INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  code            TEXT NOT NULL,
  language        TEXT NOT NULL DEFAULT 'python',
  points_earned   NUMERIC,
  points_max      NUMERIC,
  is_late         BOOLEAN NOT NULL DEFAULT FALSE,
  results         JSONB,
  manual_score    NUMERIC,
  reviewed_by     INTEGER REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  submitted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- Pre/Post-test Quizzes (ADR 0011). A Quiz is its own domain — not a Problem:
-- multiple-choice questions, no code runner. week_id is an optional label;
-- the route checks it belongs to the same course (cf. #88).
CREATE TABLE IF NOT EXISTS quizzes (
  id                SERIAL PRIMARY KEY,
  course_code       TEXT    NOT NULL,
  course_year       INTEGER NOT NULL,
  course_semester   INTEGER NOT NULL,
  week_id           INTEGER REFERENCES weeks(id) ON DELETE SET NULL,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  dont_know_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- choices: [{ "letter": "A", "text": "..." }] in authored order.
CREATE TABLE IF NOT EXISTS quiz_questions (
  id             SERIAL PRIMARY KEY,
  quiz_id        INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  sort_order     INTEGER NOT NULL,
  topic          TEXT NOT NULL DEFAULT '',
  prompt         TEXT NOT NULL,
  code           TEXT,
  choices        JSONB NOT NULL,
  correct_letter TEXT NOT NULL,
  feedback       TEXT NOT NULL DEFAULT ''
);

-- Round Window (#91, ADR 0011): when one Quiz Round accepts answers for one
-- Group. group_key '' = students with no Group (ไม่ระบุกลุ่ม). Half-open
-- [opens_at, closes_at); a null opens_at = not opened yet, null closes_at = no close.
CREATE TABLE IF NOT EXISTS quiz_windows (
  quiz_id    INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  round      TEXT NOT NULL CHECK (round IN ('pre', 'post')),
  group_key  TEXT NOT NULL,
  opens_at   TIMESTAMPTZ,
  closes_at  TIMESTAMPTZ,
  PRIMARY KEY (quiz_id, round, group_key)
);

-- Quiz Attempt (#92, ADR 0011): one Student's answers to one Quiz Round.
-- answers: { "<questionId>": "<letter>" | "dont-know" }. Submitted when
-- submitted_at is set OR the Student's Group window has closed (derived on read).
-- A Quiz with any attempt is locked (questions can't be re-imported).
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id           SERIAL PRIMARY KEY,
  quiz_id      INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  round        TEXT NOT NULL CHECK (round IN ('pre', 'post')),
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answers      JSONB NOT NULL DEFAULT '{}',
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ,
  UNIQUE (quiz_id, round, user_id)
);

-- Syllabus (ประมวลรายวิชา) — #97 / #99, scripts/migrate-012-syllabus.sql.
CREATE TABLE IF NOT EXISTS course_syllabi (
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  credits         TEXT NOT NULL DEFAULT '',
  description     TEXT NOT NULL DEFAULT '',
  objectives      TEXT NOT NULL DEFAULT '',
  resources       TEXT NOT NULL DEFAULT '',   -- Learning Resources (#107)
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (course_code, course_year, course_semester),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS syllabus_plan_entries (
  id              SERIAL PRIMARY KEY,
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  week_no         INTEGER NOT NULL CHECK (week_no BETWEEN 1 AND 20),
  topic           TEXT NOT NULL,
  detail          TEXT NOT NULL DEFAULT '',
  sort_order      INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS syllabus_assessments (
  id              SERIAL PRIMARY KEY,
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  name            TEXT NOT NULL,
  weight          NUMERIC(5,2) NOT NULL CHECK (weight >= 0 AND weight <= 100),
  note            TEXT NOT NULL DEFAULT '',
  sort_order      INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- Teaching Materials (เอกสารการสอน, #109, ADR 0012): one Material Kind for one
-- Teaching Plan week number. Not linked to weeks or syllabus_plan_entries —
-- the heading is joined by week number in code; a week the plan lacks makes
-- the Material Unplanned. `id` anchors Phase 2 attachments and never appears
-- in a URL (week + kind does).
CREATE TABLE IF NOT EXISTS teaching_materials (
  id              SERIAL PRIMARY KEY,
  course_code     TEXT    NOT NULL,
  course_year     INTEGER NOT NULL,
  course_semester INTEGER NOT NULL,
  week_no         INTEGER NOT NULL CHECK (week_no BETWEEN 1 AND 20),
  kind            TEXT    NOT NULL CHECK (kind IN ('slides', 'handout', 'lab')),
  body            TEXT    NOT NULL DEFAULT '',
  is_published    BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (course_code, course_year, course_semester, week_no, kind),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- Attachments (ไฟล์แนบ) of a Teaching Material (#114, ADR 0013). The bytes live
-- on disk under ATTACHMENTS_DIR, named by sha256; a row is deleted with its
-- Material, and unreferenced files are swept.
CREATE TABLE IF NOT EXISTS material_attachments (
  id            SERIAL PRIMARY KEY,
  material_id   INTEGER NOT NULL REFERENCES teaching_materials(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  content_type  TEXT    NOT NULL,
  size_bytes    INTEGER NOT NULL,
  sha256        TEXT    NOT NULL,
  uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (material_id, name)
);
CREATE INDEX IF NOT EXISTS material_attachments_sha256 ON material_attachments (sha256);

-- Graded Quizzes — แบบทดสอบย่อย (#135, ADR 0014): the Graded Quiz and its Versions.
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
  -- The time per person staff set (#136); null = the file's time_limit_min.
  time_limit_override_min INTEGER CHECK (time_limit_override_min > 0),
  released_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_code, course_year, course_semester, quiz_key),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- Quiz (graded exam), Exit Ticket (ungraded end-of-class check, #194) or
-- Milestone Check (#219) — fixed at first import. An ALTER so `setup-db` adds
-- it to an existing database too (migrate-049 widens an existing CHECK).
ALTER TABLE graded_quizzes ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'quiz'
  CHECK (kind IN ('quiz', 'exit', 'check'));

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

-- When a "verify ใหม่" of this Version started (#180): claimed only while null or
-- older than 5 minutes, cleared when it ends — so two verifies never overlap.
ALTER TABLE graded_quiz_versions ADD COLUMN IF NOT EXISTS verify_started_at TIMESTAMPTZ;

-- Sitting Windows and Graded Attempts (#136) — scripts/migrate-019-graded-quiz-sittings.sql.
-- One window per (Graded Quiz × Group); group_key '' = ไม่ระบุกลุ่ม. Half-open
-- [opens_at, closes_at). access_code is drawn anew whenever opens_at is set or moved.
CREATE TABLE IF NOT EXISTS graded_quiz_windows (
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  group_key      TEXT    NOT NULL,
  opens_at       TIMESTAMPTZ,
  closes_at      TIMESTAMPTZ,
  access_code    TEXT,
  PRIMARY KEY (graded_quiz_id, group_key)
);

-- A Student's sitting. deadline_at = min(start + time per person, window close),
-- set at start. Submitted = submitted_at set, or derived once past deadline_at.
-- At most one counted attempt (voided_at IS NULL) per (quiz, user) — the
-- partial unique index below, checked first by the repository.
CREATE TABLE IF NOT EXISTS graded_attempts (
  id              SERIAL PRIMARY KEY,
  graded_quiz_id  INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_id      INTEGER NOT NULL REFERENCES graded_quiz_versions(id) ON DELETE CASCADE,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deadline_at     TIMESTAMPTZ NOT NULL,
  submitted_at    TIMESTAMPTZ,
  submit_reason   TEXT CHECK (submit_reason IS NULL OR submit_reason IN ('user', 'timeout', 'instructor')),
  voided_at       TIMESTAMPTZ,
  voided_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  void_reason     TEXT,
  variant_map     JSONB NOT NULL DEFAULT '{}',
  choice_order    JSONB NOT NULL DEFAULT '{}',
  question_order  JSONB NOT NULL DEFAULT '{}',
  answers         JSONB NOT NULL DEFAULT '{}',
  source          TEXT NOT NULL DEFAULT 'window' CHECK (source IN ('window', 'makeup')),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- When the automatic scores were written (#140); null = not yet.
  graded_at       TIMESTAMPTZ,
  -- Staff moved its deadline (#143); a window's close no longer clamps it.
  extended_at     TIMESTAMPTZ,
  extended_by     INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS graded_attempts_quiz_user ON graded_attempts (graded_quiz_id, user_id);
-- At most one counted attempt per (Graded Quiz × Student) (#143).
CREATE UNIQUE INDEX IF NOT EXISTS graded_attempts_one_counted ON graded_attempts (graded_quiz_id, user_id) WHERE voided_at IS NULL;

-- A Student's Make-up Sitting (#143): their own window and Access Code,
-- replacing their Group's. Only for a Student with no counted attempt.
CREATE TABLE IF NOT EXISTS graded_quiz_makeups (
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opens_at       TIMESTAMPTZ NOT NULL,
  closes_at      TIMESTAMPTZ NOT NULL,
  access_code    TEXT NOT NULL,
  reason         TEXT NOT NULL,
  granted_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (graded_quiz_id, user_id)
);

-- The opening a start on a changed toolchain was last logged for (#181): one
-- graded-quiz.window log per opening, claimed with a conditional update.
ALTER TABLE graded_quiz_windows ADD COLUMN IF NOT EXISTS toolchain_logged_for TIMESTAMPTZ;
ALTER TABLE graded_quiz_makeups ADD COLUMN IF NOT EXISTS toolchain_logged_for TIMESTAMPTZ;

-- Wrong Access Codes per (Graded Quiz × Student), counted against the code they
-- were typed at — a window opening again draws a new code, so the count starts
-- again (#137). Five lock the Student out; staff unlocking deletes the row.
CREATE TABLE IF NOT EXISTS graded_code_lockouts (
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_code    TEXT,
  wrong_count    INTEGER NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (graded_quiz_id, user_id)
);

-- Attempt Events for staff to weigh — never a score by themselves. A wrong
-- Access Code comes before any attempt, so attempt_id is nullable (#137; the
-- paste / visibility kinds arrive with #139).
CREATE TABLE IF NOT EXISTS graded_attempt_events (
  id             SERIAL PRIMARY KEY,
  graded_quiz_id INTEGER NOT NULL REFERENCES graded_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id     INTEGER REFERENCES graded_attempts(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('wrong_code', 'paste_blocked', 'visibility')),
  at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  detail         JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS graded_attempt_events_quiz_user ON graded_attempt_events (graded_quiz_id, user_id);

-- One row per (attempt × question): the automatic score against the Version
-- the attempt sat, its maximum and what it was judged on (`detail`: a trace's
-- line diff, a fill's per-blank result). `auto_points` null = a short answer
-- waiting for staff.
CREATE TABLE IF NOT EXISTS graded_attempt_scores (
  attempt_id   INTEGER NOT NULL REFERENCES graded_attempts(id) ON DELETE CASCADE,
  question_id  TEXT NOT NULL,
  version_id   INTEGER NOT NULL REFERENCES graded_quiz_versions(id) ON DELETE CASCADE,
  auto_points  NUMERIC(6,2),
  max_points   NUMERIC(6,2) NOT NULL,
  detail       JSONB NOT NULL DEFAULT '{}',
  scored_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Staff review of a short answer (#142): ticked rubric ids, the points (the
  -- score from then on), the reason when they differ from the rubric's sum,
  -- the comment to the Student and who reviewed it. reviewed_at null = not yet.
  review_points     NUMERIC(6,2),
  review_rubric_ids JSONB NOT NULL DEFAULT '[]',
  review_reason     TEXT NOT NULL DEFAULT '',
  review_comment    TEXT NOT NULL DEFAULT '',
  reviewed_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       TIMESTAMPTZ,
  -- Staff's override of an automatically scored question (#144): the points
  -- that count from then on, why, and who. overridden_at null = none. A
  -- regrade never touches it.
  override_points   NUMERIC(6,2),
  override_reason   TEXT NOT NULL DEFAULT '',
  overridden_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  overridden_at     TIMESTAMPTZ,
  -- The answer this row was scored from (#149) — an Extend keeps the review /
  -- override of a question whose answer is still this one. JSON null = none.
  graded_answer     JSONB,
  PRIMARY KEY (attempt_id, question_id)
);

-- The automatic score a regrade replaced (#144) — one row per (attempt, question, regrade) —
-- or the review / override an Extend cleared because the Student changed that answer (#149).
CREATE TABLE IF NOT EXISTS graded_score_history (
  id             SERIAL PRIMARY KEY,
  attempt_id     INTEGER NOT NULL REFERENCES graded_attempts(id) ON DELETE CASCADE,
  question_id    TEXT NOT NULL,
  version_id     INTEGER NOT NULL REFERENCES graded_quiz_versions(id) ON DELETE CASCADE,
  auto_points    NUMERIC(6,2),
  max_points     NUMERIC(6,2) NOT NULL,
  detail         JSONB NOT NULL DEFAULT '{}',
  replaced_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  replaced_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cause          TEXT NOT NULL DEFAULT 'regrade' CHECK (cause IN ('regrade', 'extend')),
  review_points  NUMERIC(6,2),
  review_rubric_ids JSONB NOT NULL DEFAULT '[]',
  review_reason  TEXT NOT NULL DEFAULT '',
  review_comment TEXT NOT NULL DEFAULT '',
  reviewed_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  override_points NUMERIC(6,2),
  override_reason TEXT NOT NULL DEFAULT '',
  overridden_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS graded_score_history_attempt ON graded_score_history (attempt_id);

-- Labs — ปฏิบัติการ (#160, ADR 0017) — see scripts/migrate-029-labs.sql.
CREATE TABLE IF NOT EXISTS labs (
  id               SERIAL PRIMARY KEY,
  course_code      TEXT    NOT NULL,
  course_year      INTEGER NOT NULL,
  course_semester  INTEGER NOT NULL,
  week_id          INTEGER REFERENCES weeks(id) ON DELETE SET NULL,
  title            TEXT    NOT NULL,
  released_at      TIMESTAMPTZ,           -- Result Release (#163); null = not released
  category         TEXT    NOT NULL DEFAULT 'lab' CHECK (category IN ('lab', 'project')), -- 'project' = a Project Milestone (#213)
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (course_code, course_year, course_semester)
    REFERENCES courses(code, year, semester) ON DELETE CASCADE
);

-- A Version is never edited, except for its Fixtures result. pack = the parsed
-- pack.json (camelCase LabPack); overlay = { path: base64 }; fixtures =
-- [{ name, files: { path: base64 }, expected }]. Usable only once passed.
CREATE TABLE IF NOT EXISTS lab_versions (
  id               SERIAL PRIMARY KEY,
  lab_id           INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  version_no       INTEGER NOT NULL,
  pack             JSONB   NOT NULL,
  overlay          JSONB   NOT NULL DEFAULT '{}',
  fixtures         JSONB   NOT NULL DEFAULT '[]',
  notices          JSONB   NOT NULL DEFAULT '[]',
  fixtures_status  TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (fixtures_status IN ('pending', 'passed', 'failed')),
  fixtures_report  JSONB,
  -- Why the Fixtures could not be checked at all (the Runner refused the job).
  fixtures_error   TEXT,
  -- The Runner Identity the Fixtures were checked on (#166 re-checks on a change).
  compiler         TEXT,
  valgrind         TEXT,
  image_digest     TEXT,
  checked_at       TIMESTAMPTZ,
  -- #166 A re-check after the Runner Identity changed, kept apart from
  -- fixtures_status: pending / failed (no new Lab Windows) / NULL = none or passed.
  -- recheck_identity = the identity it was queued for (one re-check per change).
  recheck_status   TEXT CHECK (recheck_status IS NULL OR recheck_status IN ('pending', 'failed')),
  recheck_identity TEXT,
  recheck_report   JSONB,
  recheck_error    TEXT,
  rechecked_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (lab_id, version_no)
);

-- The lab-worker's queue: claimed once (queued → running … RETURNING) by
-- priority, then age; a run left running past its time goes back to queued.
CREATE TABLE IF NOT EXISTS lab_runs (
  id               SERIAL PRIMARY KEY,
  kind             TEXT    NOT NULL CHECK (kind IN ('fixtures', 'submission', 'regrade')),
  priority         INTEGER NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued', 'running', 'done', 'error', 'superseded')),
  lab_version_id   INTEGER NOT NULL REFERENCES lab_versions(id) ON DELETE CASCADE,
  queued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  tries            INTEGER NOT NULL DEFAULT 0,
  result           JSONB,
  error            TEXT
);
CREATE INDEX IF NOT EXISTS lab_runs_queue ON lab_runs (status, priority, queued_at);

-- One window per (Lab × Group); group_key '' = ไม่ระบุกลุ่ม. Read by
-- labs/windows.ts#labWindowState (roundWindow + submissionWindow).
CREATE TABLE IF NOT EXISTS lab_windows (
  lab_id     INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  group_key  TEXT    NOT NULL DEFAULT '',
  opens_at   TIMESTAMPTZ,
  due_at     TIMESTAMPTZ,
  closes_at  TIMESTAMPTZ,
  PRIMARY KEY (lab_id, group_key)
);

-- One Student's Lab Extension (#164): a Lab Window set for them, with a reason,
-- that replaces their Group's for this Lab. Opening + Close Date required.
CREATE TABLE IF NOT EXISTS lab_extensions (
  lab_id     INTEGER     NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opens_at   TIMESTAMPTZ NOT NULL,
  due_at     TIMESTAMPTZ,
  closes_at  TIMESTAMPTZ NOT NULL,
  reason     TEXT        NOT NULL,
  set_by     INTEGER     REFERENCES users(id) ON DELETE SET NULL,
  set_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lab_id, user_id)
);

-- One upload. files = { packFileName: { text, sha256 } } (UTF-8, BOM stripped);
-- the latest of a (lab, user) is the Counted Lab Submission. result = the
-- checked result_json, logs = each Runner step's full output (staff only).
CREATE TABLE IF NOT EXISTS lab_submissions (
  id              SERIAL PRIMARY KEY,
  lab_id          INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  lab_version_id  INTEGER NOT NULL REFERENCES lab_versions(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  files           JSONB   NOT NULL,
  submitted_at    TIMESTAMPTZ NOT NULL,
  is_late         BOOLEAN NOT NULL DEFAULT FALSE,
  result          JSONB,
  logs            JSONB,
  error           TEXT,
  checked_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS lab_submissions_owner ON lab_submissions (lab_id, user_id);

-- A submission / regrade run names the submission it checks.
ALTER TABLE lab_runs ADD COLUMN IF NOT EXISTS submission_id INTEGER REFERENCES lab_submissions(id) ON DELETE CASCADE;


-- One row per (submission × rubric item); `bulk` = given with "ให้ manual เต็ม".
CREATE TABLE IF NOT EXISTS lab_manual_scores (
  submission_id INTEGER       NOT NULL REFERENCES lab_submissions(id) ON DELETE CASCADE,
  rubric_id     TEXT          NOT NULL,
  points        NUMERIC(6,2)  NOT NULL,
  graded_by     INTEGER       REFERENCES users(id) ON DELETE SET NULL,
  graded_at     TIMESTAMPTZ   NOT NULL,
  bulk          BOOLEAN       NOT NULL DEFAULT FALSE,
  PRIMARY KEY (submission_id, rubric_id)
);

ALTER TABLE lab_submissions ADD COLUMN IF NOT EXISTS manual_comment TEXT NOT NULL DEFAULT '';

-- #165 A new Lab Version → regrade + Lab Manual Score history.
-- The Lab's current Version: the one Students submit to and are scored on. A
-- new Version becomes current only once its Fixtures pass (and it is newer than
-- the current one); until then the old one stays. Existing Labs: their newest.
ALTER TABLE labs
  ADD COLUMN IF NOT EXISTS current_version_id INTEGER REFERENCES lab_versions(id) ON DELETE SET NULL;

-- A Lab Manual Score a regrade onto a new Version couldn't keep (its rubric
-- item lost its manual part or changed its manual full marks): the old points,
-- who gave them, and why it was cleared. The item is waiting to be scored again.
CREATE TABLE IF NOT EXISTS lab_manual_score_history (
  id            SERIAL PRIMARY KEY,
  submission_id INTEGER       NOT NULL REFERENCES lab_submissions(id) ON DELETE CASCADE,
  rubric_id     TEXT          NOT NULL,
  points        NUMERIC(6,2)  NOT NULL,
  graded_by     INTEGER       REFERENCES users(id) ON DELETE SET NULL,
  graded_at     TIMESTAMPTZ   NOT NULL,
  bulk          BOOLEAN       NOT NULL DEFAULT FALSE,
  version_no    INTEGER       NOT NULL,
  reason        TEXT          NOT NULL,
  moved_at      TIMESTAMPTZ   NOT NULL
);
CREATE INDEX IF NOT EXISTS lab_manual_score_history_submission ON lab_manual_score_history (submission_id);

-- Last Seen Runner Identity (#179, CONTEXT): the toolchain the system last read
-- from the Verifier / Runner (`/health`, a verify's reply, the lab-worker), with
-- when — what opening a Graded Quiz Sitting compares against when the Verifier
-- can't be reached, and what the quiz pages' badges read. One row (id = 1).
CREATE TABLE IF NOT EXISTS runner_identity_seen (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  compiler     TEXT,
  valgrind     TEXT,
  image_digest TEXT,
  seen_at      TIMESTAMPTZ NOT NULL
);

-- GitHub Link (#209, ADR 0018): a Student's proven GitHub account, from signing
-- in with GitHub through the course's GitHub App. The account's fixed number
-- and its username only — the OAuth token is never stored. One account per
-- user and one user per account; staff may remove a link.
CREATE TABLE IF NOT EXISTS github_links (
  user_id      INTEGER     PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  github_id    BIGINT      NOT NULL UNIQUE,
  github_login TEXT        NOT NULL,
  linked_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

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

-- Team repository (#212): the GitHub repository a Team's Project Milestones come
-- from, registered once by a member after three checks (in the Course's
-- organization, readable by the App, reachable by every member); only staff
-- change it later. repo_id is GitHub's fixed number for the repository (it
-- survives a rename); one repository belongs to one Team.
CREATE TABLE IF NOT EXISTS team_repositories (
  team_id        INTEGER NOT NULL PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  repo_id        BIGINT  NOT NULL UNIQUE,
  owner          TEXT    NOT NULL,
  name           TEXT    NOT NULL,
  registered_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  registered_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- #215 A Lab Submission sent from a Team's repository: the Team, the repository
-- as it was named, the tag and the commit it resolved to when sent (a re-check
-- uses that commit, whatever the tag points at later). NULL for an upload.
ALTER TABLE lab_submissions
  ADD COLUMN IF NOT EXISTS team_id    INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS repo_owner TEXT,
  ADD COLUMN IF NOT EXISTS repo_name  TEXT,
  ADD COLUMN IF NOT EXISTS tag_name   TEXT,
  ADD COLUMN IF NOT EXISTS commit_sha TEXT;

-- Whose a Lab Submission is (#215): the Team's members when it was sent, or the
-- Student who uploaded it. A Student's latest submission here is their Counted
-- Lab Submission; their submissions are the ones they are a member of.
CREATE TABLE IF NOT EXISTS lab_submission_members (
  submission_id INTEGER NOT NULL REFERENCES lab_submissions(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (submission_id, user_id)
);
CREATE INDEX IF NOT EXISTS lab_submission_members_user ON lab_submission_members (user_id);
-- An upload stored before #215 belongs to its sender (re-running this file on an old DB).
INSERT INTO lab_submission_members (submission_id, user_id)
SELECT id, user_id FROM lab_submissions
WHERE id NOT IN (SELECT submission_id FROM lab_submission_members);

-- A Team's Lab Extension (#218): on a Project Milestone, one window with a
-- reason for every member of the Team — it replaces their Group's window and
-- any member's own Lab Extension (labs/extensions.ts#effectiveExtension).
CREATE TABLE IF NOT EXISTS lab_team_extensions (
  lab_id     INTEGER     NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  team_id    INTEGER     NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  opens_at   TIMESTAMPTZ NOT NULL,
  due_at     TIMESTAMPTZ,
  closes_at  TIMESTAMPTZ NOT NULL,
  reason     TEXT        NOT NULL,
  set_by     INTEGER     REFERENCES users(id) ON DELETE SET NULL,
  set_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lab_id, team_id)
);

-- A Milestone Check's Project Milestone (#219, `graded-quizzes/milestone.ts`):
-- set when it is created; a deleted Lab leaves it unset.
ALTER TABLE graded_quizzes ADD COLUMN IF NOT EXISTS milestone_lab_id INTEGER REFERENCES labs(id) ON DELETE SET NULL;

-- Staff lowering a Student's 30% Milestone Deduction (#220, `labs/deduction.ts`):
-- to 20, 10 or 0% with a reason. No row = the rule's own deduction.
CREATE TABLE IF NOT EXISTS lab_milestone_deductions (
  lab_id      INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  percent     INTEGER NOT NULL CHECK (percent IN (0, 10, 20)),
  reason      TEXT NOT NULL CHECK (reason <> ''),
  set_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  set_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lab_id, user_id)
);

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
