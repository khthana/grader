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

- **Isolation between jobs:** each concurrent job slot has its own two uids (build,
  run) and a group only they share. The job folder belongs to the build uid, mode
  0750 with the slot's group, under `/var/runner/jobs` (0711 — no listing), and is
  deleted when the job ends. (Not 0700, as first planned: the run uid has to read and
  execute the build. The group holds only the slot's two uids.) After every step all
  processes of the step's uid are killed, so nothing a step started (`setsid`
  included) outlives it. After the job, what its uids left in the world-writable
  folders (`/tmp`, `/var/tmp`, `/dev/shm`, `/dev/mqueue`, `/run/lock`) and their SysV
  IPC objects are deleted, since the next job in the slot gets the same uids.
- **No leftovers between tests:** compile steps (`write: true`) run as the build uid
  and may write to the job folder. Program steps run as the run uid, which can read
  and execute the build but not write the folder, so a program can't change the
  compiled binary or leave files for the next test. This replaces the spec's
  read-only mount. A program writes scratch files to the container's `/tmp`
  (umask 077); whatever the slot's uids left in `/tmp`, `/var/tmp` or `/dev/shm` is
  deleted with the job folder.
- **Kept from ADR 0015:**
  - a seccomp filter that refuses Internet sockets
  - each step in its own process group, killed when the step ends
  - time and output limits, with output read as a stream
- **Resource limits:**
  - `RLIMIT_NPROC` per uid (64)
  - memory: the server polls the resident memory of the step uid's processes and
    kills them past `memory_mb` (default 512; 1024 for a `write` step). Not
    `RLIMIT_AS`: ASan reserves terabytes of address space. The container's
    `mem_limit` (1.5 GB) is the backstop — an OOM kill is reported as `memory`
  - the container's `pids_limit`
