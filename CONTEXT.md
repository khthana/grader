# CE-Grader — Context Glossary

The shared language of the CE-Grader domain. This is a glossary, not a spec.
Terms here have one agreed meaning; use them consistently in code and conversation.

## Terms

### User
A person with an account in the system. Stored in the `users` table, may log in
(email/password or Google). Carries one or more **Roles**.

### Role
One of **Admin / Instructor / TA / Student**, many-to-many with User. Admin is a
superset. Drives sidebar, landing route, and permissions. (The requirement docs say
"Teacher" — in this project that maps to **Instructor** (and **TA**); there is no
distinct Teacher role.)

### Nickname
An optional display name a **User** sets for themselves on `/profile`. Stored in
`users.nickname`. When set, the navbar shows nickname instead of the official `name`.
Clearing it reverts to `name`. Only the user can edit their own nickname; the official
`name` is managed by staff — an Admin in User Management, or a Course's Instructor from
its **Roster** (one name per User, so a change shows in every Course).

### Personal AI Key (key ส่วนตัว)
A **User**'s own Anthropic API key, set on `/profile` by an Admin or Instructor, so
AI generation they start is billed to them. Belongs to the person, never to a
**Course**: one key serves every Course they teach, and co-teachers never share it.
Once saved it is never shown again — only its last four characters. Comes with an
optional **AI Model** choice. Never used, changed or removed by someone impersonating
its owner.
_Avoid_: course key, API key on the course page

### System AI Key (key ของระบบ)
The one Anthropic API key the server is configured with. Used only when the person
starting AI generation has no **Personal AI Key** — never as a stand-in when their
Personal AI Key fails (that is an error for them to fix). Removing it makes every
person use their own.

### AI Model (โมเดล AI)
The Claude model AI generation runs on — the system's default, or one a person with a
**Personal AI Key** picks from a short fixed list. A pick that leaves the list falls
back to the default.

### Title (คำนำหน้า)
A **User**'s Thai name prefix — นาย, นางสาว, ผศ.ดร., … Kept apart from the official
`name` (first + last name), and optional: a User without one simply has none.

### Full Name (ชื่อเต็ม)
How a person is named wherever the system shows them to someone: the **Title** written
straight onto the official name, no space — "นายสมชาย ใจดี", "ผศ.ดร.สมศรี รักเรียน".
Every list, table and dialog that names a person uses it. Exceptions: the navbar keeps
the **Nickname**-or-name; a spreadsheet export gives the Title its own column instead,
so the file can be sorted or imported back.

### Student
A **User** who carries the Student role. There is no separate roster-only student
record — a roster entry *is* a User. A Student logs in to submit code.
A Student's account is normally created by adding them to a Course's **Roster** (one
at a time or from the registrar's file) — the Roster finds the User by student ID or
creates one. User Management is for staff accounts and exceptions, not the usual way
a Student comes into the system.

### Student ID (รหัสนักศึกษา)
The ID the university gives a **Student** (`id_code`), and the one thing that says which
**User** a roster row is. No two Users share one; a User without one (most staff) simply
has none. A Roster row whose Student ID already belongs to a User reuses that User — the
name the row carries is not written over the stored one, it is reported as a **Name
Mismatch** when it differs.
_Avoid_: sid as a separate key, matching students by email

### Name Mismatch (ชื่อไม่ตรง)
A Roster row whose first or last name differs from the stored **User**'s, compared after
trimming and collapsing spaces; the **Title** is not compared. Reported, never applied.

### Course
One subject taught in one **Term** (e.g. `01076021 · โครงสร้างข้อมูลและอัลกอริทึม`
in `2/2569`), identified by its code and Term — the same code in `2/2570` is another
Course, with its own Problems, scores and roster. Has a Thai name, an English name,
and a **Course Language**. Owns a roster of enrolled Students. Selectable via the
navbar course switcher, which always shows its Term. Courses are managed
(created/edited) by Admin/Instructor; **Course Duplication** starts the next Term's.
There is no separate "subject" spanning Terms — the code is only what those Courses share.
_Avoid_: Course offering (as if it were something other than a Course), subject

### Term (ภาคการศึกษา)
Semester 1 or 2 of a Buddhist-era academic year, always written semester first:
`2/2569`. There is no semester 3.
_Avoid_: ปี/ภาค, `2569/2`

### Earlier Term (ภาคเก่า)
A **Course** whose viewer can also reach a Course with the same code in a later
**Term**. Judged per viewer, from the Courses they can reach — there is no
system-wide "current Term".

### Course Language (ภาษาของรายวิชา)
The programming language a Course is taught and graded in — **Python** or **C** (ADR
0009). Chosen in the course create/edit form and stored on `courses.language`. Every
**Problem** in the course inherits it: the language is set server-side from the course
and is shown read-only in the Problem editor (not a per-problem pick). It may be
changed freely **only while the course has no Problems** (the *language lock*); once
Problems exist the course language is fixed. C is **I/O-mode only** — **Unit Test
Mode** and AI generation are Python-only.

### Course Feature (ความสามารถของรายวิชา)
A part of a **Course** offering that can be switched on or off as a whole: **Syllabus**,
**Teaching Materials**, **Quizzes**, **Graded Quizzes**, **Programming Assignments**
(Problems together with their review and Assignments), or **Labs** (C++ courses only). The **Gradebook** and **Scorebook**
exist while Programming Assignments, Graded Quizzes or Labs is on, each showing only the
sections of the Features that are on. The **Roster** is not a Course
Feature — every offering has one. A Feature switched off is absent for **everyone**, staff
included; its content is kept and returns unchanged when the Feature is switched back on.
**Teaching Materials** requires **Syllabus** (Materials are arranged by its Teaching Plan) —
it can be on only while Syllabus is on.
_Avoid_: module, service, page (a Feature may span several pages)

### Enrollment
The link between a **Student** and a **Course** — i.e. membership in a course's
roster. Carries all course-local attributes: **Group** and **Program**.
Adding a student to a course's รายชื่อนักศึกษา creates an Enrollment (finding-or-
creating the User first). A User's identity (sid/`id_code`, prefix, first/last name)
stays on the User; everything shown in the roster *besides* the name lives here.

