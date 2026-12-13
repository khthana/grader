# Operations reference

Environment variables, the Docker Compose stack, backup / restore, the host dev database and migrations. Moved verbatim from CLAUDE.md on 2026-12-03.

## Environment Variables

**Two env files, two readers (do not conflate — ADR 0008):**
- **`.env`** — read **automatically by Docker Compose** for variable interpolation. Used only by the Docker path. `SESSION_SECRET` is required (`${SESSION_SECRET:?…}` → Compose refuses to start without it). In-container `DATABASE_URL`/`PISTON_URL` are hard-set to the service names (`@db:5432`, `http://piston:2000/api/v2`) in `docker-compose.yml`, so they do **not** go in `.env`. A value set only in `.env.local` is invisible to Compose.
- **`.env.local`** — read by **Next.js (`npm run dev`)** on the host and by `scripts/*.ts` when run directly. This is the host-dev path.

Both are gitignored (`.env*`).

`.env.local` (host dev) keys:
```
DATABASE_URL=            # postgresql://user:pass@host:port/db
SESSION_SECRET=          # long random string (HMAC signing key)
GOOGLE_CLIENT_ID=        # optional; Google login degrades gracefully if absent
GOOGLE_CLIENT_SECRET=    # same OAuth client
NEXTAUTH_URL=            # base URL, e.g. http://localhost:3000
PISTON_URL=              # e.g. http://localhost:2000/api/v2
ATTACHMENTS_DIR=         # optional; Teaching Material Attachments (default local/attachments)
VERIFIER_URL=            # optional; Graded Quiz Verifier (default http://localhost:2100 — none runs unless you start one)
RUNNER_URL=              # optional; the Lab Runner for scripts/lab-worker.ts (default VERIFIER_URL)
RUNNER_TOKEN=            # the Verifier/Runner Bearer token for /verify + /run (must match the verifier's)
ANTHROPIC_API_KEY=       # optional; the System AI Key for "สร้างด้วย AI"
USER_SECRETS_KEY=        # optional; base64 of 32 random bytes (openssl rand -base64 32) — encrypts Personal AI Keys; unset = feature off. Changing it makes stored keys unreadable
GITHUB_CLIENT_ID=        # optional; the GitHub App's OAuth client id — GitHub Link (#209); unset = linking off
GITHUB_CLIENT_SECRET=    # same GitHub App's client secret
GITHUB_APP_ID=           # the GitHub App's id — reading Team repositories (#212 on)
GITHUB_APP_PRIVATE_KEY=  # the App's private key (PEM, newlines as \n) — same tickets
GITHUB_ORG=              # the course organization the App is installed on — same tickets
```
`.env` (Docker Compose) keys: `SESSION_SECRET` (required), `NEXTAUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (GitHub Link, #209 — unset = off), `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_ORG` (the App installation on the course org — Team repository checks, #212 on; also passed to `lab-worker`, which downloads a GitHub Lab's commit, #215; the key is one line with `\n` for each newline), `ANTHROPIC_API_KEY` (the System AI Key), `USER_SECRETS_KEY` (Personal AI Keys, #173 — base64 of 32 bytes; unset = off), `APP_PORT` (host port, default 3000), `ALLOW_IMPERSONATION` (`true` = Admin impersonation in the production build; default off), `RUNNER_TOKEN` (**required** — Compose refuses to start without it; the Bearer token of the Verifier service's `/run` **and** `/verify`, passed to `verifier`, `app` and `lab-worker`), `RUNNER_CONCURRENCY` (default 2), `RUNNER_QUEUE_MAX` (default 8), `RUNNER_MAX_FILES_MB` (a job's files, default 5), `LAB_WORKER_CONCURRENCY` (Lab runs the lab-worker checks at once, default 2).

Google redirect URI to register: `{NEXTAUTH_URL}/api/auth/callback/google`. GitHub App callback URL to register (ADR 0018): `{NEXTAUTH_URL}/api/github/callback` — the App asks for Contents: Read + Metadata: Read only; the OAuth token is discarded after reading the account id + login. Step-by-step organization + App setup, where each value goes, and inviting Students (`scripts/github-invite.ts`): **`docs/github-setup.md`**. Seeded Admin defaults: `admin@kmitl.ac.th` / `Password123!`.

### Run the full stack with Docker Compose (ADR 0008)
`docker compose up -d --build` brings up **7 services**: `db` (postgres:16-alpine) · `piston` (code runner, TCP healthcheck — no curl in image) · `piston-init` (one-shot: installs **Python 3.10.0 + C `gcc` 10.2.0** into Piston, then exits 0) · `migrate` (one-shot: `npx tsx scripts/setup-db.ts` → schema, + seed Admin/course `01076021` only when the DB has no users yet, exits 0) · `verifier` (Graded Quiz C++ Verifier, ADR 0015 — internal network `verifier-net` only, never published; `app` reaches it as `VERIFIER_URL=http://verifier:8080`, and starts without waiting for it to be healthy; also the Lab **Runner** — `POST /run`, ADR 0016, see Labs) · `lab-worker` (the Lab queue, ADR 0017 — the migrator build stage (tsx + `src/`) running `scripts/lab-worker.ts`, on `verifier-net` with `RUNNER_URL=http://verifier:8080` + `RUNNER_TOKEN`) · `app` (Next.js standalone, published `${APP_PORT:-3000}:3000`). Host `npm run dev` has no Verifier unless you run one — `docker run -d -p 127.0.0.1:2100:8080 -e RUNNER_TOKEN=<the one in .env.local> grader-verifier` (the default `VERIFIER_URL`; `/verify` needs the token); without it imports stay `pending`. `db` and `piston` are also published on **loopback only** — `127.0.0.1:${DB_PORT:-5435}` and `127.0.0.1:${PISTON_PORT:-2000}` — so host `npm run dev` / `scripts/*.ts` can use the Compose DB + engine (`.env.local`: `DATABASE_URL=postgresql://grader:grader@localhost:5435/grader`, `PISTON_URL=http://localhost:2000/api/v2`); 5432/5433 are taken by other apps on the dev machine. The two one-shot containers show as `Exited (0)` — normal; they re-run on each `up`. Named volumes: `grader_grader-db-data`, `grader_piston-data`. **Windows:** WinNAT can reserve port 3000 (`bind: …forbidden`) — fix with `net stop winnat && net start winnat`, or set `APP_PORT=3100` in `.env` + matching `NEXTAUTH_URL`.

