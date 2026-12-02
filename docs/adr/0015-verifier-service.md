# 15. A separate Verifier service checks Graded Quiz programs at import

Date: 2026-11-30

## Status

Accepted

## Context

A Trace Question is scored by comparing text against an expected output, so the expected
output must be correct and **stable**. Undefined behaviour (for example reading an
uninitialised member, as in `qb1.cpp` of W3) can print different values from run to run,
or a different value at `-O2`. It can also pass a single run. The Piston engine that
grades Problems runs gcc 10.2. Students use g++ 13.3. Piston takes no compiler flags,
so it can't build with `-O2`, `-fsanitize` or `-Wall`, and it has no Valgrind.

## Decision

Add a **`verifier`** service to Docker Compose. It is built from the course image
(`oop-cpp`: g++ 13.3 and Valgrind 3.22) and exposes a small HTTP endpoint. The app calls
it **only when a Graded Quiz is imported**. It never runs Student text. For each program
it runs:

1. Compile with the file's flags.
2. Run twice and compare the outputs.
3. Rebuild at `-O2` and run.
4. Rebuild with ASan and UBSan and run.
5. Run under Valgrind.
6. Compare the result with the expected output.

Each run has no network, a time limit, a memory limit and an output limit. A Version that
fails verification cannot open a Sitting Window. The report records the compiler version
and the image digest.

Only **C++** is supported for now. In other Courses, Trace Questions and multiple-choice
`verify` claims are refused at import.

## Considered Options

- **Piston, steps 1, 2 and 6 only.** Rejected. It uses the wrong compiler version and
  has no sanitizer or Valgrind, so undefined behaviour like `qb1` may pass.
- **No Verifier; the instructor vouches for the key.** Rejected as the end state. It is
  accepted only while slices 1–3 ship before the Verifier.

## Consequences

- Compose has a sixth service, and its image must be kept in step with the course
  container.
- Adding C or Python later means adding that toolchain to the image. Python needs only
  steps 1, 2 and 6.

## Notes (#141, 2026-11-30)

- The course image can't be built from this repo, so the Verifier is built from the same
  digest-pinned `ubuntu:24.04` with the same packages (`g++` 13.3, Valgrind 3.22). apt
  packages can't be pinned by digest, so the "image digest" in a report is the base digest
  plus the installed toolchain package versions; the Verifier docker test fails on a
  g++ / Valgrind version drift.
- "No network" is enforced per process: each compiler and program process gets a seccomp
  filter that refuses Internet sockets, because the Compose network the Verifier shares
  with the app would otherwise let a program reach the app.
- A program the Verifier refuses (a flag outside its allow-list, a source too long) is
  `failed`; only an unreachable Verifier is `pending`.

## Notes (2026-12-01)

- Amended by ADR 0016: the Verifier also runs Student code for Labs through a second
  endpoint, `/run`. `/verify` is unchanged.

## Notes (2026-12-02) — fail-fast and a changed toolchain

From `requirement/CHANGE_Quiz_Verifier_Runner.md` v2.1 (which drops its v1 premise that
the Verifier ran on Piston).

- **Fail-fast in the Verifier, judging in the app** (#178). `/verify` stops a program at the
  first signal that needs no reading — a failed compile, exit ≠ 0, a kill (time, memory,
  output) — and reports the rest as skipped. Output that differs from the first run and
  sanitizer reports still run to the end: the rule for those stays in one place
  (`judgeProgram`), not copied into Python. A skipped step judges as failed, so the two
  sides drifting apart can only fail a program, never pass one. `/verify` takes no slot
  cap: after fail-fast a program ends in seconds, so a Lab job waits for one program,
  not a whole quiz.
- **A changed toolchain blocks opening, not taking** (decided here; built by #179–#181). A Version verified on another
  compiler or Valgrind can't open a new Sitting (409) until a manager verifies it again;
  a different image digest alone only warns, since every rebuild changes it and a deploy
  before class must not stop an exam. A Sitting already scheduled still opens, and a
  Student can still start — the first start on such a Version is logged and staff see a
  warning — because blocking starts would let a deploy during class stop the room.
- **The Verifier being down never stops an exam** (built by #179). Taking and grading a quiz need no
  Verifier, so opening a Sitting reads `/health` with a 2 s timeout and, when it can't,
  compares with the last identity seen (stored with its time): known different → 409,
  same or never seen → open with a warning.