### Course staff (ผู้สอน / ผู้ช่วยสอน)
The Users assigned to manage a Course — stored in `course_instructors`. Whether an
assigned staff member acts as an **Instructor** (full roster CRUD + course
management) or a **TA** (read-only roster) is read from their global **Role**; there
is no per-course capacity column (v1). Being assigned is what grants entitlement to a
Course (drives the switcher and every roster/course route). Admin is entitled to all
Courses without assignment.

### Syllabus (ประมวลรายวิชา)
The published description of one **Course** offering — what the course is about, what a
Student will be able to do by the end, the week-by-week plan, how the grade is made
up, and what to learn from (**Learning Resources**). Each offering has its own Syllabus (a new term may change it); **Course Duplication**
carries it to the new term as the starting point. Its general information shows the
Course's own code and names (not a second copy) plus the **Credits**. Its instructors are
the **Course staff**, as they stand — ผู้สอน (Instructor, or an Admin on the staff) and
ผู้ช่วยสอน (TA), by official name and email; never a separately typed list.
_Avoid_: course outline (that is one part of a Syllabus), มคอ.3

### Course Description (คำอธิบายรายวิชา) · Learning Objectives (วัตถุประสงค์การเรียนรู้)
Two formatted-text parts of a **Syllabus**: what the course covers, and what a Student
will know or be able to do on finishing it. Learning Objectives are written as one
formatted block (numbered, possibly grouped or nested), not as separately managed items.

### Credits (หน่วยกิต)
The credit statement of a Course as written in its **Syllabus**, in the university's
notation — e.g. `3(2-2-5)` (total, lecture-practice-self-study hours). Free text, shown
as written; nothing computes from it.

### Teaching Plan (แผนการสอนรายสัปดาห์)
The week-by-week part of a **Syllabus**: each entry has a week number, a topic and
optional detail, and may cover weeks with no Problems (e.g. midterm / final exam weeks).
A week may have several entries; a topic spanning two weeks is one entry per week.
Entries read in week order.
It is **not** the **Week** — a Week is a unit of Problems that is released to Students;
the Teaching Plan is shown in full from the start, whatever has been released, and the
two may differ in count and topics.
_Avoid_: Week topic (that belongs to a Week), course schedule

### Assessment Component (เกณฑ์การวัดผล)
One part of how a Course is graded, as stated in its **Syllabus** — a name (e.g.
งาน/แบบฝึกหัด, สอบกลางภาค, สอบปลายภาค, การเข้าเรียน), a weight in percent, and an
optional note. It is a **statement**, not a calculation: the **Gradebook** and
**Scorebook** do not weight or combine scores by it.
_Avoid_: grading criteria, score weight (as if it were computed)

### Learning Resources (แหล่งเรียนรู้)
The last part of a **Syllabus**: the textbooks, readings, websites and other material a
Student can learn from. Written as one formatted block (it may be grouped — e.g. main
textbook / further reading / websites — and its links open outside CE-Grader), not as
separately managed items; nothing counts or sorts them.
_Avoid_: references (only one kind of resource), course materials (suggests files hosted here)

### Teaching Materials (เอกสารการสอน)
What the staff write or upload into CE-Grader for teaching a **Course** offering, set out
by the weeks of its **Teaching Plan**. Unlike **Learning Resources** (pointers to things
outside CE-Grader), Teaching Materials live here.
_Avoid_: course materials, Learning Resources (those are outside), Week materials (a Week is the unit of Problems)

### Teaching Material
One document of **Teaching Materials**: one **Material Kind** for one week number of the
**Teaching Plan** — formatted text, attached files, or both. It carries no title of its
own; its heading is that week's Teaching Plan topics, as they stand. A Student sees it
only once it is **Published**. Its week number is its own: when the Teaching Plan no
longer has that week, the Teaching Material is kept as **Unplanned** — seen by staff
only, never by Students — until the staff move it to another week or delete it. A week
holds at most one Teaching Material of each Material Kind. It exists once the staff save
its text or attach a file to it.

### Attachment (ไฟล์แนบ)
A file the staff upload into one **Teaching Material** — a PDF, a slide deck, an archive or
an image. Every Attachment is a download, an image too: none is shown inside the text,
though the text may link to one by name. Uploading into a week and Material Kind that has
no Teaching Material yet creates it (no text, unpublished).
_Avoid_: upload, asset, inline image (nothing is shown in the text)