- **Privileges:** the server runs as root inside the container with only `SETUID`,
  `SETGID`, `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `KILL` (and `no-new-privileges`); every
  compiler and program process drops to its uid before exec. `/verify` drops to the
  `verifier` user (uid 10001). The root server never opens a path in a folder a
  sandboxed uid can write (a planted symlink would be followed as root): output is
  read from pipes (`/run`) or unnamed temp files (`/verify`).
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
- `/tmp` is shared by the job slots running at once. A program's files there are
  private (umask 077) and deleted when its job ends, but a program can take a name
  another job's program then fails to create. That needs both to be running at the
  same moment, and only fails that test.

## Amendment (2026-12-02): one line and one token for `/verify` and `/run`

The spec's designer accepted the merged service on four conditions. Three are met;
the fourth stays rejected for the reason above.

- **One line (spec §3.5).** `/verify` and `/run` now share the `RUNNER_CONCURRENCY`
  slots and one waiting line, best priority first: `verify` > `lab` > `regrade`.
  Same priority = first come. `/verify` always waits as `verify`. A `/run` job says
  its own `priority` (default `lab`): a Lab's Fixtures check sends `verify`, a
  Student's submission `lab`, a regrade (#165) `regrade`. Past `RUNNER_QUEUE_MAX`
  waiting, a job gets 429, except a `verify` job, which is never refused (an
  instructor importing a quiz waits instead of failing). The old fixed "two
  `/verify` builds at a time" is gone.
- **One token.** `/verify` needs the same Bearer `RUNNER_TOKEN` as `/run`; unset =
  every request is refused. The service is still reachable only on the internal
  `verifier-net` (never published). The app, the lab-worker and the verifier all
  read the token from `.env`, and Compose refuses to start without it.
- **Generic `/run`.** It was already generic. The Quiz Verifier still runs its
  checks itself; making it a client of `/run` is the next step
  (`CHANGE_Quiz_Verifier_Runner.md`).
- **The Docker socket stays unmounted.** Mounting `/var/run/docker.sock` would let
  any bug in the Runner become root on the VPS. The in-container sandbox above
  passes R1–R10 without it.

### Hardening added with the amendment

- **The OOM killer takes a step, never the server.** Before exec, every process the
  server starts (each `/run` step and each `/verify` compile and run) sets its
  `oom_score_adj` to 1000. Raising it needs no capability. If the container runs out
  of memory, the kernel kills a Student's program first.
- **The disk can't fill.** Each step has `RLIMIT_FSIZE`: 16 MB for a program step,
  64 MB for a write (build) step. `/verify` already had 64 KB for a run and 64 MB for a
  compile. Every folder a step can write is a sized tmpfs in Compose:
  - `/tmp` (256 MB, exec, because `/verify` builds and runs there);
  - `/var/tmp` (64 MB);
  - `/run/lock` (1 MB);
  - `/var/runner/jobs` (512 MB, exec);
  - `/dev/shm` (`shm_size` 64 MB).

  tmpfs counts toward `mem_limit`. `verifier/sandbox-flags.ts` holds the same options
  for the Docker tests, and a test checks the two against each other.
- **A fresh environment.** Every process the server starts gets only `PATH`,
  `HOME=/tmp` and `LANG=C.UTF-8`. The server's own environment, `RUNNER_TOKEN`
  included, never reaches a child.
- **tini is PID 1.** A killed step's orphans (a fork bomb's children) are re-parented
  to PID 1. While nothing reaps them, the zombies count against their uid's
  `RLIMIT_NPROC`, so the next job in that slot can't fork. LeakSanitizer then fails,
  because it can't start its tracer thread. The server can't reap them itself:
  `waitpid(-1)` would also take the exit status of a step running in another slot.
- **More acceptance tests:**
  - a leak gives `ERROR: LeakSanitizer` (it works: the run uid can read the binary,
    so the process stays traceable by its own thread);
  - an uninitialised read makes Valgrind exit 99;
  - R5 covers TCP, UDP and IPv6, plus a connection from a program (and from bash and
    Python) to another service on the Runner's network that the container itself can
    reach.
- **Same toolchain as the Students.** `/health` reports g++ 13.3.0
  (`13.3.0-6ubuntu2~24.04.1`) and Valgrind 3.22.0 (`1:3.22.0-0ubuntu3`). These match
  the course Dev Container (`oop-cpp-examples/.devcontainer`: `ubuntu:24.04` + `g++`
  `valgrind`), checked on 2026-12-02, and libasan8 / libubsan1 match too. The Dev
  Container's base isn't pinned by digest, so a later Ubuntu point release can drift.
  The docker test pins the g++ package version and fails if it changes.

### R15 — the container runs out of memory (#183)

The `oom_score_adj` setting above is only half of R15. The other half is seeing the
kernel actually do it. `verifier/runner.test.ts` ("R15: a full container kills the
step, never the server") starts a second container from the same image with the
Compose service's options (`verifier/sandbox-flags.ts`) except memory: 600 MB and no
swap. A program step given `memory_mb: 1024` (so the server's own poll would stop it
only past 1024 MB) allocates 800 MB and writes every page. The test checks that:

- the step comes back `killed: "memory"`, exit 137;
- the server's PID and start time (`/proc/<pid>/stat`, read as root with
  `docker exec`) are the same before and after;
- `/health` still answers and the next job runs.

The container is smaller because at 1.5 GB the server's poll stops a step before the
kernel would. The kill order itself is pinned by the test "every step is the OOM
killer's first pick (oom_score_adj 1000), the server is not".

### R16 — nothing a step leaves behind survives it (#184)

After every step (and again when the job ends) the server cleans the step's uid. It
forks a child that becomes that uid and sends `kill(-1, SIGSTOP)`, then
`kill(-1, SIGKILL)`. Stopping first means a process forking in a loop can't make new
children between the kills. The rounds go on until the uid has no live process, for
at most 2 s (with one last count 50 ms after the final round, so processes still
dying aren't counted); the routine reports whether the uid is clean, and logs the uid
and the number of processes left when it isn't. It used to try 20 times, 10 ms apart, and give
up without a word. Closing a slot whose uid stays dirty is #185.

A zombie isn't a live process: counting a uid's processes skips state `Z` (and
`X`). tini, PID 1, reaps them, so a zombie waiting for it no longer makes a clean
uid look dirty.

`verifier/runner.test.ts` ("R16: nothing a step leaves behind reaches the next step
or job") starts each leftover kind, tagged with a random marker, from a program step
and from a write step:

- a `setsid` process still holding the step's stdout (the server mustn't wait for
  its EOF);
- a double-forked daemon;
- a process with `trap '' TERM HUP`;
- an endless forker.

Each step ends at once. The test reads the container's process table as root with
`docker exec` (a Python `/proc` reader; the image has no `ps`) and expects no live
process of the leftover's uid while the job's next step runs as the slot's other uid,
and none of any slot uid after the job and after the next job. A control test shows
the reader does see a running step's process. Ten jobs of
endless forkers in a row leave no zombie of any slot uid.

### A slot whose uids can't be cleaned is closed (#185)

When a clean-up of either slot uid (after one of the job's steps, or at the job's
end) still finds processes after 2 s, the slot is **closed** once the job ends: it takes no new job, and waiting jobs keep their
priority order on the open slots. A background thread cleans each closed slot's uids
again every 60 s and reopens the slot once they're clean. `/health`'s `runner` gains
`closed`. Closing and reopening are logged with the slot and the number of processes
left, never a file's contents.

Why close the slot instead of restarting the server at once: a restart would fail
every job running in the other slot, while a closed slot only slows the Runner down.
A leftover process can't reach anything on its own uid while no job runs there.

When the last open slot closes, the server logs it and exits with status 1, a second
later so the job's reply still goes out; from then on no slot reopens, since a job
started then would die with the server. Compose's `restart: unless-stopped` brings
it back, and a new container has no leftover process.

Two test-only settings make this testable. Compose sets neither, and a test checks
that:

- `RUNNER_TEST_STUCK_UIDS_FILE` names a root-owned file of uids the clean-up treats
  as never clean (a file, not a list in the environment, so a test can clear it while
  the server runs);
- `RUNNER_TEST_RECHECK_S` sets the re-check interval.

`verifier/runner.test.ts` ("a slot that can't be cleaned is closed, re-checked,
reopened") checks three things:

- a job on the stuck slot closes it, and jobs still run on the other slot;
- clearing the file reopens it;
- with every slot stuck, the container stops.
