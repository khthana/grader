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
