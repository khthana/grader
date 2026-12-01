# 16. The Verifier also runs Student code, as the Runner for Labs

Date: 2026-12-01

## Status

Accepted. Amends ADR 0015 ("it never runs Student text").

## Context

Labs (#157) check Student C++ uploads with the course toolchain (g++ 13.3, ASan/UBSan,
Valgrind 3.22). Piston can't do that (ADR 0015). The draft spec
(`requirement/SPEC_Lab_Grader.md` §3) proposed a new Runner service that starts one
`docker run` per step, which needs the Docker socket. That means root on the host. The
VPS runs everything in one Compose stack on one machine.

Student code can't be trusted. The Runner must stop it from:

- reading another job's files,
- starving other jobs (fork bomb, memory, endless output),
- leaving files behind for the next test.

## Decision

The existing **Verifier** service is the Runner. It gains a second endpoint, `POST /run`.
It takes files and steps (argv, stdin, timeout), like spec §3.1. It knows nothing about
Labs, rubrics or scores. `/verify` stays as it is. Both endpoints share one sandbox:

- **Isolation between jobs:** each concurrent job slot runs as its own uid, with a
  job folder set to 0700 that is deleted when the job ends.
- **No leftovers between tests:** compile steps may write to the job folder. Program
  steps run as a uid that cannot write there, so a program can't change the compiled
  binary or leave files for the next test. This replaces the spec's read-only mount.
- **Kept from ADR 0015:**
  - a seccomp filter that refuses Internet sockets
  - each step in its own process group, killed when the step ends
  - time and output limits, with output read as a stream
- **Resource limits:**
  - `RLIMIT_NPROC` per uid
  - `RLIMIT_AS` for plain runs; ASan and Valgrind rely on the container's `mem_limit`
  - the container's `pids_limit`
- **Access:** a Bearer `RUNNER_TOKEN`, held only by the server. The service stays on the
  internal `verifier-net` only.

Step argv comes from the instructor's Lab Pack. There is no flag allow-list on `/run`:
the sandbox is the security boundary.

## Considered Options

- **One container per step through the Docker socket (spec §3).** Rejected.
  - It isolates best: its own memory cgroup, a read-only mount, nothing shared.
  - But any bug in the Runner becomes root on the VPS.
  - It also adds about 0.5 s to start each container. Lab 1 runs 23 steps, so that is
    10+ s per submission when 100 Students submit at the end of class.
- **A separate Runner service on the same sandbox code.** Rejected. It would be the
  same code and the same image in a second service, with nothing gained.
- **Rewrite `/verify` as a client of `/run`.** Deferred. `/verify` is in use and fully
  tested. What the two need to share is the sandbox, and they already share it.

## Consequences

- Isolation is weaker than one container per step. The jobs share the container's
  memory, so a Student's runaway ASan/Valgrind run can OOM-kill a job running alongside
  it. That job fails and is run again, and nothing leaks across.
- The Docker test (`npm run test:verifier`) adds the spec's acceptance tests R1–R10
  against `/run`. R6 becomes "the program step's uid can't write the job folder".
- The **Runner Identity** (toolchain versions) is reported by `/health` and recorded on
  every Lab result.
