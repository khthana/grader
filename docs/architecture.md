# Architecture reference

Routing, auth, roles, data layer (schema, repositories), the API route list, client props, and the grading / review / gradebook / profile / impersonation / logging details. Moved verbatim from CLAUDE.md on 2026-12-03 — keep it current when the code changes.

## Routing & the authed shell
- **Next.js 16 (App Router) · TypeScript · Tailwind v4.** All routes live under `src/app/`.
- Authenticated pages live in the **`src/app/(app)/` route group**, whose `layout.tsx` renders the shell (navbar + collapsible sidebar + breadcrumb + toast host) around every page.
- **Course-scoped pages** live under `src/app/(app)/courses/[code]/[year]/[semester]/` with a layout (`layout.tsx`) that resolves the slug and **404s unless the user is entitled to that course** (#73). **Page gate:** `getCourseAccess(key)` (`src/lib/courses/server.ts`, `cache()`d per request) → `{ course, user, staff, manager } | null` built on the DB-backed `resolveCourseAccess(db, user, key)` (`src/lib/courses/course-access.ts`): null = not linked (no `course_instructors` row, no enrollment, not Admin); `staff`/`manager` = on *this* course's staff (`course_instructors`) **and** TA+/Instructor+ role — a global role alone grants nothing in another course; Admin = everything. Every course page self-checks through it (Next renders layout + page in parallel, so the layout alone is not a gate); staff pages (gradebook, students, review, submissions, problem new/edit, problems `canManage`, hidden-week bypass on the problem page) read `staff`/`manager` from it, never global roles. API routes get the same course-scoped rights through `authorizeCourse` (#74). Sub-routes: `problems/`, `problems/new/`, `problems/[week]/[no]/`, `problems/[week]/[no]/edit/`, `problems/[week]/[no]/submissions/`, `students/`, `gradebook/`, `review/`, `assignments/`, `scorebook/`, `quizzes/` (+ `new/`, `[qid]/`, `[qid]/[round]/`), `syllabus/`, `materials/` (+ `[week]/[kind]/`).
- **Legacy shortcut pages** (`/problems`, `/students`, `/gradebook`, `/review`, `/assignments`, `/scorebook`, `/quizzes`, `/syllabus`, `/materials`) are thin Server Component redirectors — they read the `active_course` cookie and issue a `redirect()` to the equivalent course-scoped URL. `/gradebook` and `/review` also gate on the **active course's** rights — `resolveLegacyRedirect(activeCourse, getCourseAccess(activeCourse), { section, requires: "staff" | "manager" })` (`src/lib/courses/legacy-redirect.ts`, pure) → pick-course / 404 / redirect; never global roles (#81). The legacy id redirectors `/problems/[id]` (+ `/edit`, `/submissions`) go through `resolveLegacyProblemPath(db, user, id, target)` (`src/lib/problems/legacy-path.ts`, built on `resolveProblemVisibility` — #82) → the course-scoped path, or null → 404 for an unknown id, a course the user isn't linked to, or (non-staff) an unreleased week — the `Location` header would otherwise leak course/week/position (#80).
- The navbar hosts a **course switcher** (active course persists in `active_course` cookie). `src/lib/courses/server.ts#getCourseContext()` resolves `{ courses, activeCourse }`. **Course entitlement follows the active role:** `getCourseContext` and `GET /api/courses` narrow to `[resolveActiveRole(roles, cookie)]`; falls back to full roles when no `active_role` cookie is set.
- **Route protection is `src/proxy.ts`** — Next 16 renamed `middleware` to **`proxy`**, which runs on the **Node.js runtime** (so `node:crypto` session verification works). The `config.matcher` lists every protected path; add new authed page routes there.
- `/login` and the auth API routes are outside the `(app)` group.

## Authentication & session
- **Session cookie:** HMAC-SHA256-signed token (`<base64url(payload)>.<signature>`) via `src/lib/auth.ts`, payload `{ email, name, exp }` — never the picture (an uploaded avatar is base64; a browser silently drops a cookie over ~4 KB), 8h expiry, signed with `SESSION_SECRET`. Pure module — `createSessionToken` / `verifySessionToken`.
- **Passwords:** bcrypt via `bcryptjs` (`src/lib/password.ts` — `hashPassword` / `verifyPassword`). Passwords are optional (Google-only accounts have a null hash).
- **User lookup is Postgres-backed.** `POST /api/auth/login` validates against the DB (401 wrong password, 403 unregistered) and sets the cookie; `POST /api/auth/logout` clears it; `GET /api/auth/me` returns the current user + roles.
- Resolve the current user: `getCurrentUser()` (`src/lib/session.ts`, server components, reads `next/headers` cookies) or `getUserFromRequest(req)` / `requireAdmin(req)` (`src/lib/auth-guard.ts`, route handlers, reads `NextRequest`). Both delegate to **`resolveSessionUser(token)`** (`src/lib/session-user.ts`) — the single cookie→user gate: signature valid **and** the account exists **and `is_active`**, so deactivating a user kills their open sessions at once (#75). Never re-implement the lookup inline (`/api/auth/me` uses `getUserFromRequest`).
- **Google OAuth `state` (#76, login CSRF):** `GET /api/auth/google` sends a random `state` (`src/lib/oauth-state.ts#createOAuthState`) and pins it in the httpOnly `oauth_state` cookie (10 min, path `/api/auth/callback/google`, `sameSite: lax` so Google's top-level redirect carries it). The callback checks `oauthStateMatches(cookie, query)` (constant-time) **first** — before touching Google or the DB — and on mismatch/missing redirects to `/login?error=invalid_state`; it clears the cookie on every exit (single use).
- **Inactive accounts (#75):** password login → 403 `{ reason: "inactive" }` (checked *after* the password, so status isn't revealed without it); Google callback → `/login?error=inactive`. A signed cookie for a dead account → server pages redirect to **`SESSION_ENDED_PATH`** (`/login?error=session_ended`, `src/lib/auth.ts`) — **every server-side "not signed in" redirect must use it, never bare `/login`** (the proxy bounces a signed cookie off bare `/login` → loop). `proxy.ts` lets it through and clears the dead `session` cookie; any other `/login?error=…` also passes (the message isn't bounced away). Impersonating a deactivated account → 409.

## Roles & landing
- Four roles: **Admin / Instructor / TA / Student**, many-to-many (`user_roles`); **Admin is a superset**. Priority Admin > Instructor > TA > Student.
- `src/lib/roles.ts` (pure, unit-tested) maps a role to its sidebar menu, default landing route, and assignable roles; `resolveActiveRole(roles, requested?)` picks the active role. Landing: Admin → `/users`, Instructor/TA → `/students`; a Student → the first switched-on item of their menu for the active course, in sidebar order (Syllabus → Teaching Materials → Assignments → Quizzes → Graded Quizzes → Scorebook — the Scorebook is on with Programming or Graded Quizzes, #146; all on = Syllabus), via `courses/features.ts#landingFor(role, features)` — every Feature off → `/dashboard` shows "รายวิชานี้ยังไม่เปิดใช้งานส่วนใด"; no active course → `/assignments` (pick-course) (#127). TA's teaching menu has **no ตรวจงาน** — review is Admin/Instructor only (#70; menu fix #78). `/dashboard` redirects to the active role's landing (`landingFor`); the navbar role switch goes through `/dashboard`, and the course switcher does too when the current section is off in the course picked.
- `src/lib/breadcrumbs.ts` (pure, unit-tested) derives Thai-labelled crumbs from the pathname. **A course path (#154)** shows no `courses` / year / semester crumb — one crumb, the course code, linking to `courseHome` (passed in by `AppShell` = the URL Course's `features.ts#courseHomePath(role, course)` — the role's first switched-on course page, normally the Syllabus; null → text); a crumb after it links only when its path is in `COURSE_PAGES` (`[x]` = any segment — a test keeps it equal to the course tree's `page.tsx` files; add a new course page there), otherwise `href: null` = text. Non-course paths are unchanged. **Labels inside a Course (#156)** come from the `COURSE_PAGES` pattern the path matches, no DB read — `PLACEHOLDER_LABELS` (`[week]` → สัปดาห์ 3, `[no]` → ข้อ 2, `[round]` → `QUIZ_ROUND_LABEL`), a section's `new` → สร้างโจทย์ / นำเข้าแบบทดสอบ(ย่อย), course-only edit / submissions / projector → แก้ไข / การส่งงาน / หน้าฉายรหัส; any other placeholder is an id (Quiz, Graded Quiz, user) and shows as it is unless the page names it. **Id names (#151):** a page renders `<CrumbLabels names={{ "[gid]": quiz.title }} />` (`components/shell/CrumbNames.tsx` — shell context `CrumbNamesProvider`, keyed by placeholder so equal ids can't collide) from its own data, after its own access check — the breadcrumb reads no DB; done on the Quiz pages (`[qid]`, `[qid]/[round]`) and the Graded Quiz pages (`[gid]`, grading, report, `students/[userId]` — the Student's `fullName` only when enrolled in this Course; the projector covers the shell). Crumbs truncate at 240px with the full label as `title`.

## Data layer (Postgres, raw `pg` + SQL)

### Schema (tables)
`schema.sql` defines all tables. **After any change, re-run `db:setup` against the dev DB.**

Core: `users`, `roles`, `user_roles`, `user_logs`.

Course domain — **natural composite PKs, no surrogate `id`:**
- `courses` — PK `(code, year, semester)`. `year` is Thai Buddhist year (e.g. 2567). `semester` ∈ {1,2} — new Courses only (#153; `term.ts#SEMESTERS`, stored rows untouched). **`language TEXT NOT NULL DEFAULT 'python'`** — the course's programming language (#63); problems inherit it. **`disabled_features TEXT[] NOT NULL DEFAULT '{}'`** — the switched-off **Course Features** (#123; empty = all on). **`graded_quiz_scale_to NUMERIC(6,2) DEFAULT 10`, `graded_quiz_drop_lowest INTEGER DEFAULT 0`** — the Graded Quiz Category Score setting (#146).
- `course_instructors` — PK `(course_code, course_year, course_semester, user_id)`.
- `enrollments` — PK `(course_code, course_year, course_semester, user_id)`. Fields: `study_group`, `program` (the cohort year column was dropped — `migrate-028-drop-enrollment-year.sql`). No surrogate `id`.

Problems domain — **surrogate `id` + composite FK to courses:**
- `weeks` — `id SERIAL` PK, FK `(course_code, course_year, course_semester)` → courses, `UNIQUE (course_code, course_year, course_semester, week_no)`. New courses seed `DEFAULT_WEEKS`=6 (growable to `MAX_WEEKS`=16). **`is_released BOOLEAN DEFAULT FALSE`** — controls student visibility (Week Release Toggle feature).
- `problems` — `id SERIAL` PK, FK `(course_code, course_year, course_semester)` → courses, FK `week_id` → weeks, `problem_no INTEGER` (per-week sequential, auto-assigned), `UNIQUE (week_id, problem_no)`. Fields: `title`, `description`, `input_spec`, `output_spec`, `score`, `due_at`, `close_at`, `language`, **`reference_solution TEXT NOT NULL DEFAULT ''`** (staff-only; never in student-reachable projections), `problem_type TEXT DEFAULT 'io'`, `function_name TEXT DEFAULT ''`, `starter_code TEXT DEFAULT ''`, `unit_test_code TEXT DEFAULT ''` (unit-mode pytest-style block), `blacklist TEXT[] DEFAULT '{}'`, `whitelist TEXT[] DEFAULT '{}'`.
- `test_cases` — `id SERIAL` PK, FK `problem_id`. Fields: `input`, `expected_output`, `is_hidden`, `score INTEGER DEFAULT 10`, `sort_order`.
- `submissions` — `id SERIAL` PK, FK `problem_id`, FK `user_id`, FK `(course_code, course_year, course_semester)` → courses. Fields: `code`, `language`, `points_earned`, `points_max`, `is_late`, `results jsonb`, `reviewed_at`, `reviewed_by`, `manual_score`.

Quizzes domain (ADR 0011) — **surrogate `id` + composite FK to courses**, no scores in Gradebook:
- `quizzes` — `id SERIAL`, course FK, `week_id` (nullable, `ON DELETE SET NULL`), `title`, `description`, `dont_know_enabled`.
- `quiz_questions` — FK `quiz_id`, `sort_order`, `topic`, `prompt`, `code`, `choices JSONB` (`[{letter,text}]`), `correct_letter`, `feedback`. **The key + feedback never reach a Student except through `result-view.ts#quizResultFor`.**
- `quiz_windows` — PK `(quiz_id, round, group_key)`; `round ∈ {pre,post}`; `group_key ''` = no Group; `opens_at` / `closes_at` nullable.
- `quiz_attempts` — `UNIQUE (quiz_id, round, user_id)`; `answers JSONB` (`{questionId: letter | "dont-know"}`), `submitted_at` (null until the Student submits — closed window = submitted on read).

Teaching Materials (ADR 0012):
- `teaching_materials` — `id SERIAL` (Phase 2 attachment anchor; never in a URL), course FK, `week_no` (1–20, a **Teaching Plan** week number — no FK to `weeks` or plan entries), `kind ∈ {slides,handout,lab}`, `body`, `is_published` (default false), `UNIQUE (course, week_no, kind)`.
- `material_attachments` (ADR 0013) — `id SERIAL`, `material_id` → `teaching_materials` `ON DELETE CASCADE`, `name` (`UNIQUE (material_id, name)`), `content_type`, `size_bytes`, `sha256` (indexed; the bytes' file name on disk — never sent to a client), `uploaded_at`, `uploaded_by`.

### Key types (`src/lib/courses/types.ts`)
```typescript
export interface CourseKey {
  code: string
  year: number
  semester: number
}

export interface CourseRecord extends CourseKey {
  nameTh: string
  nameEn: string
  program: string | null
  createdAt: string
}
```

### Slug helpers (`src/lib/courses/slug.ts`)
```typescript
buildCoursePath(key: CourseKey): string          // → "/courses/01076105/2567/1"
courseSlugString(key: CourseKey): string         // → "01076105/2567/1"  (for fetch URLs)
parseCourseSlug(code, year, semester): CourseKey | null
```

### DB singleton
`src/lib/db.ts` — lazy singleton `pg` Pool via `getDb()`. **Test seam:** `setTestDb(pool)` injects a pg-mem pool; `setTestDb(null)` resets. **`withTransaction(fn)`** runs `fn(tx)` inside one DB transaction — checks out a single connection so `BEGIN`/`COMMIT`/`ROLLBACK` apply to the same client (a pooled `query` could otherwise span connections); rolls back + rethrows on error. Used by the duplicate route for atomicity; the pg-mem adapter exposes `connect()`, so it is exercised in tests.

### Repositories
- `src/lib/users/repository.ts` — `createUser`, `findUserByEmail`, `getUserById`, `getUserWithRoles` *(includes `nickname`)*, `listUsers`, `updateUser`, `deleteUser`, `setUserActive`, `assignRole`, `setUserRoles`, `countUsersWithRole`, **`updateProfile(db, userId, { nickname?, picture? })`** *(profile self-update, no admin gate)*.
- `src/lib/courses/repository.ts` — `createCourse(db, { code, year, semester, nameTh, nameEn, program? })`, `getCourseByKey(db, key: CourseKey)`, `updateCourse(db, key, data)`, `deleteCourse(db, key)`, `listCoursesForUser(db, userId, roles)` (**entitlement: Admin all; others: `course_instructors` UNION `enrollments`**), `assignInstructor(db, key: CourseKey, userId)`, `setCourseInstructors(db, key, userIds)`, `listCourseInstructors(db, key)`, `searchStaffCandidates(db, key, query)`.
- `src/lib/courses/duplicate.ts` — `duplicateCourseOffering(db, source: CourseKey, target: { year, semester }, actorId)` → `{ ok: true, course } | { ok: false, reason: "target-exists" | "same-as-source" }`. Orchestrates the whole-offering copy (course + instructors + weeks + problems + reference solutions + test cases + quizzes + Graded Quizzes (one Version each) + the Category Score settings + Syllabus + Teaching Materials + their Attachment rows + Labs (current Version as Version 1)); guards `same-as-source` and `target-exists` **before any write**; throws only if the source is missing (an invariant — the route authorizes it first). Wrapped in `withTransaction` by its route.
- `src/lib/enrollments/repository.ts` — `createEnrollment(db, { courseCode, courseYear, courseSemester, userId, ... })`, `findEnrollment(db, key, userId)`, `getEnrollmentByUser(db, key, userId)`, `listEnrollments(db, key, opts)`, `listAllEnrollments(db, key)`, `listGroups(db, key)`, `updateEnrollment(db, key, userId, data)`, `deleteEnrollment(db, key, userId)`.
- `src/lib/weeks/repository.ts` — `seedWeeks(db, key: CourseKey)`, `listWeeks(db, key, opts?)` (`releasedOnly?: boolean`), `getWeekByNo(db, key, weekNo)`, **`getWeekForCourse(db, key, weekId)`** (course-scoped read → null unless the Week belongs to `key`; scopes mutate-by-id handlers like week PUT), `updateWeekTopic(db, weekId, topic)`, `setWeekReleased(db, weekId, isReleased)`, `addWeek(db, key)`, `createWeek(db, key, { weekNo, topic, isReleased })` (explicit insert — used by duplication to mirror a source week; `seedWeeks`/`addWeek` only create empty-topic weeks), `weekHasProblems(db, weekId)`, `deleteWeek(db, weekId)`.
- `src/lib/problems/repository.ts` — `createProblem(db, { courseCode, courseYear, courseSemester, weekId, title, ..., referenceSolution? })` (auto-assigns `problem_no`; **throws** if `weekId` isn't a Week of that course — #88), `getProblemById(db, id)` (includes `testCases[]`; **no** `reference_solution`), **`getProblemForCourse(db, key, id)`** (course-scoped read → null unless the Problem belongs to `key`; folds the CourseKey ownership check into the query — staff handlers use this instead of `getProblemById` + a hand-written comparison), `getProblemByWeekAndNo(db, key, weekId, problemNo)` (course-scoped — a Week id alone doesn't prove the problem is this course's, #88), `listProblems(db, key, { weekId?, releasedOnly? })` (includes `pointsMax`, `weekNo`, `problemNo`; `releasedOnly` hides unreleased Weeks — set for non-staff, #74), `updateProblem(db, id, { ..., referenceSolution? })`, `deleteProblem`, `setTestCases`, **`getReferenceSolution(db, problemId): Promise<string>`** (raw read, auth-free — only for trusted server-side orchestration already authorized, e.g. course duplication), **`getReferenceSolutionForStaff(db, { problemId, course, user }): Promise<ReferenceSolutionResult>`** (`{ ok: true; solution } | { ok: false; reason: "forbidden" }` — the gate rides the read via `resolveCourseAccess(...).manager` and only returns a problem that belongs to `course` (#73); request/page paths read through this wrapper, while the raw `getReferenceSolution` remains for trusted server-side callers).
- `src/lib/submissions/repository.ts` — `createSubmission(db, { problemId, userId, courseCode, courseYear, courseSemester, ... })`, `listSubmissions`, `countSubmitted(db, problemId, key: CourseKey)`, `countPending`, `getSubmission`, **`reviewSubmission(db, { id, problemId }, { manualScore, reviewedBy })`** (write scoped to the problem — `WHERE id AND problem_id`, null on mismatch; the `[sid]` PUT resolves the problem via `getProblemForCourse`, so a sid from another problem/course 404s — #72), `listSubmissionsForProblem(db, problemId)`, `getLastSubmission`, `listPendingSubmissions(db, key: CourseKey)` (no route caller since #70), `getProblemIdsWithSubmissions(db, key: CourseKey)` → `number[]`.
- `src/lib/gradebook/repository.ts` — `getGradebook(db, key: CourseKey)` → `{ problems: GradebookProblem[], students: GradebookStudent[] }` where `student.scores[problemId]` = `COALESCE(manual_score, points_earned)`.
- `src/lib/assignments/repository.ts` — `getStudentAssignments(db, key: CourseKey, userId, { releasedOnly? })` → `AssignmentItem[]` (route sets `releasedOnly` for non-staff, #74).
- `src/lib/syllabus/repository.ts` — `getSyllabus(db, key)` (one never written reads as `EMPTY_SYLLABUS`), `saveSyllabus(db, key, draft, actorId)` (whole replacement — delete + insert of the main row, Teaching Plan and Assessment Components; run inside one transaction), `copySyllabus(db, source, target, actorId)` (course duplication — no-op when the source has none). Staff are read by `syllabus/staff.ts#listSyllabusStaff`, never stored.
- `src/lib/scorebook/summary.ts` — `deriveScorebookSummary(weekItems: AssignmentItem[])` → `{ earned, max, percent, solvedCount, totalCount }` (pure, no DB/React). Guards 0/0 → 0% (no NaN). Used by `ScoreList` banner and total row.

## API Route Layer

### Structure
All course-scoped API routes live under `/api/courses/[code]/[year]/[semester]/`:

```
GET/POST   /api/courses                                       → list / create course
GET/PUT/DELETE /api/courses/[code]/[year]/[semester]          → single course
POST       /api/courses/[code]/[year]/[semester]/duplicate     (manage:true — copies whole offering to a new year/semester)
GET/PUT    /api/courses/[code]/[year]/[semester]/instructors  (+ /candidates)
GET/POST   /api/courses/[code]/[year]/[semester]/weeks
PUT/DELETE /api/courses/[code]/[year]/[semester]/weeks/[wid]
GET/POST   /api/courses/[code]/[year]/[semester]/problems
GET/PUT/DELETE /api/courses/[code]/[year]/[semester]/problems/[pid]
POST       /api/courses/[code]/[year]/[semester]/problems/run-reference  (manage:true)
POST       /api/courses/[code]/[year]/[semester]/problems/generate        (manage:true)
GET        /api/courses/[code]/[year]/[semester]/problems/[pid]/submissions
GET/PUT    /api/courses/[code]/[year]/[semester]/problems/[pid]/submissions/[sid]
GET/POST   /api/courses/[code]/[year]/[semester]/students
PUT/DELETE /api/courses/[code]/[year]/[semester]/students/[userId]
POST       /api/courses/[code]/[year]/[semester]/students/import
GET        /api/courses/[code]/[year]/[semester]/students/export
GET        /api/courses/[code]/[year]/[semester]/gradebook
GET        /api/courses/[code]/[year]/[semester]/assignments
GET/POST   /api/courses/[code]/[year]/[semester]/quizzes                        (GET: staff all + locked / Student visible only; POST import, manage)
POST       /api/courses/[code]/[year]/[semester]/quizzes/preview                (manage — parse JSON, no write)
GET/PUT/DELETE /api/courses/[code]/[year]/[semester]/quizzes/[qid]              (PUT re-import → 409 once locked)
GET/PUT    /api/courses/[code]/[year]/[semester]/quizzes/[qid]/windows          (GET staff, PUT manage)
GET/PUT    /api/courses/[code]/[year]/[semester]/quizzes/[qid]/[round]/attempt  (Student only)
POST       /api/courses/[code]/[year]/[semester]/quizzes/[qid]/[round]/attempt/submit  (Student only)
GET        /api/courses/[code]/[year]/[semester]/quizzes/[qid]/report           (staff; ?group=)
GET        /api/courses/[code]/[year]/[semester]/quizzes/[qid]/report/export    (staff; .xlsx)
GET        /api/courses/[code]/[year]/[semester]/quizzes/[qid]/attempts/[userId] (staff; one Student's answers + key)
GET/PUT    /api/courses/[code]/[year]/[semester]/syllabus                       (GET anyone linked; PUT manage — whole replacement)
GET        /api/courses/[code]/[year]/[semester]/materials                      (anyone linked; { weeks, unplanned } shaped by materialsOutlineFor)
GET/PUT/DELETE /api/courses/[code]/[year]/[semester]/materials/[week]/[kind]    (GET anyone linked — Student 404 unless canSeeMaterial; PUT manage, creates on first save; DELETE manage)
POST       /api/courses/[code]/[year]/[semester]/materials/[week]/[kind]/move   (manage; { weekNo }; 409 target taken, 400 out of range)
PUT        /api/courses/[code]/[year]/[semester]/materials/[week]/[kind]/publish (manage; { published: boolean })
POST       /api/courses/[code]/[year]/[semester]/materials/[week]/[kind]/attachments (manage; multipart file [+ replace=true] → 201 new / 200 replaced { attachment, replaced })
GET/DELETE /api/courses/[code]/[year]/[semester]/materials/attachments/[aid]       (GET anyone linked — Student 404 unless canSeeMaterial; DELETE manage)
GET/PUT    /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/windows   (GET staff, PUT manage — Sitting Windows + time per person; opening one 409 unless verify passed / not-needed, 409 `toolchain-changed` on another compiler / Valgrind — #179)
POST       /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/verify    (manage — verify the current Version again; 409 `verifying` while another holds it — #180)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/reverify        (manage — the re-verify banner, DB only — #180)
GET/POST   /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempt   (Student only; POST { code } starts)
PUT        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempt/answers/[qid] (Student only; autosave)
POST       /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempt/submit (Student only)
POST       /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempt/events (Student only; paste_blocked / visibility)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/live      (staff; polled — counts, codes, lockouts)
POST       /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/lockouts/[userId]/clear (manage; unlock)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/results   (staff; every Student's scores, before release too)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/report    (staff; ?group= — overview, per question — #145)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/report/export (staff; .xlsx รายคน / รายข้อ)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/results/[userId] (staff; one Student's full result)
GET/PUT    /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/release   (GET staff → { releasedAt, warnings }; PUT manage { released })
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/grading   (staff incl. TA; short questions + remaining)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/grading/[qid] (staff; review queue, ?names=1 for names)
PUT        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempts/[aid]/scores/[qid] (staff; review a short answer — or, manage, override an auto one `{ points, reason }` — #144)
GET        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/students/[userId] (staff; one Student's attempts, events, Make-up)
POST       /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempts/[aid]/extend (manage; { minutes })
POST       /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/attempts/[aid]/void (manage; { reason })
PUT        /api/courses/[code]/[year]/[semester]/graded-quizzes/[gid]/makeups/[userId] (manage; { opensAt, closesAt, reason } — 409 with a counted attempt, 409 `toolchain-changed` — #179)
POST       /api/courses/[code]/[year]/[semester]/labs/[lid]/versions            (manage; multipart file — the next Lab Version, current once its Fixtures pass → regrade)
GET/PUT    /api/courses/[code]/[year]/[semester]/labs/[lid]/windows             (manage — Lab Windows per Group; opening 409 unless Fixtures passed)
POST       /api/courses/[code]/[year]/[semester]/labs/[lid]/submit              (Student; multipart, one field per pack file)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/submissions         (Student; their Lab page, polled)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/submissions/[sid]   (owner or manager; Lab Student View)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/submissions/[sid]/source/[file] (owner or manager; text/plain + nosniff)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/review              (manager — the class table; TA 403, Student 404)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/review/[userId]     (manager — one Student's review page; ?sid=)
PUT        /api/courses/[code]/[year]/[semester]/labs/[lid]/submissions/[sid]/manual-scores (manager; { scores, comment? })
POST       /api/courses/[code]/[year]/[semester]/labs/[lid]/submissions/[sid]/manual-scores/reuse (manager; ใช้คะแนนเดิม)
POST       /api/courses/[code]/[year]/[semester]/labs/[lid]/manual-scores/bulk  (manager; { submissionIds } — full manual points)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/submissions/[sid]/logs/[log] (manager; one step's log as text)
GET/PUT    /api/courses/[code]/[year]/[semester]/labs/[lid]/release             (manager; GET { releasedAt, warnings }, PUT { released })
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/results.csv         (manager; one Lab's results)
GET        /api/courses/[code]/[year]/[semester]/labs/[lid]/extensions          (manager; Lab Extensions + roster)
PUT/DELETE /api/courses/[code]/[year]/[semester]/labs/[lid]/extensions/[userId] (manager; { opensAt, dueAt?, closesAt, reason } — 409 opening on unpassed Fixtures)
```

Non-course-scoped (auth via `getUserFromRequest`, not admin-gated):
```
GET/PUT    /api/profile                → current user's profile (nickname, picture)
PUT        /api/profile/password       → change password (email/password accounts only)
```

### `courseRoute` wrapper (`src/lib/courses/route.ts`)
Every course-scoped handler is wrapped with `courseRoute({ staff?, mutate?, manage? }, handler)`. It resolves `{ code, year, semester }` from `context.params`, calls `authorizeCourse`, and either returns an error response or calls the handler with `(req, auth, params)`.

```typescript
// CourseAuth (ok path):
{ ok: true; user: UserWithRoles; course: CourseRecord; staff: boolean; manager: boolean }

// handler accesses:
const { user, course, staff } = auth   // staff/manager = rights in THIS course (#74)
// course.code, course.year, course.semester — no courseId number anymore
```

### `authorizeCourse` (`src/lib/courses/authorize.ts`)
Takes `{ code, year, semester }` slug params, resolves course via `getCourseByKey` (404), then rights via `resolveCourseAccess` (403 not linked). Returns 401/404/403 or `{ ok: true, user, course, staff, manager }` — **`staff`/`manager` are rights in this course** (staffing it via `course_instructors`, Admin excepted — #74); `staff` option needs `staff`, `mutate`/`manage` need `manager`. Handlers branch on `auth.staff`, **never on `auth.user.roles`** (a TA of course A enrolled in B is a student in B).

## Client Component Props
Client components that make API calls receive `courseSlug: string` (e.g. `"01076105/2567/1"`) and/or `coursePath: string` (e.g. `"/courses/01076105/2567/1"`). **Never pass `courseId: number`** — courses have no surrogate id.

| Component | Props |
|-----------|-------|
| `ProblemsTable` | `courseSlug`, `coursePath`, `canManage`, `showStats` |
| `ProblemEditor` | `courseSlug`, `coursePath`, `courseLanguage`, `aiKey` (an `AiKeyBadge` or null), `weeks`, `mode`, `initialWeekId?`, `referenceSolution?`, `problem?` |
| `GradebookTable` | `courseSlug` |
| `AssignmentsList` | `courseSlug`, `coursePath`, `initialWeek` |
| `ScoreList` | `courseSlug`, `coursePath`, `initialWeek` |
| `ReviewWorkbench` | `problems: ProblemListItem[]`, `courseSlug` |
| `RosterTable` | `courseSlug`, `coursePath`, `canMutate` |
| `StudentFormDialog` | `courseSlug` |
| `RosterImportDialog` | `courseSlug` |
| `SubmissionsTable` | `courseSlug`, `problemId`, `pointsMax` |
| `CourseDuplicateDialog` | `source: CourseValue`, `onClose`, `onSaved` (collects only target year/semester; source key from the clicked row) |

Problem links use `weekNo` + `problemNo` (not surrogate `id`): `${coursePath}/problems/${p.weekNo}/${p.problemNo}`.

## Course roster & management (ADR 0001)
- **Domain (see `CONTEXT.md`):** a roster student is a User with the Student role linked to a Course via an Enrollment; course-local fields (group/program/year) live on the enrollment, identity (sid/`id_code`, prefix, name) on the user.
- **Term (ภาคการศึกษา, #152)** — `src/lib/courses/term.ts` (pure, client-safe) is the one rule: `formatTerm(course)` writes it semester first, `2/2569` (switcher, course table, duplicate dialog, every page subtitle — never `{year}/{semester}` by hand); `SEMESTERS` = [1, 2] (#153 — the course form and duplicate dialog offer `semesterOptions(stored?)` = these, plus a stored Course's older semester), `nextTerm` = what the duplicate dialog suggests (1 → 2 of the year, 2 → 1 of the next); `newestTermFirst` = newest Term first (year, semester descending), then code — `listCoursesForUser` / `listCourses` sort with it, so every list of Courses inherits it; `isEarlierTerm(course, reachable)` = **Earlier Term / ภาคเก่า** (#155) — another Course the viewer can reach (the switcher's list) has the same code in a later Term (no system-wide current Term). The navbar switcher button reads `code · 2/2569 · name` (the name hidden below `md`); an Earlier Term's Term is amber + "ภาคเก่า", on the button and on its dropdown entry.
- **Access helpers** (`src/lib/courses/access.ts`, pure): `resolveActiveCourse(courses, slug?)` — matches on `"code/year/semester"` slug string; `canManageCourses(roles)` (Admin/Instructor); `isTeachingStaff(roles)`. These are role-only — course-scoped rights come from `resolveCourseAccess` (`src/lib/courses/course-access.ts`).
- **Route gating:** `authorizeCourse` in `src/lib/courses/authorize.ts` — 401 / 404 / 403-not-entitled / 403-non-staff (staff) / 403-non-manager (mutate, manage — TA is read-only), all scoped to this course. Every `/api/courses*` route uses it via `courseRoute`.
- **Enroll service:** `src/lib/enrollments/enroll.ts#enrollStudent` — the usual way a Student account is created (User Management is for staff + exceptions). Finds the User by **Student ID** (`users.id_code` — unique when set, stored trimmed, blank = NULL; partial unique index `users_id_code_unique`; `migrate-027-unique-student-id.sql` and `setup-db` stop with the list of shared IDs instead of merging; User Management create / edit / xlsx import 409 `errors.idCode`) or creates one. An existing User keeps their stored name; a differing first/last name (spaces collapsed, Title ignored — `enrollments/name-mismatch.ts#nameMismatch`) comes back as `nameMismatch { stored, given }` — the add + import responses carry it and the dialogs show it, never applied. Roster edit changes the one User name for every Course: the roster list carries `otherCourses` (`countOtherEnrollments`) so the edit dialog says so, and `enrollment.update` logs `ชื่อ: old → new`.
- **Pure modules:** `enrollments/validation.ts`, `enrollments/import.ts`, `enrollments/export.ts`, `courses/validation.ts` — `validateCourseInput` (validates `code`, `year`, `semester`, `nameTh`, `nameEn`) built on `validateCourseOffering(year, semester)` (shared year พ.ศ. 2500–2700 + semester 1 or 2 check via `term.ts#isSemester` (#153), reused by the duplicate route for its target key; course edit never re-validates the key — `validateCourseInput(input, { isNew: false })` — so a stored semester-3 Course stays editable).
- **UI:** `src/components/courses/` and `src/components/students/`.

## Problems & grading
- **Weeks:** `GET /api/courses/[code]/[year]/[semester]/weeks` (list — non-staff of the course receive only `is_released=true` weeks); `POST` (Instructor appends); `PUT …/weeks/[wid]` (edit topic and/or toggle `isReleased`); `DELETE …/weeks/[wid]` (last only, no problems, keep ≥1). `WeekBar` component renders a `grid-cols-6` of week cards; when `canManage`, each card shows a lock/unlock icon to toggle release state.
- **Week release gate:** problem page checks `canSeeWeek(access, week)` on the Week before looking up the Problem; if non-staff + hidden → renders "ยังไม่เปิดรับ" notice (not 404). Staff always see the problem. **Enforced by the API too (#74):** for non-staff, the problems list and assignments filter `releasedOnly`, problem `GET …/problems/[pid]` 404s, and `POST /api/grade` 404s (run and submit — same body as an unknown id, #80). **Single-problem gate (#82)** — `src/lib/problems/problem-access.ts`: `canSeeWeek(access, week)` (`staff || isReleased`) is the one place the rule is written; `resolveProblemVisibility(db, user, problemId)` → `visible { problem, week, access }` / `not-found` (unknown id, not linked, **or** non-staff + unreleased Week — one kind on purpose, so no caller can tell them apart) for callers holding only an id (`/api/grade`, legacy redirectors). The problem page and `[pid]` GET already have access, so they call `canSeeWeek` directly. Don't hand-write `isReleased` checks for a single problem.
- **Problems (Instructor):** `GET/POST /api/courses/.../problems` (GET enriches each problem with class-wide `enrolledCount`/`submittedCount`/`pendingCount` **for course staff only** — non-staff get the plain list, #77; `ProblemsTable` shows those columns via `showStats`); `GET/PUT/DELETE …/problems/[pid]`. `ProblemEditor` handles create/edit with live test-case management — the Test Cases card shows "นักศึกษาเห็น N / M ชุด" and a ซ่อนทั้งหมด / แสดงทั้งหมด toggle (`problems/hidden-cases.ts` — `visibleCaseCount`, `setAllHidden`); new cases start visible. `validateProblemInput`: title required, weekId required, ≥1 test case (io), score ≥ 0, `close_at` ≥ `due_at`. **Problem Draft (#83):** both POST and PUT go through `buildProblemDraft(body, { language, existing? })` (`src/lib/problems/draft.ts`, pure) → `{ ok, draft } | { ok: false, errors }` — the body is merged over defaults (POST) or over the **stored Problem** (PUT: an omitted **or null** field keeps its value — `problemType`, Test Cases, deadlines included; only a deadline is cleared, by an explicit `null`), the *merged* Problem is validated and is exactly what gets written (text trimmed, `language` = course, `score` = `problemMaxScore`, unit ⇒ `testCases = []`, `referenceSolution` only when sent, a Problem keeps its Week on edit). A wrong-typed body field is a 400, never a 500. POST 400s (`errors.weekId`) unless `getWeekForCourse(auth.course, weekId)` finds the Week — the single-column `week_id` FK accepts any course's Week (#88). PUT 404s before validating. Course duplication shares its `toTestCaseInput` mapper. Never validate the raw body in a route.
- **Student view** (`/courses/.../problems/[week]/[no]`): loaded via `getWeekByNo` + `getProblemByWeekAndNo`.
- **Problem Type capabilities (#86)** — `src/lib/problems/problem-type.ts`: `isProblemTypeAllowed(type, language)` (io everywhere, unit only where the language supports the harness) and `canGenerateTests(type, language)` (AI language + allowed type). The one rule for "what may this type do in this course" — `validateProblemInput`, the `generate` route and `ProblemEditor` (to hide controls) all ask it; one type × language matrix test covers it. Don't branch on `supportsUnitTests`/`supportsAiGeneration` directly for authoring decisions. Max score always goes through `problemMaxScore` (the submissions page no longer has its own formula).
- **Code editor** (`src/components/editor/CodeEditor.tsx`): uses `@uiw/react-codemirror`, dynamically imported with `ssr: false`; grammar picked per language via `language-support.ts#editorExtension` — a keyed `GRAMMARS` map (`@codemirror/lang-python` / `@codemirror/lang-cpp` for C); `language-support.test.ts` fails if a registry language has no grammar. Dark theme, line numbers, `editable={!isClosed}`. Comment-style placeholders (`SolutionEditor`, ProblemEditor starter code) use the registry's `commentLine(lang, text)` — `#` for Python, `//` for C (#68).
- **Reference solution:** `ProblemEditor` has a `SolutionEditor` (`src/components/editor/SolutionEditor.tsx`) CodeMirror widget for the reference solution. "รันเฉลย" button POSTs to `run-reference` with `{ code, inputs[] }` → `{ outputs: [{ stdout, stderr, ok }] }` (unit mode: `{ code, problemType: "unit", unitTestCode }` → `{ report: UnitCheckReport }`, #170). **Same pass rule as grading (#85):** the route calls `verifyReferenceSolution(draft, course.language, getCodeRunner())` (`src/lib/grading`) — the draft inputs run through the grading `CodeRunner`, and `ok` = `!result.errored` (the runner sets `TestResult.errored` on compile failure / non-zero exit / signal / runner failure — a stderr warning alone is still ok, as in grading); a compile failure (one synthetic id-0 result) marks every case 🔴. The editor shows ✅ when ok and trimmed stdout = expected, ⚠️ when ok but different, 🔴 when not ok. Unit mode in a course without the harness → 400 (`isProblemTypeAllowed`). Per-case result badges: ✅ match / ⚠️ mismatch (+ "ใช้ค่านี้") / 🔴 error. **Security:** `reference_solution` is in `schema.sql` but **never** in `PROBLEM_COLS`, `ProblemRecord`, or `ProblemDetail`; only `getReferenceSolution(db, problemId)` (raw) and the gated `getReferenceSolutionForStaff` (course-scoped `SELECT … WHERE id AND course`) read the column, and request/page paths reach it solely via the gated `getReferenceSolutionForStaff(db, { problemId, course, user })` (edit page); the raw read is used only by trusted server-side orchestration (duplication). Note: `run-reference` does **not** read the stored solution — it runs `code` supplied in the request body.
- **AI generation:** `src/lib/llm/index.ts` exports `generateTestPlan(problem, { apiKey, model }) → IoTestPlan | UnitTestPlan` (reads no env — the caller picks the key), `LlmNotConfiguredError`, `AnthropicError` (status + Anthropic's message) and `verifyAnthropicKey(key)` → ok / rejected (401/403) / unreachable (`GET /v1/models`, free). `problemType?: 'io' | 'unit'` in the problem param selects prompt + return shape: io → `{ solution, inputs[] }`; unit → `{ solution, unitTestCode }`. **Which key (#173):** `llm/ai-key.ts` (pure) is the one rule — `resolveAiKey({ stored, secret, systemKey, model, impersonating })` (`impersonating` required — true never yields personal, #174) → `{ source: personal|system|none, apiKey, last4, model }`: the user's **Personal AI Key** when it decrypts, else the **System AI Key** (`aiKeyConfig()` — `ANTHROPIC_API_KEY || LLM_API_KEY`; model `LLM_MODEL`, default `claude-haiku-5-5` = `models.ts#DEFAULT_AI_MODEL`). The generate route and the problem new/edit pages both resolve it through `llm/resolve-for-user.ts#resolveAiKeyForUser(db, userId, impersonating)` for the requesting user (never a co-teacher's); the pages pass ProblemEditor `aiKey` = `ai-key-badge.ts#aiKeyBadgeOf` (`{ source, last4 }`, never the key; client-safe) → a dot beside "สร้างด้วย AI": green = Personal AI Key, grey = System AI Key, `title`/`aria-label` from `aiKeyBadgeLabel` ("ใช้ key ส่วนตัว (…abcd)" / "ใช้ key ของระบบ"); `aiKey` null = no key → the button is hidden from the start (#175); a Personal AI Key Anthropic refuses → 502 `{ reason: "personal-key", error }` naming why (ไม่รับ key / เครดิตหมด / เกินโควตา) — **never retried on the System AI Key**; ProblemEditor shows that error. `POST .../problems/generate` (`manage:true`) accepts `{ problemId, problemType? }` (edit mode — request `problemType` overrides the stored value) OR `{ title, description, inputSpec?, outputSpec?, problemType? }` (create mode). **Returns 400 when `canGenerateTests(problemType, course.language)` is false** (e.g. any C course — the prompts are Python-only, #86), and 400 on a malformed `problemType` (`isProblemType` — never silently io, which would override a stored unit type); 503 when no key. "สร้างด้วย AI" button in ProblemEditor hides after 503; on io success replaces all test cases + fills refSolution; on unit success fills `unitTestCode` + refSolution.
- **Grading module** (`src/lib/grading/index.ts`): `gradeSubmission(problem, code, mode, runner?) → GradeResult` is the **deep module** that owns grading a Submission — Code Policy → io/unit dispatch → per-Test-Case scoring → the single `pointsMax` computation. It knows nothing about auth, deadlines, enrollment, or persistence. The **`CodeRunner`** interface (`runTestCases` / `runUnitTestBlock`) is the Piston seam; `pistonRunner` is the default real adapter, and grading tests inject a **fake runner** (no network, no module mocking). `gradeSubmission` / `verifyReferenceSolution` default their `runner` to `getCodeRunner()`; route tests inject a fake one with `setTestRunner(runner)` / `setTestRunner(null)` (like `setTestDb`) — `run-reference` does, `/api/grade` still mocks `@/lib/piston`. `src/app/api/grade/route.ts` is now a thin orchestrator.
- **Grading** (`POST /api/grade`): the route does auth, course access for **both modes** via `resolveProblemVisibility` (#82) — anything but `visible` (unknown id, not linked, or non-staff + unreleased Week) → the **same 404** so ids can't be probed (#74/#80), deadline (`close_at` → 403 if past), enrollment (submit, non-staff), then calls `gradeSubmission`, then persists the Submission on `mode:submit` (sets `is_late` if past `due_at`), and finally returns the viewer's **Student View** of the result — `gradeResultFor(access, result, problem)` (see below); the stored Submission keeps everything. Grading itself returns full results only. Both modes run **every** Test Case, hidden ones too (a hidden case hides its content from Students — so it can't be handed to an LLM — not from testing; the Student View shows it as pass/fail only); `mode:run` stores no Submission, `mode:submit` does. `gradeSubmission(problem, code, runner?)` takes no mode. Inside `gradeSubmission`: (1) code policy check — violation returns `pointsEarned=0`, no Piston call; (2) dispatch: `problemType='unit'` → `runUnitTestBlock` → a Unit Check (`pointsEarned = unitCheckScore`, `pointsMax = problem.score`, `totalTests`/`passedTests` = Test Items / Passing Run); else → `runTestCases` (per-case scoring = sum of `test_cases.score` for passing cases). Returns `GradeResult = { pointsEarned, pointsMax, totalTests, passedTests, results[], feedback }`.
- **Student View** (`src/lib/problems/student-view.ts`, #84) — the **one module** for every "staff sees raw / student sees redacted" decision; callers pass the viewer's course access (`{ staff }`) and never branch on `staff` to redact. `problemFor(viewer, problem)` — staff: untouched; student: hidden Test Cases + `unitTestCode` dropped (`[pid]` GET). `gradeResultFor(viewer, result, problem)` — staff: untouched; student: scores/feedback/pass-fail kept, a result shows output only for a **visible** io case; the io compile failure (synthetic id 0) keeps its gcc error but no output; a hidden case (#71) or any unknown id is withheld (`hidden: true`, blanked — fails closed); a unit Test Item shows pass/fail and, when failing, only its `unitFailure` (number, assert message, reason, line in the Student's code — rebuilt field by field; never the log, #79/#169). `sampleTestCases(problem)` — the visible cases the problem page shows every viewer. One table-driven suite (`student-view.test.ts`) covers staff/student × io/unit × hidden/visible. Don't redact inline, in grading, or in the Piston adapter.
- **Two-tier deadline (ADR 0002):** `close_at` checked first → 403 if past; `due_at` → sets `is_late` flag. **Submission Window (#87)** — `submissionWindow({ dueAt, closeAt }, now)` → `"open" | "late" | "closed"` (`src/lib/problems/submission-window.ts`, pure; a deadline is past only strictly after it, null never passes) is the one definition; the grade route (close check + `is_late`), the problem page (closed/ส่งช้า banners, editor lock) and `deriveAssignmentStatus` (the "closed" badge in Assignments/Scorebook) ask it, reading `new Date()` **once**; the route's `is_late` is judged at request start, not after grading. Don't compare `dueAt`/`closeAt` to a clock inline to decide whether a Problem takes Submissions. (The gradebook's ADR 0003 status rollup — "any due passed" — is a separate concept in `gradebook/status.ts`.)
- **Code policy** (`src/lib/code-policy/index.ts`)**:** `checkCodePolicy(code, blacklist, whitelist)` → `{ ok, violations }` — whole-word match (boundary only on word-char edges, #67); blacklist = terms that must be absent; whitelist = terms that must be present. Grade route checks before Piston for both run and submit modes.
- **Unit test harness** (`piston.ts#runUnitTestBlock`)**:** runs the Unit Check harness once via Piston and returns a `UnitCheckReport` (see Unit Test Mode, #169). Grading and Reference verification both reach it through `CodeRunner`; Reference verification's unit path is `grading/index.ts#verifyUnitReference(draft, language, runner?)` → the whole `UnitCheckReport` (#170).

## Submission review (ADR 0005)
- **Per-problem submissions:** `GET /api/courses/.../problems/[pid]/submissions` → `{ submissions: SubmissionListItem[] }`; `GET/PUT …/submissions/[sid]`. All three are `manage:true` — Admin/Instructor only (#70; they expose other students' code). PUT validates `manualScore ∈ [0, problem.score]`.
- **Effective score** everywhere = `COALESCE(manual_score, points_earned)`.
- **Bonus stepper:** review UI shows an additive bonus (0 → `pointsMax − auto`); saves `manualScore = auto + bonus`. No schema change needed — `manual_score` absorbs the combined value.
- **UI:** `SubmissionsTable` (per-problem submissions page), `ReviewWorkbench` (grading workbench). The legacy `/review` queue API + `PendingQueue` were removed in #70.

## Gradebook, assignments & scorebook
- **Gradebook** (`…/gradebook`, Instructor/Admin): `GET /api/courses/.../gradebook` → matrix; `GradebookTable` with week-grouped columns, color-coded cells, per-student status dot (ADR 0003). Problem columns headed **"ข้อ N"** (per-week index resetting each week). Excel export labels columns `สัปดาห์ {w} ข้อ {n}`.
- **Assignments** (`…/assignments`, Student): `GET /api/courses/.../assignments` → problem list with last submission data; `AssignmentsList` with WeekBar, 4-state badges, and action buttons.
- **Scorebook** (`…/scorebook`, Student-only): reuses `/assignments` + `/weeks` endpoints — no new API route. `ScoreList` client component: WeekBar (`canManage={false}`) + SVG donut banner (percent, X/Y คะแนน, a/b โจทย์) + score table (ลำดับ/ชื่อโจทย์/สถานะ/คะแนนที่ได้/เต็ม) + total row. Banner and total row both read `deriveScorebookSummary`. Three-state badge: reviewed/pending/ยังไม่ส่ง (collapses `closed` and `not-submitted` into yellow). Page subtitle shows `{idCode} · {firstNameTh} {lastNameTh}` via `getUserById`.

## User Management (Admin only — every `/api/users*` route is Admin-gated via `requireAdmin`)
- `GET /api/users` — search + pagination. `POST /api/users` — create. `GET/PUT/PATCH/DELETE /api/users/[id]`. `PUT /api/users/[id]/roles` — **409 if removes last Admin**. `POST /api/users/import` — bulk xlsx import.
- `src/lib/users/validation.ts` — includes `validateProfileInput({ nickname?, pictureBase64? })` and `validatePasswordChange({ currentPassword, newPassword, confirmPassword })` (pure, testable).
- `src/lib/users/import.ts`, `src/lib/users/name.ts` — pure helpers.
- UI: `src/components/users/`.

## User Profile (all roles — `/api/profile*` routes use `getUserFromRequest`, NOT `requireAdmin`)
- `GET /api/profile` → `{ email, name, nickname, picture, roles, hasPassword: boolean }`.
- `PUT /api/profile` → update `nickname` and/or `picture` (base64 ≤150KB after decode); validated by `validateProfileInput`.
- `PUT /api/profile/password` → change password: verify `currentPassword`, validate new, hash + store. 400 for Google accounts (`hasPassword = false`).
- **Personal AI Key (#173, spec #172):** Admin/Instructor only (`ai-key.ts#canHavePersonalAiKey`, full roles). `PUT /api/profile/ai-key` `{ apiKey }` (trimmed, no spaces, ≤ 300) checks it with `verifyAnthropicKey` — rejected → 400 `errors.apiKey`, nothing saved; unreachable → saved with `verified: false` — then stores it AES-256-GCM encrypted (`encryptAiKey`, `"v1:" + base64(iv|tag|ciphertext)`) in `users.ai_key_cipher` + `ai_key_last4`; `DELETE` clears it. Both answer `{ aiKey: AiKeyStatus }` (`{ enabled, hasKey, last4, unreadable }`) — **the key never goes back to a browser, a log or a response**; logs `user.ai-key` (`ตั้ง key ส่วนตัว …abcd` / `ลบ key ส่วนตัว`). The secret is `USER_SECRETS_KEY` (`parseSecretsKey` — base64 of 32 bytes); unset or malformed → the feature is off (writes 409 `reason: "disabled"`, everyone uses the System AI Key); a stored key that no longer decrypts (secret changed) reads as `unreadable` ("ใช้ไม่ได้แล้ว กรุณาใส่ใหม่") and the System AI Key is used. `GET /api/profile` carries `aiKey` (null for TA/Student); UI `components/profile/AiKeyForm` on `/profile`. Schema: `migrate-036-personal-ai-key.sql`. The writes share `api/profile/ai-key/gate.ts#aiKeyGate` (401 / 403 not Admin-Instructor / 403 impersonating / 409 disabled). **AI Model (#176):** with a Personal AI Key the owner picks the model from the fixed list `llm/models.ts` (client-safe — `AI_MODELS` Haiku 5.5 / Sonnet 5.5 / Opus 5.5 with a Thai cost note, `isAiModel`, `aiModelLabel`, `DEFAULT_AI_MODEL`) via `PUT /api/profile/ai-model` `{ model | null }` (null = system default; unknown → 400; no readable key → 409 `reason: "no-key"`; logs `user.ai-model` `เลือก AI Model: Opus 5.5` / `ใช้ AI Model ค่าเริ่มต้น`); stored in `users.ai_model` (`StoredAiKey.model`, `setAiModel`); a new key keeps it, removing the key clears it. `resolveAiKey` runs the pick only on its owner's Personal AI Key and only while listed — the System AI Key always uses the system default; `AiKeyStatus` adds `model` (the listed pick) + `modelGone` (a pick no longer listed → notice, default meanwhile). UI: a select under the key on `/profile`. Schema: `migrate-037-ai-model.sql`.
- **`nickname` display:** `layout.tsx` passes `nickname ?? name` to AppShell → Navbar. Official `name` is read-only (Admin-managed only).
- UI: `src/components/profile/ProfileForm.tsx` (avatar canvas resize 256×256), `src/components/profile/PasswordForm.tsx`.
- Add `/profile` to `src/proxy.ts` matcher.

## Admin impersonation (dev; production only when opted in)
- **Switch** `src/lib/users/impersonation.ts#isImpersonationEnabled(env)` — on unless `NODE_ENV=production`; in production only with `ALLOW_IMPERSONATION=true` (Compose `.env`, default `false` — lets instructors see what a Student sees). Read by the `/users` page (shows the button) and the enter route.
- **Pure gate** `canImpersonate({ actorRoles, actorId, targetId, enabled })` → refuses disabled (route 404) / not-admin / self. Impersonating a Student acts **as them** (except a Personal AI Key — below) — opening an open Pre/Post round starts their attempt, a Graded Quiz start uses their sitting, a submit is their Submission.
- **Enter:** `POST /api/users/[id]/impersonate` (`requireAdmin`) — saves Admin token in `impersonator` cookie, swaps `session` to target, clears `active_role`/`active_course`; logs `user.impersonate`.
- **Exit:** `POST /api/users/impersonate/exit` — cookie-driven, no `requireAdmin`; moves `impersonator` back into `session`, safe no-op when not impersonating.
- **Sign-in / sign-out drop it:** login, the Google callback, logout and the proxy's `session_ended` path set cookies only through `auth.ts#startSession` / `endSession`, which also clear `impersonator` — an Admin who logs out mid-impersonation can't leave their session for the next person on that browser to "exit" into.
- **Shell wiring:** `isImpersonating()` (`src/lib/session.ts`) detects `impersonator` cookie; `ImpersonationBanner` renders in `AppShell`.
- **Exception — Personal AI Key (#174):** while impersonating, the target's Personal AI Key is never used (`resolveAiKey({ impersonating })` → System AI Key, or 503) and never changed (`PUT`/`DELETE /api/profile/ai-key` → 403 `reason: "impersonating"`); `/profile` shows its status read-only ("แก้ไม่ได้ระหว่างสวมสิทธิ์"). Route handlers ask `auth-guard.ts#isImpersonatingRequest(req)` (a verified `impersonator` token — the request twin of `isImpersonating()`).

## Activity logging
- `src/lib/logs.ts` — `writeLog` / `safeLog` / `listLogs`. `LogAction` union: `user.create|update|delete|roles|impersonate|ai-key|ai-model | login | enrollment.add|update|remove|import | course.create|update|delete|staff | problem.create|update|delete | quiz.create|update|delete|window | syllabus.update | material.update|publish | graded-quiz.create|update|delete|window|unlock|release|score|extend|void|makeup | lab.create|update|delete|window|score|release|extension`. `LogInput.detail` (optional, `user_logs.detail` — `migrate-015-user-log-detail.sql`) says what changed when the action alone doesn't; `/logs` shows it under the target.

## Data Flow (Grading)
1. Student opens `/courses/[code]/[year]/[semester]/problems/[week]/[no]` — problem loaded via `getWeekByNo` + `getProblemByWeekAndNo`; last submission score shown.
2. Student clicks **รันทดสอบ** (`mode:run`) or **ส่งคำตอบ** (`mode:submit`).
3. `POST /api/grade` validates deadline + enrollment (submit only), runs code via Piston once per test case — every case, hidden ones too, in both modes.
4. On `mode:submit`: stores `Submission` row with `is_late` flag; `mode:run` returns result only.
5. `GradeResult = { pointsEarned, pointsMax, totalTests, passedTests, results[], feedback }` returned to client.

