-- #215 Send a Project Milestone from GitHub: a Lab Submission may come from a
-- Team's repository at a commit, and belongs to its members (the Team's members
-- when it was sent; for an upload, the Student who sent it). Existing
-- submissions get their sender as their one member.
ALTER TABLE lab_submissions
  ADD COLUMN IF NOT EXISTS team_id    INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS repo_owner TEXT,
  ADD COLUMN IF NOT EXISTS repo_name  TEXT,
  ADD COLUMN IF NOT EXISTS tag_name   TEXT,
  ADD COLUMN IF NOT EXISTS commit_sha TEXT;

CREATE TABLE IF NOT EXISTS lab_submission_members (
  submission_id INTEGER NOT NULL REFERENCES lab_submissions(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (submission_id, user_id)
);
CREATE INDEX IF NOT EXISTS lab_submission_members_user ON lab_submission_members (user_id);

INSERT INTO lab_submission_members (submission_id, user_id)
SELECT id, user_id FROM lab_submissions
ON CONFLICT DO NOTHING;
