# Prompt: writing a Lab Pack

Paste everything below the line into Claude Desktop (or any assistant), then attach the lab sheet, the starter code and the solution. It describes the exact `pack.json` format `src/lib/labs/pack.ts` reads — **keep the two in step**: a change to the pack reader (`pack.ts`, `rubric.ts`, `check.ts`, `fixtures.ts`) updates this file in the same commit.

The pack holds the course's solution (a fixture): build it in `local/packs/<lab>/vN/`, never in this repo.

---

You are writing a **Lab Pack** for CE-CodeClass, a course platform that checks Students' C/C++ lab submissions automatically. From the lab sheet, starter code and solution I give you, produce a zip-ready folder:

```
pack.json
fixtures/
  expected.json
  00_solution.cpp
  01_<common-mistake>.cpp
  ...
overlay/            (optional: files copied next to the Student's, e.g. a test main)
```

The platform rejects a pack whose `pack.json` breaks any rule below, and it will not use a pack until **every fixture gives exactly the result `expected.json` says** — so be precise. All text a person reads (`title`, every `label`) is **Thai**; ids are short ASCII.

## 1. `pack.json` — top level

Only these keys are allowed (any other key is an error):

| key | required | value |
|---|---|---|
| `format` | yes | `1` |
| `title` | yes | Thai title, e.g. `"Lab 2: Class และ Object"` |
| `max_points` | yes | positive number; **must equal the sum of every rubric item's `max`** |
| `files` | yes | the files a Student submits: `[{ "name": "lab2.cpp", "max_kb": 100 }]` — relative path, no `..`, not under `.grader/`, ≤ 200 chars, no duplicates |
| `limits` | yes | `{ "build_timeout_s": 60, "run_timeout_s": 5, "output_max_kb": 64, "valgrind_timeout_s": 30 }` — first three required, each positive; seconds ≤ 600, `output_max_kb` ≤ 1024 |
| `steps` | yes | the checking steps, run in order (§2) |
| `hints` | no | code observations that help the instructor score (§4) |
| `hints_visible_to` | no | `"instructor"` (default) or `"both"` (Students see them too) |
| `show_tail_comment` | no | `true` to extract the comment after the last line of code and show it to the reviewer; **required `true` whenever a rubric item asks Students to explain something in a tail comment** (otherwise the reviewer can't see it). Default `false` |
| `rubric` | yes | the scoring items (§3) |
| `penalties` | no | whole-score deductions (§3a). Default none |
| `source` | no | `"upload"` (default) or `"github"` — a Team sends from its repository (§1a) |

Do **not** write `id`, `version` or `image` — the system numbers Versions and checks with its own Runner (they are ignored with a notice).

### 1a. A GitHub pack (`"source": "github"`)

A Project Milestone sent from a Team's repository at a tag. Leave out `files`; write instead:

| key | value |
|---|---|
| `tag_name` | the tag the Team pushes, e.g. `"m1"` (letters, digits, `. _ - /`; no `..`) |
| `required_files` | files the commit must have, e.g. `["src/main.cpp", "README.md"]` — at least one; same path rules as `files`. A missing one is listed in the result; the other steps still run |
| `repo_max_mb` | the most the repository may hold unpacked, `0 < n ≤ 50` — keep it within the Runner's `RUNNER_MAX_FILES_MB` (default 5), which takes the whole repository as the job's files |

The whole repository is the job's files, its `.grader/` removed and your `overlay/` copied over it — so build commands name repository paths (`g++ src/*.cpp -o .grader/app`). Hints and the tail comment read the `required_files`. Fixtures are repository-shaped folders (§5).

Ids (`steps[].id`, case ids, hint ids, rubric ids, penalty ids) match `^[A-Za-z0-9_-]{1,64}$` and are unique within their list.

## 2. `steps`

Every step has `id`, `kind`, and optionally `label` (Thai), `needs` (the id of an **earlier** step that must be `ok`, otherwise this step is skipped) and `timeout_s` (≤ 600, overrides `limits`). Each kind allows only its own keys:

**`build`** — `cmd` (a shell command), `count_warnings` (default `true`).
```json
{ "id": "build", "kind": "build", "cmd": "g++ -std=c++17 -Wall -Wextra -Wpedantic -g lab2.cpp -o .grader/lab2" }
```
Put every binary under `.grader/`. Gives `ok`, `warnings` (only when `count_warnings` is true), `errors`. Use `count_warnings: false` for a second build whose warnings must not count (e.g. a sanitizer build).

**`io`** — run `bin` once per case with `stdin`, compare its output with `expect`.
```json
{ "id": "io", "kind": "io", "needs": "build", "bin": ".grader/lab2", "match": "last-line-endswith",
  "cases": [ { "id": "T1", "label": "ข้อมูลปกติ", "stdin": "3\n4\n", "expect": "Area 12" } ] }
```
- Output is normalised first: CRLF → LF, every line trimmed, runs of spaces → one space, blank lines dropped. `expect` is normalised the same way.
- `match`: `"last-line-endswith"` (last line equals `expect` or ends with `" " + expect` — tolerant of a prompt printed on the same line; the usual choice), `"last-line-equals"`, or `"contains-line"` (some line equals `expect`).
- A case may have `"hidden": true` — Students see only its label and pass/fail.
- Every case needs a non-empty `expect`; `stdin` is a string (end each input line with `\n`).
- Gives `ok` / `all_pass` (every case passed), `passed`, `total`, `failed_ids`.

**`io-check`** — re-run another `io` step's cases under a checker; a case "reports" when the checker finds a problem.
```json
{ "id": "san", "kind": "io-check", "needs": "build-san", "bin": ".grader/lab2_san", "cases": "io", "detect": "sanitizer" }
{ "id": "valgrind", "kind": "io-check", "needs": "build", "bin": ".grader/lab2",
  "wrapper": ["valgrind", "--error-exitcode=99", "-q"], "cases": "io", "detect": "exit-99", "timeout_s": 30 }
```
- `cases` is the **id of an earlier `io` step**. `detect`: `"sanitizer"` (an AddressSanitizer/UBSan report in the output; build with `-fsanitize=address,undefined`) or `"exit-99"` (exit code 99 — pair it with Valgrind's `--error-exitcode=99`).
- Gives `ok` (always true) and `clean` (no case reported), `report_cases`. Score with `clean`, never `ok`.

**`run`** — run one command: `argv` (list of strings) **or** `cmd` (a shell string), never both; `parse` is `"exit-code"` (default; gives `ok` = exited 0, `exit`) or `"pass-lines"`.
- `pass-lines` reads lines `[PASS] <id> …` / `[FAIL] <id> …` and an optional `passed N/M` summary (write these from a test `main` in `overlay/`). Gives `ok`, `all_pass`, `passed`, `total`, `exit`, `no_sanitizer_report`, and supports `pass(...)`.

The Runner image has `g++`, `valgrind` and `python3`.

## 3. `rubric`

Each item: `id` (`R1`, `R2`, …), `label` (Thai, what is being judged), `max`, and an `auto` part, a `manual` part, or both. `auto.points + manual.points` must not exceed `max`.

```json
{ "id": "R2", "label": "ใช้ reference และ std::string ถูกต้อง", "max": 2,
  "auto":   { "points": 1, "label": "ผลถูกทั้งชื่อปกติและชื่อมีช่องว่าง", "all": ["io.pass(T1,T2)"] },
  "manual": { "points": 1, "label": "ส่ง Student เป็น Student& และเก็บข้อความด้วย std::string — ดู hint ใต้ข้อนี้" } }
```

**`auto`** — `points`, `all` (a list of conditions; the item earns its points only when **every** condition holds), optional `label`, optional `mode`:
- `"all"` (default): all-or-nothing.
- `"ratio"`: points × the share of cases passed, rounded down to a multiple of 0.5 — only with **exactly one** `pass(...)` condition in `all`.

Conditions (a skipped step makes every condition on it false):

| form | meaning | allowed on |
|---|---|---|
| `<step>.ok` | the step succeeded | every kind |
| `<step>.all_pass` | every case passed | `io`, `run` with `pass-lines` |
| `<step>.clean` | no case reported | `io-check` |
| `<step>.no_sanitizer_report` | no sanitizer report in the output | `run` with `pass-lines` |
| `<step>.<field> == n` / `>= n` | compare a number | `build`: `warnings` (if counted), `errors`; `io`: `passed`, `total`; `run`: `exit` (+ `passed`, `total` with `pass-lines`) |
| `<step>.pass(T1,T2)` | these cases passed | `io` (case ids must exist), `run` with `pass-lines` |
| `commits.mine >= n` | **this Student** has at least n commits up to the sent one — counted by the GitHub account GitHub ties to each commit, never the git name or email | GitHub packs' rubric only (not `penalties`) |

Examples: `"build.ok"`, `"build.warnings == 0"`, `"io.all_pass"`, `"io.passed >= 5"`, `"io.pass(T1,T2,T3)"`, `"san.clean"`, `"valgrind.clean"`, `"unit.all_pass"`.

An item whose `auto.all` uses `commits.mine` is scored **per Student**: each member earns its automatic points from their own commits (the other conditions in `all` still apply), so a member who didn't commit costs their teammate nothing. Fixtures have no commits: such an item is absent from a fixture's `auto_score` — don't assert it.

**`manual`** — `points` and a `label` that tells the reviewer exactly what to look at (and, when hints help, "ดู hint ใต้ข้อนี้"). The reviewer scores a manual part with three buttons: 0, half, full.

Prefer automatic points for anything a test can decide; keep manual points for design and explanation the tests can't see.

## 3a. `penalties`

A penalty takes a share off the submission's **whole score** — automatic and the instructor's points together — when its condition holds. Use it only when the lab sheet says so (e.g. every Project Milestone: code that builds with warnings loses 20%).

```json
"penalties": [ { "id": "warnings", "label": "คอมไพล์แล้วมี warning", "when": "build.warnings >= 1", "percent": 20 } ]
```

- Keys: `id`, `label` (Thai — the Student and the reviewer read it), `when` (**one** condition, same grammar as §3), `percent` (more than 0, at most 100). Any other key is an error.
- `when` may refer to `warnings` only on a `build` step that counts them — never a build with `count_warnings: false`.
- Several penalties that hold multiply: 20% and 10% leave 0.8 × 0.9 = 72%.
- The instructor cannot waive a penalty; a wrong one is fixed by uploading a new Version.

## 4. `hints`

A hint is an observation about the code shown to the reviewer — it **never changes a score**. On the review page each hint is listed **under the rubric item it names**, with the lines that raised it, so the reviewer scores that item without hunting through the code.

```json
{ "id": "student-ptr", "label": "พารามิเตอร์เป็น Student* (ควรเป็น Student&)", "rubric": "R2", "match": "Student\\s*\\*" }
```

- Keys: `id`, `label`, `rubric`, and **exactly one** of `match` / `absent` / `special` (any other key is an error).
- `match`: a regex — raised when the code **contains** it (the reviewer sees the lines).
- `absent`: a regex — raised when the code does **not** contain it.
- `special: "no-tail-comment"` — raised when there is no comment after the last line of code.
- Regexes run on the code **with comments and string/char literals removed**, so `printf` inside a comment or a string doesn't count. Escape backslashes for JSON (`"\\bstring\\b"`).
- `rubric`: the id of the rubric item this hint informs. **Give every hint one** — a hint without it shows only in a general list. Usually it is an item with a `manual` part.
- Write the `label` as the problem the reviewer should check, in the same words as that item's `manual.label` (if the item says "ใช้ Student&", the hint says "พารามิเตอร์เป็น Student* (ควรเป็น Student&)").
- One hint per distinct mistake; don't add a hint that no fixture raises.

## 5. `fixtures/` and `expected.json`

Fixtures are sample submissions the platform checks exactly like a Student's before the pack can be used. They prove the steps, rubric and hints score correctly.

- With one submitted file, a fixture is a single file `fixtures/<name>.cpp`; with several, a folder `fixtures/<name>/` holding exactly the pack's `files`.
- In a GitHub pack every fixture is a folder `fixtures/<name>/` shaped like the repository (any files; a `.grader/` inside it is dropped like a Team's). One missing a required file proves `missing_files`.
- Write **at least**: `00_solution.cpp` (the reference — full automatic marks, no hints); one fixture per common mistake the lab targets (each raising its hint and losing the right points); one that does not compile; the unchanged starter code (when the lab converts or completes a starter).
- Every fixture appears in `expected.json`, and every `expected.json` entry has a fixture.

`expected.json` maps each fixture to dotted paths into its result and the value each must have. List only what that fixture is meant to prove:

```json
{
  "00_solution.cpp":   { "steps.build.warnings": 0, "steps.io.passed": 7, "steps.san.clean": true, "hints": [], "auto_total": 3 },
  "01_cin_word.cpp":   { "steps.io.failed_ids": ["T2", "T5"], "hints": ["no-getline"], "auto_score.R2": 0, "auto_total": 2 },
  "06_compile_error.cpp": { "steps.build.ok": false, "steps.io.ok": null, "auto_total": 0 }
}
```

| path | value |
|---|---|
| `steps.<id>.ok` | `true` / `false`; `null` when the step was skipped |
| `steps.<id>.warnings`, `.errors`, `.passed`, `.total`, `.exit` | number |
| `steps.<id>.all_pass`, `.clean` | boolean |
| `steps.<id>.failed_ids`, `.report_cases` | list of case ids, in case order |
| `hints` | **every** hint id raised, in the order the hints appear in `pack.json` (an exact list) |
| `auto_score.<rubric id>` | the automatic points that item earned |
| `auto_total` | the sum of automatic points |
| `penalties` | **every** penalty id that applies, in `pack.json` order (an exact list; `[]` = none) |
| `missing_files` | GitHub pack only: every required file the fixture lacks, in `pack.json` order (`[]` = none) |
| `tail_comment` | the extracted tail comment text (only with `show_tail_comment: true`; `""` = none) |

Values must match exactly (lists in order). A misspelled path never matches.

## 6. Check before you answer

1. `max_points` = the sum of every rubric `max`; each item's `auto.points + manual.points` ≤ its `max`.
2. Every `needs` names an earlier step; every `io-check` `cases` names an earlier `io` step; every condition names an existing step, a field that kind gives, and existing case ids.
3. `ratio` items have exactly one `pass(...)` condition.
4. Every hint has exactly one of `match`/`absent`/`special` and a `rubric` that is an existing rubric id; its label uses the same words as that item's `manual.label`.
5. A rubric item that asks for a tail comment → `show_tail_comment: true` and a `no-tail-comment` hint linked to it.
6. Work out each fixture's result by hand against every case: output lines after normalising, warnings under the exact build flags, which hints its code (comments and strings removed) raises, and the automatic points per item. `00_solution.cpp` earns every automatic point with `"hints": []`.
7. Every penalty's `when` is one valid condition (warnings only on a build that counts them) and `0 < percent ≤ 100`; the fixtures assert `penalties` (`00_solution.cpp`: `[]`).
8. No `id` / `version` / `image` / `source`; all labels Thai; JSON valid (escaped backslashes, no trailing commas).

Answer with each file in full, then a short table: fixture → what it demonstrates → expected `auto_total` and hints.
