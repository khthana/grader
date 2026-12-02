-- #164 Lab Extensions.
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
