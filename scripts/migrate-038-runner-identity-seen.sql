-- #179: the Last Seen Runner Identity — the toolchain last read from the Verifier,
-- with when. One row (id = 1). New table only: `db:setup` / the migrate service
-- apply it from schema.sql too.
CREATE TABLE IF NOT EXISTS runner_identity_seen (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  compiler     TEXT,
  valgrind     TEXT,
  image_digest TEXT,
  seen_at      TIMESTAMPTZ NOT NULL
);
