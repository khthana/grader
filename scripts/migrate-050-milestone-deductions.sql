-- #220: staff lowering a Student's 30% Milestone Deduction, with a reason.
CREATE TABLE IF NOT EXISTS lab_milestone_deductions (
  lab_id      INTEGER NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  percent     INTEGER NOT NULL CHECK (percent IN (0, 10, 20)),
  reason      TEXT NOT NULL CHECK (reason <> ''),
  set_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  set_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lab_id, user_id)
);
