# 14. Graded Quiz is its own domain, separate from the Pre/Post Quiz

Date: 2026-11-30

## Status

Accepted

## Context

The weekly in-class quizzes (about 100 Students, 8 per term) are moving off paper. The
draft spec (`requirement/quiz.md`) extends "Quiz" with timed sittings, scores, four
question types, variants and shuffling. It also makes Pre-test and Post-test kinds of one
quiz file. CE-CodeClass already has a **Quiz** (ADR 0011): ungraded multiple choice, two
rounds over the same questions, per-Group windows, no timer, no shuffling. ADR 0011
rejected splitting Pre and Post into separate quizzes.

## Decision

1. **A Graded Quiz is a new domain, not a kind of Quiz.** It is sat once, timed per
   Student, scored, and counted in the grade. Almost every Quiz rule differs: rounds,
   timing, key release, the Gradebook, and shuffling. A shared table would put "unless
   graded" branches through the whole Quiz domain. The two share only pure pieces: the
   question renderer and parsing helpers. Pre/Post stays as ADR 0011 describes it. The
   importer rejects `kind: pretest/posttest` in format 2.
2. **Sitting Windows are per Group, like Round Windows, plus a per-Student timer.**
   Groups sit in different periods. A Student's deadline is the earlier of start + time
   limit and the window's close.
3. **Unlike a Quiz, a Graded Quiz allows per-Student exceptions.** These are Extend,
   Void and Make-up Sitting. A score that counts toward the grade cannot be handled by
   moving the Student to another Group.
4. **Results are released manually, once, for everyone.** Releasing is not automatic
   and not per Group. Before release a Student does not see even their score. An early
   auto-graded score hints at the key while other Groups and Make-ups are still to sit.
   Written answers may also still be ungraded.
5. **After the first attempt, only grading data may change.** Grading data covers keys,
   accepted answers, expected output, points, scoring, feedback and rubric. Each change
   is a new Version and re-grades the auto-graded answers. The shape of the questions
   (questions, choices, programs, blanks) is locked, so existing answers always match
   the questions they answered.

## Considered Options

- **Extend the Quiz with a "graded" kind.** Rejected; see (1).
- **One session for everyone plus per-Student overrides (as in the spec).** Rejected.
  Groups already sit at different times, and the system models that with per-Group
  windows.
- **Automatic release after the last window closes.** Rejected. Ungraded written answers
  and Make-ups scheduled later would make an automatic release either too early or
  blocked indefinitely.
- **A free re-import with any change.** Rejected. Answers to a changed question can't be
  re-graded meaningfully.

## Consequences

- The Course gets a fifth Course Feature. The Gradebook and Scorebook exist while
  Programming Assignments or Graded Quizzes is on.
- A Graded Quiz's raw scores and its Category Score (percentages with the lowest N
  dropped, scaled to a set total) appear only after release.
- Format 1 (Pre-test JSON) stays the Quiz's format. Format 2 is the Graded Quiz's format.