### Published Teaching Material (เผยแพร่แล้ว)
A **Teaching Material** the staff have switched on for Students — one switch per
document (Slides may be published before the Lab Sheet of the same week). New ones start
unpublished; switching is manual. It is unrelated to **Released Week**.
_Avoid_: released (that is a Week's flag)

### Material Kind (ประเภทเอกสาร)
The fixed kinds of **Teaching Material**: สไลด์ (Slides), เอกสารประกอบ (Handout) and
ใบงานปฏิบัติการ (Lab Sheet). Every Course has the same three; staff do not add kinds.

### Course Duplication (ทำซ้ำไปภาคใหม่)
Copying a whole **Course** offering to another academic term — same course `code`, a new
`(year, semester)`. Triggered by Admin/Instructor from the รายวิชา list. The operation
**creates** the target offering (it must not already exist) and copies everything that
defines the course content: the **Course Language**, which **Course Features** are on
(the content of a switched-off Feature is copied too), **Course staff** (plus the acting
user), every **Week** (`week_no` + `topic`), every **Problem** (all fields including the
**Reference Solution**), every **Test Case**, and every **Quiz** (questions, answer key,
Don't Know setting, Week by `week_no`), every **Graded Quiz** (its latest **Version**
only, verified as it was, Week by `week_no`) with the **Graded Quiz Category Score**
settings, and the **Syllabus** (general information,
Teaching Plan and Assessment Components — the new term's starting point; a course
without one gets none), and every **Teaching Material** (same week number and Material
Kind, Unplanned ones included) with its **Attachments** (same names, sharing the stored
files — after the copy each term's Attachment is its own), and every **Lab** (its current
**Lab Version** only — pack, overlay and Fixtures — as Version 1, Week by `week_no`) with the
**Lab Category Score** settings. A copied Lab's Fixtures are checked again (pending, queued)
unless the source's passed on the **Runner Identity** the Runner reports at the copy — then
the copy is passed at once. Term-specific state is deliberately reset: **Due Date** / **Close
Date** are cleared, every Week starts as an unreleased (hidden) **Released Week**, and no
**Round Window**, **Sitting Window** or **Make-up Sitting** is copied (a copied Quiz or
Graded Quiz is unlocked and unreleased), every Teaching Material starts
unpublished, and no **Lab Window**, **Lab Extension**, Lab run, manual score, Result Release
or older Lab Version is copied.
**Enrollments**, **Submissions**, **Quiz Attempts**, **Graded Attempts** and **Lab Submissions** are never copied — a new term has a new roster and a
clean gradebook. The copy is atomic (all-or-nothing).

### Roster (รายชื่อนักศึกษา)
The set of Students enrolled in a given Course — i.e. that Course's Enrollments. The
`/students` page shows the roster of the currently-selected Course.

### Group (กลุ่มเรียน)
A section within a Course (e.g. กลุ่ม 1 / กลุ่ม 2). An attribute of an **Enrollment**,
not of the Student — the same Student could be in different groups in different courses.

### Program (หลักสูตร)
A student's degree program (e.g. วิศวกรรมคอมพิวเตอร์), as recorded for a course. An
attribute of the **Enrollment** — captured per course rather than globally on the User.

### Week (สัปดาห์)
A numbered weekly unit within a **Course** (e.g. Week 1 · "พื้นฐาน Python และ I/O").
Has a `week_no` (integer), a `topic` (editable by Instructor), and an `is_released`
flag (see **Released Week**). Six weeks are auto-seeded with empty topics when a
Course is created; the Instructor appends or removes weeks (the last empty one) and
manages topics separately. Week is course-scoped — `weeks` table carries composite
FK `(course_code, course_year, course_semester)` + `week_no` + `topic` + `is_released`.

### Problem (โจทย์ปัญหา)
A programming challenge belonging to one **Course** and one **Week**. Carries a title,
description, input/output specification, and one or more **Test Cases**. Total points
equals the sum of all Test Case scores. Its language is inherited from the **Course
Language** (server-authoritative — set from the course on create/update, never from
the client). Problems are course-scoped and managed (created/edited/deleted) by
Instructor; a TA views them, and reviews and scores their **Submissions** like the Instructor.

### Test Case
An input/expected-output pair belonging to an **I/O Problem**. Carries a `score` (points — 1 by default,
so an I/O Problem is worth as many points as it has Test Cases),
an `is_hidden` flag and a `sort_order`. A **hidden** Test Case's content (input and expected
output) is never shown to Students — it exists so a Student can't hand the tests to an LLM, not
to stop them testing: every case, hidden or not, runs on both a test run (รันทดสอบ) and a
submit, and a Student sees a hidden case's pass/fail only. A **visible** case is also shown
as an example on the Problem page. New cases start visible. The sum of all Test Case scores is the Problem's total points.
Expected outputs are ideally generated by running the **Reference Solution** through
Piston rather than typed by hand. (**Unit Test Mode** problems do not use Test Cases —
they use a single **Unit Test Code** block instead.)
In a **Split Test Set** Problem each Test Case belongs to one **Group**, and "the Problem's
Test Cases" for a Student means their current Group's.
A **TA** may edit an I/O Problem's Test Cases (and run the Reference Solution to fill
their outputs) but nothing else on the Problem, and the Problem's total points stay as they were.

### Split Test Set (แยก Test Case ตามกลุ่ม)
An **I/O Problem** whose **Test Cases** are split by **Group**: every case belongs to exactly
one Group (no case is shared), so one Group's cases — visible examples or hidden pass/fail —
tell another Group nothing. Every Group's cases sum to the same score, so the Problem's
total points are equal for all Groups. The default is **Shared** (รวม): one set of Test
Cases for everyone. A Student runs and is graded against their **current** Group's cases
only; a Student whose Group has no cases (a Group added later, or no Group) cannot run or
submit — they never fall back to another Group's set. The Problem's **Submission Window**
stays one for all Groups. Going back to Shared keeps one chosen Group's cases as the
shared set and drops the rest. Not for **Unit Test Mode**.
_Avoid_: section test cases, per-sec tests

