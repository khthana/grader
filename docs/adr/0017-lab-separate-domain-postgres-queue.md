# 17. A Lab is its own domain, checked through a Postgres queue by a `lab-worker` service

Date: 2026-12-01

## Status

Accepted

## Context

Students upload Lab files (for example `lab1.cpp`). A Lab is scored by a rubric with an
automatic part and a manual part for each item. The rubric comes from an instructor's
Lab Pack, which can change during the term. One submission takes 15–25 s or more to
check, and about 100 Students submit at the end of class.

Programming Assignments (Problems) already have Weeks, due/close dates and Submissions.
A Submission has a single Effective Score (`COALESCE(manual_score, points_earned)`) and
is graded synchronously through Piston in `/api/grade`. The repo has no background jobs
yet. Everything time-based is derived when it is read.

## Decision

1. **A Lab is a new domain, not a Problem Type.** It is a sixth Course Feature and only
   available in C++ courses. The Problem score model breaks for a Lab:
   - a Lab has per-item manual scores, each tied to one submission
   - its rubric changes with each Lab Version
   - it is checked in the background, not in the request

   Like ADR 0014, a Lab reuses existing rules instead of copying them:
   - `submissionWindow` (due → late flag, close → refused; no separate late policy)
   - Group windows (`roundWindow`), with a per-Student **Lab Extension** that replaces
     the Group's window
   - `categoryScore` for the **Lab Category Score**
2. **A Lab owns its Lab Versions.** Each pack upload is a new Version, and the system
   numbers it. A Version is usable only when all its **Fixtures** pass. A new Version
   re-checks every Counted Lab Submission. There is no shared, hand-versioned pack
   library: the GitHub Grader, its only other user, isn't built.
3. **The queue is a table in Postgres.** A separate Compose service, **`lab-worker`**,
   runs it. It uses the app's image and runs a worker script.
   - It claims runs in priority order: Fixtures > Student submissions > regrade.
   - It calls the Runner (ADR 0016) and stores the result.
   - It puts a run stuck in `running` back in the queue.
   - Each Student has at most one queued run per Lab. A newer upload supersedes the
     queued one.
   - When the Runner Identity changes, it re-checks each Lab's current Version against
     its Fixtures.

## Considered Options

- **A Problem Type `lab`.** Rejected.
  - It would need "unless lab" branches through Submission, Effective Score, the
    Review workbench and `/api/grade`.
  - Its manual score is per rubric item and per submission, which a single
    `manual_score` can't hold.
- **A worker inside the Next app process** (`instrumentation.ts`). Rejected.
  - It ties checking to the app's lifecycle.
  - Several app instances would each run a worker.
- **The queue held by the Runner, in memory.** Rejected.
  - A restart would lose the queue.
  - The Runner would have to know about Labs, priorities and the database.

## Consequences

- Compose gets a seventh service, `lab-worker`, on `verifier-net`.
- The app stays request/response. A Student's page polls for its queue position and
  result.
- The worker claims a run with `UPDATE … WHERE status = 'queued' … RETURNING`, not
  `SKIP LOCKED`. This is the same claim-once pattern as `gradeOnce`, and pg-mem can run
  it in tests.
