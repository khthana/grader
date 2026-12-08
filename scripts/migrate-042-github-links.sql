-- #209: GitHub Link (ADR 0018) — a Student's proven GitHub account; no token is stored.
CREATE TABLE IF NOT EXISTS github_links (
  user_id      INTEGER     PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  github_id    BIGINT      NOT NULL UNIQUE,
  github_login TEXT        NOT NULL,
  linked_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