### Reference Solution (เฉลยอ้างอิง)
A solution (in the **Course Language** — Python or C) authored by the Instructor and
stored per **Problem**. Used exclusively for authoring-time test-case verification —
the Instructor clicks "รันเฉลย" to compile + run it against all **Test Case** inputs
via Piston and confirm or repair expected outputs. All **Course staff** may read it (a TA
sees the whole Problem read-only, like the Instructor, but only a manager changes it).
The reference solution is **never** exposed to Students or included in any
student-reachable API response. Request/page paths read it only through the staff-gated
reader `getReferenceSolutionForStaff` (the Problem edit page); the raw column read is
reserved for already-authorized server-side work (course duplication). The "รันเฉลย"
run-reference endpoint (open to Course staff, so a TA can fill Test Case outputs) runs the staff-supplied code from the request body and does
**not** read the stored reference solution. Stored in `problems.reference_solution`
(empty string when not set).

### Reference Verification (รันเฉลย)
Running a draft **Reference Solution** against the Problem's Test Case inputs (or its
**Unit Test Code**) at authoring time. It goes through the same code runner and pass
rule as grading (#85): a case is 🔴 only when the program didn't run cleanly (compile
failure, non-zero exit, signal). A stderr warning alone is fine, as in grading. ✅/⚠️
then compare stdout with the expected output.

