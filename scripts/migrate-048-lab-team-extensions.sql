-- #218 Lab Extension for a whole Team: on a Project Milestone staff give a
-- Team one window, with a reason; it replaces the Group's window (and any
-- member's own Lab Extension) for every member of the Team.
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