### Backup and restore (ADR 0013)
Teaching Material Attachments live in **two places** — metadata in Postgres, bytes in the attachments directory (Compose volume `grader_grader-attachments`, mounted at `/data/attachments`; host dev `local/attachments`) — so a backup is **both, taken together**:
```
# backup — files go through `docker cp` (no shell redirect: PowerShell 5.1 would corrupt the binary dump)
docker exec grader-db-1 pg_dump -U grader -d grader -Fc -f /tmp/grader.dump
docker cp grader-db-1:/tmp/grader.dump local/grader.dump
docker run --name att-backup -v grader_grader-attachments:/data alpine tar czf /attachments.tgz -C /data .
docker cp att-backup:/attachments.tgz local/attachments.tgz; docker rm att-backup

# restore both, app stopped (docker compose stop app)
docker cp local/grader.dump grader-db-1:/tmp/grader.dump
docker exec grader-db-1 pg_restore -U grader -d grader --clean --if-exists /tmp/grader.dump
docker create --name att-restore -v grader_grader-attachments:/data alpine sh -c "rm -rf /data/* /data/.tmp; tar xzf /attachments.tgz -C /data"
docker cp local/attachments.tgz att-restore:/attachments.tgz; docker start -a att-restore; docker rm att-restore
```
Written for PowerShell; in Git Bash prefix each with `MSYS_NO_PATHCONV=1` (it rewrites `/data`, `/tmp/…` into Windows paths). The names `grader-db-1` / `grader_grader-attachments` assume the default Compose project name (the folder, `grader`) — adjust them if started with `-p`. **Only one of them restored:** the database without the volume → its Attachments 404 on download (nothing else breaks; re-upload them); the volume without the database → files no row names are deleted by the next sweep (older than 1 h). Dumps belong in `local/` (gitignored — they carry user emails + bcrypt hashes).