### Problem Draft
The Problem an Instructor's create/edit request would produce: the request body merged
over defaults (create) or over the stored **Problem** (edit), then validated as a
whole (#83). An omitted field keeps its stored value. The draft is exactly what gets
written. `buildProblemDraft` is the one place this happens.

### Student View (มุมมองนักศึกษา)
What a viewer may see of a **Problem** or a grading result (#84). Course staff see
everything. A Student never sees a hidden **Test Case**, the **Unit Test Code**, or
anything a unit run prints. Of a unit run they see the **Unit Check** report: which
**Test Items** passed, and for the first failing one its number, its assert message and
why it failed. Of an io result, they see output only for a
visible case. `problemFor` / `gradeResultFor` in `student-view.ts` are the one
definition; the stored **Submission** keeps full results for staff.

### Submission (การส่งงาน)
A Student's attempt at a **Problem**. Records the code, `submitted_at`, `points_earned`
(from Piston auto-grading), `points_max` (total at submission time), `is_late`, and
`results` (per-test-case outcome as JSONB). A Student may submit again, as often as they
like, until the **Close Date**; their latest Submission is the **Counted Submission** — the
one that scores and the one staff review — and earlier ones stay in the history staff see. The course's Instructor or TA may override the auto-grade
via `manual_score`; effective score = `COALESCE(manual_score, points_earned)`.
An unreviewed **Counted Submission** counts toward the "รอตรวจ" badge on the problem list.

### Due Date (กำหนดส่ง)
The soft deadline on a **Problem** (`due_at TIMESTAMPTZ NULLABLE`). Submissions after
this timestamp are accepted but flagged as **Late**. If `due_at` is NULL the problem
has no soft deadline.

### Close Date (วันปิดรับ)
The hard cutoff on a **Problem** (`close_at TIMESTAMPTZ NULLABLE`). Submissions after
this timestamp are rejected by `/api/grade` with 403. If `close_at` is NULL submissions
are accepted indefinitely (subject to the Due Date late flag only).

### Submission Window
The state of a **Problem** at a given instant, from its **Due Date** and **Close Date**
(ADR 0002): **open** → **late** (past the Due Date) → **closed** (past the Close Date,
checked first). A deadline is past only strictly after its instant; a NULL one never
passes. `submissionWindow(problem, now)` is the one definition — the grade route, the
problem page and the student's assignment badges all ask it.

### Late Submission
A **Submission** made after the **Due Date** but before the **Close Date**. Stored as
`is_late = true`. Instructors can filter the student list by late submissions.

### Effective Score
The score that counts for a **Submission**: `COALESCE(manual_score, points_earned)` —
the staff's `manual_score` override when present, otherwise the Piston auto-grade.
The single number shown wherever a student's score appears (Gradebook, Scorebook,
Assignments). A submission that has been auto-graded but not yet reviewed still has an
effective score (its auto-grade).

### Released Week (สัปดาห์ที่ปล่อยแล้ว)
A **Week** whose `is_released` flag is `true`. Only Released Weeks are visible to Students — they appear in the WeekBar on Assignments, Scorebook, and Problems pages, and their Problems are accessible via direct URL. The gate is enforced server-side too: the problems/assignments/weeks APIs filter hidden Weeks, the problem API 404s, and grading refuses them (#74). Unreleased (hidden) Weeks are visible only to Admin and the **course's own staff** (Instructor/TA assigned to *that* course — a TA enrolled as a student elsewhere sees only released weeks there), who see a lock icon on the week card and can toggle the release state. New Weeks default to unreleased. Toggling is manual (no scheduled release in v1).

### Problem Type (ประเภทโจทย์)
One of `"io"` or `"unit"`, set per **Problem** by the Instructor. Controls how the grader runs student code.
- `"io"` (default) — stdin/stdout comparison: student code reads from stdin, grader compares stdout to expected output. Scored per **Test Case**.
- `"unit"` — the Instructor writes a single **Unit Test Code** block; it is checked one **Test Item** at a time and scored by the **Passing Run**.

### Unit Test Mode (โหมด Unit Test)
A **Problem** grading mode (`problem_type = 'unit'`) where the Instructor writes a single block of Python test code using `assert` statements (stored in `problems.unit_test_code`) instead of per-case stdin/stdout or args/return pairs. At grade time the student's code is loaded, then the block's **Test Items** are checked in order, stopping at the first that fails (a **Unit Check**); the score is the Problem's `score` × the **Passing Run** ÷ the number of Test Items, rounded down to 2 decimals. A program that ends before the check completes (e.g. calls `exit`) fails at the Test Item it stopped in. The student sees the Unit Check report — never what the program prints, nor any line of the Unit Test Code; course staff and the stored **Submission** keep everything, the traceback included. Unit Test problems do **not** use the **Test Case** table. Students write their solution starting from the **Starter Code** the Instructor provides. **Python-only:** the harness runs through the Python runtime, so Unit Test Mode is unavailable in C courses (hidden in the editor and rejected by validation — ADR 0009).

### Starter Code (โค้ดตั้งต้น)
Optional template code set by the Instructor per **Problem** that pre-populates the student's code editor when they first open the problem. In unit test problems, this is typically the function signature (`def add(a, b):`). Applies to both I/O and unit test problems. A student's saved submission takes precedence over starter code when they return to a problem.

### Function Name (ชื่อฟังก์ชัน)
An **optional** field on a **Unit Test Mode** problem naming the Python function students implement. Stored in `problems.function_name`. Since the grading harness is now a free-form **Unit Test Code** block (which calls whatever it needs), the function name is no longer required — it serves only as a hint for AI generation and the **Starter Code** scaffold.

### Unit Test Code (โค้ดทดสอบ)
The single block of Python test code an Instructor writes for a **Unit Test Mode** problem (`problems.unit_test_code`), made of **Test Items**; it must hold at least one. Hidden from students — they see only the **Unit Check** report, which may show an assert's own message (the Instructor decides what that message reveals). AI generation and "รันเฉลย" both target this block.

### Test Item (ข้อ)
One counted check in a **Unit Test Code** block, numbered from 1 in file order: a top-level `assert`, a top-level statement with an `assert` inside it (a loop counts as one), or a `def test_…()` function (passes when it runs without error). Other statements are setup — one that fails counts as a failure of the next Test Item.
_Avoid_: test case (that's io mode)

### Unit Check (การตรวจแบบ unit)
Running a **Unit Test Code** block against a Student's code: the code is loaded (an error there = no Test Item passes, reported with the line in the Student's own code), then each **Test Item** in order until the first that fails. The report: Test Items 1…k passed, and for the failing one its number, its assert message if any, and why — "ค่าที่ได้ไม่ตรงกับที่คาด" for a false assert, else the error type + message and the line in the Student's code it came from.

### Passing Run (ข้อที่ผ่านต่อเนื่อง)
The number of **Test Items** that passed before the first failure of a **Unit Check** (all of them when none fails). A **Unit Test Mode** Problem's score is its `score` × Passing Run ÷ Test Items.

### Code Policy (นโยบาย Code)
An optional set of rules on a **Problem** that restricts what code students may submit. Consists of two independent lists — **Blacklist** and **Whitelist** — checked via whole-word regex before any test runs. A violation rejects the submission immediately with a message identifying which term was flagged. Applies to both `mode:run` and `mode:submit`, and to both I/O and unit test problems.

### Blacklist (รายการห้ามใช้)
A list of terms configured per **Problem** that must **not** appear in the student's submitted code. Example use: forbidding `sorted` or `sort` to require students to implement sorting themselves. Stored in `problems.blacklist TEXT[]`. Matched with whole-word regex so `sort` does not match `quicksort` or `sort_key`.

### Whitelist (รายการต้องมี)
A list of terms configured per **Problem** that **must** appear in the student's submitted code. Example use: requiring `def` or `recursion` to enforce a particular coding pattern. Stored in `problems.whitelist TEXT[]`. Matched with whole-word regex.

### Gradebook (สมุดคะแนน — มุมมองอาจารย์/Staff)
The staff-facing matrix of **every** enrolled Student × every **Problem** in a Course,
each cell holding that student's **Effective Score**, and — in its own section — every
released **Graded Quiz** with the **Graded Quiz Category Score**. Each section is there only
while its **Course Feature** is on. Read by Admin/Instructor/TA. The
instructor's overview of the whole class. Distinct from **Scorebook**.

### Scorebook (สมุดคะแนนของฉัน — มุมมองนักศึกษา)
A single **Student's** own scores across all **Problems** in a Course — one row per
Problem, plus a course total and progress ring — and, in its own section, each released
**Graded Quiz** with their **Graded Quiz Category Score** (each section only while its
**Course Feature** is on). Read-only and strictly self-scoped: a
Student sees only their own **Effective Scores**, never another student's. The
single-student counterpart to the **Gradebook**.

### Quiz (on screen: Pre/Post-test)
A set of multiple-choice **Quiz Questions** in a Course, optionally tied to one **Week**,
used to measure learning — not a **Problem** (no code is run). One Quiz is taken in two
**Quiz Rounds**, **Pre** and **Post**, over the **same** questions, so results compare
question-by-question. Editing the Quiz changes what both rounds ask. Questions arrive by JSON import, and a Quiz
is **locked** once any Student has started an attempt at either round (opening an open
round starts one) — its questions can no longer be
changed, so Pre and Post stay comparable.
Its **Week** is only a label for grouping — a Quiz ignores **Released Week**: a Student sees
it once one of its rounds has opened for their Group (a Pre-test runs before its Week is
released). Quiz scores never enter the **Gradebook** or **Scorebook**.
Users see it named **Pre/Post-test**; "Quiz" on screen means a **Graded Quiz**.
_Avoid_: "Pre-test" / "Post-test" as separate things — they are rounds of one Quiz.

### Quiz Round (รอบ Pre-test / Post-test)
One of the two sittings of a **Quiz**: **Pre** (before teaching) or **Post** (after).
Each round opens and closes independently, and a Student answers each round separately.

### Round Window (ช่วงเปิดสอบ)
When a **Quiz Round** accepts answers, set **per Group**: an optional open instant and an
optional close instant, from which the state follows — **not yet open** → **open** →
**closed**. Opening or closing "manually" just sets that instant to now; there is no
separate open flag. Students with no Group share one "ไม่ระบุกลุ่ม" window. Within one
Group, the Pre and Post windows of a Quiz must not overlap — the close instant is the
first moment it is closed, so a Post may open exactly when its Pre closes. A Student is governed by the
window of their current Group; there are no per-student overrides.

### Quiz Question (ข้อสอบ)
One single-answer multiple-choice item in a **Quiz**: a prompt, an optional code snippet,
lettered choices of which exactly one is correct, and an explanation (feedback). Worth one
point. Ungraded survey items (checkbox / scale "background" questions) are not Quiz
Questions and are out of scope.

### Don't Know answer (ไม่ทราบ)
A built-in extra answer the system appends to every **Quiz Question** when the Quiz enables
it (on by default). Scores zero like a wrong answer, but is reported separately: each
question's outcome is **correct / wrong / don't know**, so "never learned it" is told apart
from "misunderstood it".

### Quiz Attempt (การทำ Pre/Post-test)
One Student's answers to one **Quiz Round** — at most one per Student per round. Answers
are saved as the Student goes; the attempt is **submitted** either by the Student (only
once every question is answered, "ไม่ทราบ" counting as an answer) or automatically when the
**Round Window** closes, in which case unanswered questions score zero. A submitted attempt
cannot be changed — even if staff later reopen or clear that window. There is no per-attempt timer — the Round Window is the only limit.
Only Students enrolled in the Course make attempts; staff can preview a Quiz without one.
Questions and choices appear in their authored order (no shuffling), Don't Know last.

### Answer Key Release (การเปิดเฉลย)
What a Student sees of their own **Quiz Attempts**. Right after submitting either round:
their score and each question's outcome (correct / wrong / don't know) with its topic —
**never** the correct choice or the explanation. The correct choices, explanations and the
Pre-vs-Post comparison are released only once the **Post** **Round Window** of the
Student's Group has closed (whether or not they took it), because both rounds ask the same
questions and an early key would leak into a still-open Post — and never while that Group's
Pre is open (e.g. reopened for a make-up sitting).

### Graded Quiz (on screen: Quiz)
A timed, scored test a Student sits **once**, in class, about one topic — distinct from a
**Quiz** (Pre/Post, ungraded, two rounds). Its questions may be multiple-choice, write the
program's output, fill-in-the-blank, or short written answers. Its score counts toward the
Course's grade. Like a **Quiz**, its **Week** is only a label (it ignores **Released
Week**); a Student sees it once their **Sitting Window** or **Make-up Sitting** has
opened, and keeps seeing it afterwards (for its status and, after **Result Release**, its
results). Questions that show a program to run or check (**Trace Questions**, or a
multiple-choice claim to verify) are available only in C++ Courses for now.
Users see it named **Quiz**; in this glossary and the code it stays **Graded Quiz**.
_Avoid_: "Quiz" for this in the code or here — **Quiz** means the Pre/Post-test; "Pre-test"/"Post-test" kinds
of a Graded Quiz — those are rounds of a **Quiz**.

