# CLAUDE.md

CE-CodeClass (formerly CE-Grader; the repo, folder and Docker project keep the name `grader`): a course platform that runs and scores Students' code (Python, C, C++) against test cases, plus Syllabus, Teaching Materials, Pre/Post Quizzes, Graded Quizzes and C++ Labs. A **standalone product** — the sibling `DEEP-QA-FRONTEND/` and `DEEP-QA-BACKEND/` repos are read-only references for look and UX, never imported.

## Where the detail lives
- **`docs/features.md`** — every shipped feature: what it does, the one-rule module that owns it, routes, schema, migrations. Read the feature's bullet before changing it (search by feature name, module or issue `#N`).
- **`docs/architecture.md`** — routing + course gating, auth/session, roles, schema tables, repositories, the full API route list, client component props, grading / review / gradebook / profile / impersonation / logging.
- **`docs/operations.md`** — env vars, the Docker Compose stack, backup + restore, the host dev DB, migration order.
- **`CONTEXT.md`** (glossary) and **`docs/adr/`** — read ADR 0007 + ADR 0010 before touching Problem authoring, visibility or deadlines; the ADR a feature names before touching that feature.
- **`requirement/PRD-*.md`** — the specs.

When a change alters what one of these says, update it in the same commit.

## Commands
- `npm run dev` · `npm run build` · `npm run lint` · `npm test` (Vitest, pg-mem — no Docker) · `npm run test:watch`
- `npm run test:piston` — the Unit Check harness against a real Piston (`*.piston.test.ts`; skipped when none answers)
- `npm run test:verifier` — Verifier + Runner docker tests; needs the image (`docker compose build verifier`)
- `npm run db:setup` — apply `schema.sql`; seeds the Admin + sample course only on a DB with no users
- `npx tsx scripts/migrate.ts scripts/migrate-0NN-*.sql` — apply one migration (loads `.env.local`)

## Core rules
- **One-rule modules.** Each rule lives in one pure module (`problem-access.ts#canSeeWeek`, `student-view.ts`, `draft.ts`, `submission-window.ts`, `features.ts`, `scoring.ts`, `term.ts#formatTerm`, `users/name.ts#fullName` …). Call it; never re-write the rule inline. `docs/features.md` names the module for each rule.
- **Student View.** Everything a Student is sent goes through that domain's student-view / allow-list module (`problems/student-view.ts`, `quizzes/result-view.ts`, `graded-quizzes/student-view.ts`, `labs/student-view.ts`, `materials/student-view.ts`). Answer keys, hidden test cases, `reference_solution`, logs and packs reach staff only.
- **Course rights are per course.** Pages read `getCourseAccess(key)` / `getFeatureAccess(key, feature)` (`courses/server.ts`); API handlers are wrapped in `courseRoute({ staff | manage, feature }, handler)` → `authorizeCourse`. Branch on `auth.staff` / `auth.manager`, never on global `user.roles` (a TA of course A is a Student in B). A switched-off Course Feature 404s.
- **Keys and URLs.** Courses and enrollments have no surrogate id: `CourseKey = { code, year, semester }`; client components take `courseSlug` (`"code/year/semester"`, for fetch) and `coursePath` (`"/courses/code/year/semester"`, for links). Problem URLs are `/problems/[weekNo]/[problemNo]`.
- **Course-scoped reads** — `getProblemForCourse`, `getWeekForCourse` …, so an id from another course is not found.
- **Route protection** is `src/proxy.ts` (Next 16 *proxy*, Node runtime — not `middleware.ts`); add every new authed page path to its `config.matcher`. Every server-side "not signed in" redirect goes to `SESSION_ENDED_PATH`.
- **Session cookie** carries `{ email, name, exp }` only — everything else is read from the DB by `resolveSessionUser` (a browser drops a cookie over ~4 KB).
- **Schema changes:** edit `schema.sql` **and** add `scripts/migrate-0NN-*.sql` (next number); the dev DB is migrated by hand — pg-mem tests won't notice a missing migration.
- **Test seams** instead of module mocks: `setTestDb`, `setTestRunner`, `setTestVerifier`, `setTestLabRunner`, `setTestAttachmentStore`, `setTestGitHub`.
- **Log** every staff write with `writeLog` / `safeLog` (`src/lib/logs.ts`), a `detail` saying what changed.

## Testing
- **Vitest** (node environment, `@` alias in `vitest.config.ts`); tests are `src/**/*.test.ts`. Tests use pg-mem — **no Docker required** (independent of the Compose stack).
- Repository + route handlers are integration-tested against **pg-mem** (in-memory Postgres, no Docker): build a pool with `newDb()` + `mem.public.none(schema.sql)` + `mem.adapters.createPg()`, inject via `setTestDb`, seed through the repository. Route handlers are imported and called with a `NextRequest`; auth is exercised with real `createSessionToken` cookies.
- **pg-mem gotchas:** BEGIN/ROLLBACK are accepted but **don't undo writes** (test atomicity by asserting writes run on the transaction connection — see the duplicate route test); no `trim()`; no correlated subqueries; weak `ON CONFLICT` (use DELETE + INSERT); explicit casts (`$1::int`); no `STRING_AGG` (use second query + JS); no `DISTINCT ON` (use subquery with `MAX(submitted_at)` + inner join); `id = ANY($1::int[])` on a **primary key** matches nothing (fine on other columns) — use `id IN ($1::int, $2::int, …)`; schema path `../` count must match test file depth exactly.
- **`courseFixture()`** (`src/lib/test-support/db.ts`) seeds: freshDb → Instructor + TA + Course `(C01, 2567, 1)` + `assignInstructor` for both + `seedWeeks`. Returns `{ db, ins, ta, course: CourseRecord }`. Use this as the baseline for any test that needs a course. Quiz tests add `src/lib/test-support/quiz.ts` — `seedQuiz` (3 questions, keys A/B/C), `seedStudent(db, key, group)`, `setWindow(db, quizId, round, groupKey, "not-open"|"open"|"closed")` (windows set relative to the real clock — no clock seam).
- Schema path from a test file = one `../` per directory up to the repo root (e.g. `src/lib/X/` → `../../../schema.sql`).

## Environment
Two env files, two readers (ADR 0008): **`.env`** is read by Docker Compose only (`SESSION_SECRET` and `RUNNER_TOKEN` required); **`.env.local`** is read by `npm run dev` and `scripts/*.ts`. A value in one is invisible to the other. Keys and the Compose services: `docs/operations.md`.

## Conventions
- Server Components by default; `'use client'` for interactive ones. `@/*` → `src/*`.
- Tailwind v4; brand tokens (`primary`, `secondary`, `font-thai` …) via `@theme` in `globals.css`. Icons from `react-icons`; animations in CSS, dialogs and toasts are small custom components (no framer-motion, no MUI).
- UI text is Thai; code, comments, commits and docs are English.
- **`local/`** holds machine-local artifacts (DB dumps, exports, course packs) — gitignored and dockerignored. The repo is public: course solutions, Lab packs and real test cases stay in `local/`.