### Local dev database (host path)
A Postgres is assumed to be reachable via `DATABASE_URL`. Quick local setup with Docker (Postgres only — you still need a Piston engine for grading):
```
docker run -d --name grader-db --restart unless-stopped \
  -e POSTGRES_USER=grader -e POSTGRES_PASSWORD=grader -e POSTGRES_DB=grader \
  -p 5433:5432 -v grader-db-data:/var/lib/postgresql/data postgres:16-alpine
# then: DATABASE_URL=postgresql://grader:grader@localhost:5433/grader npm run db:setup
```

**After schema changes on the dev DB:** apply the relevant migration script via `npx tsx scripts/migrate.ts <file>` (or `psql $DATABASE_URL -f <file>` if psql is available). Migration scripts in order: `migrate-001-natural-keys.sql`, `migrate-002-week-is-released.sql`, `migrate-003-problem-reference-solution.sql`, `migrate-004-user-nickname.sql`, `migrate-005-unit-test-blacklist.sql`, `migrate-006-unit-test-code.sql`, `migrate-007-course-language.sql`, `migrate-008-problem-score-from-test-cases.sql`, `migrate-009-quizzes.sql`, `migrate-010-quiz-windows.sql`, `migrate-011-quiz-attempts.sql`, `migrate-012-syllabus.sql`, `migrate-013-syllabus-resources.sql`, `migrate-014-teaching-materials.sql`, `migrate-015-user-log-detail.sql`, `migrate-016-material-attachments.sql`, `migrate-017-course-features.sql`, `migrate-018-graded-quizzes.sql`, `migrate-019-graded-quiz-sittings.sql`, `migrate-020-graded-quiz-lockouts.sql`, `migrate-021-graded-quiz-scores.sql`, `migrate-022-graded-quiz-short-review.sql`, `migrate-023-graded-quiz-exceptions.sql`, `migrate-024-graded-quiz-regrade.sql`, `migrate-025-graded-quiz-category.sql`, `migrate-026-graded-quiz-extend-keeps-scores.sql`, `migrate-027-unique-student-id.sql`, `migrate-028-drop-enrollment-year.sql`, `migrate-029-labs.sql`, `migrate-030-lab-submissions.sql`, `migrate-031-lab-manual-scores.sql`, `migrate-032-lab-release.sql`, `migrate-033-lab-extensions.sql`, `migrate-034-lab-versions.sql`, `migrate-035-lab-recheck.sql`, `migrate-036-personal-ai-key.sql`, `migrate-037-ai-model.sql`, `migrate-038-runner-identity-seen.sql`, `migrate-039-graded-quiz-verify-claim.sql`, `migrate-040-graded-quiz-toolchain-log.sql`, `migrate-041-graded-quiz-kind.sql`, `migrate-042-github-links.sql`, `migrate-043-test-case-score-one.sql` (data: io points ÷ 10, runs once), `migrate-044-teams.sql`, `migrate-045-team-repositories.sql`, `migrate-046-project-category.sql`, `migrate-047-github-submissions.sql`, `migrate-048-lab-team-extensions.sql`, `migrate-049-milestone-check.sql`, `migrate-050-milestone-deductions.sql`, `migrate-051-split-test-set.sql`, `migrate-052-usecase-game-checks.sql`. Fresh installs can use `db:setup` (applies `schema.sql` which includes all columns); on an existing DB it re-applies the schema and skips the seed.