### Exit Ticket
A **Graded Quiz** of the kind *exit*: one or two questions at the end of a class period to
see whether the room understood that day's topic, answered later at the start of the next
period. It is sat like any Graded Quiz (**Sitting Window**, **Access Code**) but is **not
graded**: it never counts toward the **Gradebook** or the **Category Score**, its short
written answers are read for trends and never reviewed, and it has no **Make-up Sitting**.
Staff see Exit Tickets apart from the scored Graded Quizzes; while one is open, a Student's
course home shows a shortcut to sit it.
_Avoid_: "Quiz" for an Exit Ticket — on screen and here it is always **Exit Ticket**.

### Sitting Window (ช่วงสอบ)
When a **Graded Quiz** can be started, set **per Group** like a **Round Window**: an open
and a close instant; Students with no Group share one "ไม่ระบุกลุ่ม" window. Opening a
Group's window draws a fresh **Access Code** for it. Inside the window each Student has
their own time limit, counted from when they start: their **deadline** is the earlier of
start + time limit and the window's close.

### Access Code (รหัสเข้าห้อง)
A short code shown on the classroom screen when a Group's **Sitting Window** opens; a
Student must type it to start, so only those in the room can begin. Five wrong codes
lock that Student out of that window until staff unlock them (each wrong code is an
**Attempt Event**), so the code can't be guessed from outside.

### Make-up Sitting (สอบย้อนหลัง)
A per-Student window granted by staff for a **Graded Quiz**, replacing that Student's
Group window — for absence or a broken machine. Unlike a **Quiz**, a Graded Quiz counts
toward the grade, so a Student is not moved to another Group to sit it late.

### Graded Attempt (การทำ Quiz)
One Student's sitting of a **Graded Quiz**: started inside their **Sitting Window** (or
**Make-up Sitting**) with the **Access Code**, answers saved as they go, submitted by the
Student or automatically at their **deadline**. A Student has at most one **counted**
attempt per Graded Quiz. Staff may **extend** an attempt (move its deadline — same
attempt, same answers, e.g. a machine died mid-sitting; a timed-out one is reopened and
scored again when it ends, and staff's review or override of a question stands only if
the Student leaves that answer as it was) or **void** it (kept for the
record but not counted, e.g. taken ill); only a Student with no counted attempt may be
given a Make-up Sitting.

### Result Release (การประกาศผล)
The one moment staff choose to show every Student their **Graded Quiz** results — score
per question, their answers, the correct answers and explanations. Before it a Student
sees only that their attempt is submitted, **not** their score (an auto-graded score hints
at the key while other Groups or Make-up Sittings have yet to sit). Releasing while a
window is open or scheduled, or while written answers are ungraded, is warned about but
allowed. It can be withdrawn, though what was seen cannot.

### Reset (ล้างการทดสอบ)
Staff putting one **Graded Quiz**, **Quiz** (Pre/Post-test) or **Lab** back to how it was
right after import, so they can try it as a Student before class: every window (and its
**Access Code**, **Make-up Sittings**, extensions, lockouts) back to unscheduled, and every
attempt or submission Students made — including one made while staff **impersonated** a real
Student, which would otherwise use up that Student's one attempt — deleted, not **voided**.
The content and its Versions stay. Refused while results are **released**; once anyone has
made an attempt, staff see who will lose what and type the title to confirm. It cannot be undone.

### Trace Question (เขียนผลลัพธ์ของโปรแกรม)
A **Graded Quiz** question showing a complete program; the Student types, line by line,
what it prints. Scored by comparing lines with the verified expected output — never by
running the Student's text. Partial credit follows how much of the expected output appears
in order, with a per-question **floor** below which nothing is earned, so one
misunderstanding (which usually spoils one or two lines) costs a real share of the points.

### Graded Quiz Version (รุ่นของ Quiz)
A Graded Quiz's questions as imported at one time. Before anyone has sat it, re-importing
replaces it freely. Once an attempt exists, a re-import is accepted only if the **shape**
is unchanged (same questions, types, choices, programs, blanks) — it may change only what
**grading** uses (correct choice, accepted answers, expected output, points, scoring,
explanations, rubric). Each such change is a new Version and re-grades every
auto-graded answer; earlier scores stay in history and staff's per-Student overrides stand.
A Version must pass **verification** (every program it shows runs as claimed, with a
stable result) before Students can sit it.

### Graded Quiz Category Score (คะแนนหมวด Quiz)
One number per Student summarising every **released** Graded Quiz of the Course, shown in
its own section of the **Gradebook** and **Scorebook** beside each Quiz's raw score. Each
Quiz is taken as a percentage (no counted attempt = 0%); the Course's lowest **N**
percentages are dropped; the rest are summed as raw points over their full marks and
scaled to the Course's chosen total (e.g. 10). Of two equal percentages the one with more
full marks is dropped first. A short answer still unreviewed when results are released
counts 0 until it is — the Gradebook, its export and the Scorebook say which Quizzes still
have answers waiting and mark the Category Score as not yet final. A Graded Quiz not yet released counts for
nothing — it is neither shown to Students nor included. Set per Course, independent of
the Syllabus's **Assessment Components**.

### Variant (ชุดข้อสอบ)
One of several versions of a **Graded Quiz** question (e.g. the same program with two
lines changed, so its output differs). Each Student gets one Variant per question, drawn
at random when their attempt starts and fixed for that attempt. A **Make-up Sitting**
draws the Variant fewest counted attempts have used, since a late sitter can learn the
others from classmates. Choice and question order are likewise drawn once per attempt;
reports name choices by their text, never by the shuffled letter.

### Attempt Event (เหตุการณ์ระหว่างสอบ)
Something noted during a **Graded Attempt** for staff to weigh — a blocked paste into a
written answer, or the Student leaving the page (switching tab or window). Shown to staff
and exported; it never changes a score by itself. These deter rather than prevent; the
room, the **Access Code** and **Variants** are the real safeguards.

### Lab
A graded lab exercise of a **Course**, separate from **Problem** (a sixth **Course Feature**). A Student uploads the files the Lab asks for and a background check scores part of its rubric; **Course staff** score the rest by hand. It follows a Problem's **Submission Window** (Due Date → late, Close Date → refused) and may carry a **Week** label.
_Avoid_: Lab assignment, Problem (a Problem is graded at once through the code runner, by test cases only)

### Lab Pack (ชุดตรวจ Lab)
The instructor's file that says how a **Lab** is checked: the files a Student sends, the checking steps, the hints (code observations that never score; each may name the rubric item it informs, and is shown under it while scoring) and the rubric, with sample submissions (**Fixtures**) and their expected results. Uploading one creates a new **Lab Version**.
_Avoid_: grader pack, pack id

### Lab Version (รุ่นของ Lab)
One upload of a **Lab Pack** into a **Lab**, numbered by the system. It can be used only once every **Fixture** gives its expected result.
_Avoid_: pack version

### Fixture (ตัวอย่างทดสอบชุดตรวจ)
A sample submission in a **Lab Pack** together with the result it must get, used to prove a **Lab Version** checks correctly before Students are checked with it.

### Lab Submission (การส่ง Lab)
One upload of a **Lab**'s files by a Student — or, for a **Project Milestone** sent from GitHub, one press of ส่งงาน by a **Team** member, which records the commit the tag points at then and belongs to every member the Team had. A Student may send again until the **Close Date**; their latest Lab Submission (their Team's latest, for a Milestone) is the **Counted Lab Submission** — late or not. Late is a flag only; it never lowers a score by itself.
_Avoid_: Submission (that is a Problem's)

### Lab Manual Score (คะแนนผู้สอนของ Lab)
The points **Course staff** give by hand for the manual part of one rubric item of one **Lab Submission**. It belongs to that submission: a newer submission is waiting to be scored again (the earlier points shown for reference). A new **Lab Version** keeps it while the rubric item keeps its id and its manual full marks; otherwise it is cleared, kept in history, and waiting again.

### Lab Window (ช่วงส่ง Lab)
When a **Lab** takes **Lab Submissions** from one **Group** (or from Students with no Group): an opening instant, a **Due Date** and a **Close Date**, read by the same **Submission Window** rule as a Problem. A Student sees the Lab once their current Group's Lab Window has opened; it can open only on a **Lab Version** whose **Fixtures** all passed. The Lab's **Week** is a label only — **Released Week** does not gate it.

### Lab Extension (ขยายเวลาส่ง Lab)
A **Lab Window** set for one Student, with a reason, that replaces their Group's for that **Lab** (illness, moving to another lab day). On a **Project Milestone** staff may give one to a whole **Team** instead: every member is judged by the Team's, over their Group's and over a member's own.
_Avoid_: make-up (that is a Graded Quiz's **Make-up Sitting**)

### Lab Result Release (การประกาศผล Lab)
The moment a manager makes a **Lab**'s **Lab Manual Scores** and totals visible to Students. Before it a Student sees the automatic check of their own submissions only, and "waiting for staff" for the rest; the **Gradebook** and **Scorebook** include only released Labs. Only Admin and the course's Instructors score, release and extend a Lab — a TA does not.

### Lab Category Score (คะแนนหมวด Lab)
One number per Student combining their released **Labs** that are not **Project Milestones**, by the same rule and the same kind of Course setting (scale to X, drop the N lowest) as the **Graded Quiz Category Score**, set apart from it.

### Project Category Score (คะแนนหมวด Project)
One number per Student combining their released **Project Milestones**, by the same rule and the same kind of Course setting as the **Lab Category Score**, set apart from it (e.g. Labs 45 raw → 10, Project 100 raw → 15).

### Project Milestone (Milestone ของโปรเจกต์)
A **Lab** marked as part of the Course's team project (SecureGate M1–M7), so it counts toward the **Project Category Score** instead of the **Lab Category Score**. Work is sent by a **Team** from its GitHub repository, but every score is kept per Student: the team's points, plus any rubric item judged on the Student's own commits (only commits GitHub ties to their **GitHub Link** count — an unknown author counts for no one), then the **Pack Penalties**, then their **Milestone Deduction**.
_Avoid_: Project (alone, for one milestone), Assignment

### Pack Penalty (หักทั้งงาน)
A rule in a **Lab Pack** that takes a fixed share off a submission's whole score (automatic and staff points together) when its condition holds — e.g. "the build of the Student's code has a warning → 20% off". Unlike a rubric item it never adds points, and staff cannot waive it; a wrong one is fixed by a new **Lab Version**. For a **Project Milestone** the team's score is the score after its Pack Penalties, and each Student's **Milestone Deduction** is taken from that.

### Team (ทีม)
The Students of a **Course** who do its **Project Milestones** together — usually 2, from 1 to 3. Staff create Teams (from the pairs Students hand in during week 1); a Student is in at most one Team per Course, and every member is in the same **Group**. A Team lasts the whole term; staff may move a Student, which affects only later work — a **Lab Submission** already sent stays with the members it had when sent.
_Avoid_: Group (that is a section of a Course), กลุ่ม (for a Team)

### GitHub Link (การผูกบัญชี GitHub)
A Student's proven GitHub account: they sign in with GitHub from the platform, which records the account's fixed number and its username — never a username typed by hand, and never a token. One account belongs to at most one Student; staff may remove a link. Staff download the linked usernames to invite Students into the Course's GitHub organization themselves.

### Milestone Check
A **Graded Quiz** of the kind *check*, tied to exactly one **Project Milestone**: a short individual check (2–3 questions, about 10 minutes in class) on the structure that Milestone requires of every team. It is sat like any Graded Quiz (**Sitting Window**, **Access Code**, **Make-up Sitting**); its multiple-choice and trace questions are scored automatically and a short question, if any, is not scored (as in an **Exit Ticket**). It never counts toward the **Graded Quiz Category Score** — its score only decides the Student's **Milestone Deduction**, once their Sitting (and any Make-up) has closed; until then the Milestone shows "waiting for the Milestone Check".

### Milestone Deduction (ส่วนลดรายบุคคล)
The share taken off one Student's score for one **Project Milestone**: 0%, 10%, 20% or 30%. Half or more on the **Milestone Check** fixes it at 0%; less than half, or not taking it, sets 30%, which staff may lower to 20%, 10% or 0% with a reason (e.g. sick leave). The Student's score is the team's score × (1 − the deduction). A Student sees their check score, deduction and reason once the Milestone's result is released.

### Runner Identity (รุ่นเครื่องตรวจ)
The compiler and tool versions the checking machine runs, recorded on every checked **Lab Submission** and **Fixture** result. When it changes, each **Lab**'s current **Lab Version** has its Fixtures checked again; one that no longer passes keeps its open **Lab Windows** but cannot open new ones until a manager acts.

A **Graded Quiz** Version is not checked again by itself: when the compiler or Valgrind differs from the one it was verified on, it cannot open a new Sitting until a manager verifies it again; a difference in the image alone only warns. A Sitting already scheduled still opens, with a warning to staff.

### Last Seen Runner Identity (รุ่นเครื่องตรวจล่าสุดที่เห็น)
The **Runner Identity** the system last read from the checking machine, with when. It stands in for the live one when the machine can't be reached, so a Sitting can still open — unless what was last seen already differs from the Version's.
