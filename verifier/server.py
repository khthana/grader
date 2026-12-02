#!/usr/bin/env python3
"""Verifier (ADR 0015, #141): runs a Graded Quiz's C++ programs the way the
course does — g++ 13.3, Valgrind 3.22 — so an expected output is known to be
right and stable before a Sitting Window may open.

`/verify` runs instructor programs, at import. It never compares against an
expected output: it reports what each step did, and the app judges it with the
same normalization it scores Students with.

It is also the Runner for Labs (ADR 0016, #158): `/run` takes files + steps —
argv from the instructor's Lab Pack, Student files — and reports each step. It
knows nothing about Labs, rubrics or scores.

  POST /verify  Bearer RUNNER_TOKEN; { source, flags, stdin?, check: "stdout" | "compile-ok" | "compile-error" }
  POST /run     Bearer RUNNER_TOKEN; { files: {path: base64}, steps: [{id, argv, stdin?,
                timeout_s, write?, memory_mb?}], output_max_kb?, stop_on_fail?,
                priority?: "verify" | "lab" (default) | "regrade" }
                → { identity, steps: [{id, exit, stdout, stderr, truncated, duration_ms, killed}] }
  GET  /health  → the toolchain (= Runner Identity) and the Runner's jobs running / waiting
  python3 server.py --cli   reads one /verify request on stdin, prints the reply (docker test)

The server runs as root in the container with only the capabilities it needs to
drop privileges (SETUID, SETGID, CHOWN, DAC_OVERRIDE, FOWNER, KILL). Every
compiler and program process runs as an unprivileged uid under a seccomp filter
that refuses Internet sockets (the container's internal-only Compose network
leads nowhere but the app anyway), in its own process group that is killed when
the step ends. A /verify run gets 5 s, a memory limit and 64 KB of output; a
compile gets 30 s. A /verify program stops at the first step that plainly fails
(a failed build, exit ≠ 0, a kill); the steps after it come back null (#178).

/run sandbox (ADR 0016): each concurrent job slot has its own build uid and run
uid, sharing a slot-only group. The job folder /var/runner/jobs/<random> (the
parent is 0711: no listing) belongs to the build uid, 0750, group = the slot's;
a `write` step (compile) runs as the build uid, any other as the run uid, which
can read and execute the build but not write the folder — so a program can't
change the binary or leave a file for the next step. /tmp is the container's
(umask 077 for program steps); whatever the slot's uids left there is deleted
with the job folder. After every step each slot uid's processes are killed.
A slot whose uids can't be cleaned is closed — no new job — and re-checked every
RECHECK_S; when the last open slot closes, the server exits (Compose restarts it).

/verify and /run share the RUNNER_CONCURRENCY slots and one waiting line,
ordered verify > lab > regrade (spec §3.5); both need the Bearer token, and the
service listens only on the internal Compose network.
"""
import base64
import binascii
import ctypes
import json
import os
import platform
import re
import resource
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8080"))
RUN_TIMEOUT_S = 5
COMPILE_TIMEOUT_S = 30
OUTPUT_LIMIT = 64 * 1024
# A sanitizer build is a few MB; the compiler's own messages are still read capped.
BINARY_LIMIT = 64 * 1024 * 1024
MEMORY_LIMIT = 512 * 1024 * 1024  # address space of a plain run (ASan / Valgrind need more: the container's limit)
SOURCE_LIMIT = 200_000
BODY_LIMIT = 1_000_000
CHECKS = ("stdout", "compile-ok", "compile-error")
SANITIZE = ["-fsanitize=address,undefined", "-fno-omit-frame-pointer", "-fno-sanitize-recover=all"]
VALGRIND = ["valgrind", "-q", "--error-exitcode=99", "--leak-check=full", "--errors-for-leak-kinds=definite"]

# The flags a quiz file may set: the standard, warnings, optimization, debug
# info, -D and -f options. Nothing that names a path, loads a plugin, wraps the
# compiler or reaches the assembler / linker / preprocessor (-Wl, -Wa, -Wp,
# -Xlinker, -I, -L, -o, -B, -specs, …).
FLAG = re.compile(
    r"^-(?:std=[A-Za-z0-9+]+"
    r"|W(?![alp](?:,|$))[A-Za-z0-9=+-]*"
    r"|O[0-3sgz]?|g[A-Za-z0-9]*|pedantic(?:-errors)?"
    r"|D[A-Za-z_][A-Za-z0-9_]*(?:=[A-Za-z0-9_.]*)?"
    r"|f(?!plugin|dump|profile|auto-profile|debug-prefix|file-prefix|macro-prefix|record|stack-usage|callgraph|opt-info)"
    r"[A-Za-z0-9=+-]*)$"
)

# /verify's processes run as this user (Dockerfile); the server itself is root.
VERIFY_UID = 10001
# Every process the server starts gets this environment and nothing of its own.
STEP_ENV = {"PATH": "/usr/bin:/bin", "HOME": "/tmp", "LANG": "C.UTF-8"}


def first_line(cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=10).stdout.splitlines()[0].strip()
    except Exception:  # noqa: BLE001 — a missing tool shows as null
        return None


def image_id():
    """The base image digest and the toolchain package versions, written at build (Dockerfile)."""
    try:
        with open("/srv/image-id", encoding="utf-8") as f:
            return f.read().strip() or None
    except OSError:
        return None


TOOLCHAIN = {
    "compiler": first_line(["g++", "--version"]),
    "valgrind": first_line(["valgrind", "--version"]),
    "imageDigest": image_id(),
}


class BadRequest(Exception):
    pass


def bad_flags(flags):
    """The tokens of a file's flags that aren't allowed (FLAG)."""
    return [t for t in flags.split() if not FLAG.match(t)]


# ── No Internet sockets: a seccomp filter set in each child before exec ───────
# socket(AF_INET | AF_INET6) → EACCES; io_uring (it can open sockets) and the
# x32 syscall range → EACCES; another architecture's syscall entry → killed.
_ARCH = {"x86_64": (0xC000003E, 41), "aarch64": (0xC00000B7, 198)}.get(platform.machine())
_IO_URING_SETUP = 425


class _SockFilter(ctypes.Structure):
    _fields_ = [("code", ctypes.c_ushort), ("jt", ctypes.c_ubyte), ("jf", ctypes.c_ubyte), ("k", ctypes.c_uint)]


class _SockFprog(ctypes.Structure):
    _fields_ = [("len", ctypes.c_ushort), ("filter", ctypes.POINTER(_SockFilter))]


def _seccomp_program():
    if _ARCH is None:
        return None
    audit_arch, socket_nr = _ARCH
    ld, jeq, jge, ret = 0x20, 0x15, 0x35, 0x06  # BPF_LD|W|ABS, BPF_JMP|JEQ|K, BPF_JMP|JGE|K, BPF_RET|K
    allow, deny, kill = 0x7FFF0000, 0x00050000 | 13, 0x80000000  # ALLOW, ERRNO(EACCES), KILL_PROCESS
    insns = [
        (ld, 0, 0, 4),  # 0  arch
        (jeq, 0, 9, audit_arch),  # 1  → 2, else kill (11)
        (ld, 0, 0, 0),  # 2  syscall number
        (jge, 6, 0, 0x40000000),  # 3  x32 → deny (10)
        (jeq, 5, 0, _IO_URING_SETUP),  # 4  → deny (10)
        (jeq, 0, 3, socket_nr),  # 5  socket → 6, else allow (9)
        (ld, 0, 0, 16),  # 6  args[0], low word: the address family
        (jeq, 2, 0, 2),  # 7  AF_INET → deny (10)
        (jeq, 1, 0, 10),  # 8  AF_INET6 → deny (10)
        (ret, 0, 0, allow),  # 9
        (ret, 0, 0, deny),  # 10
        (ret, 0, 0, kill),  # 11
    ]
    filters = (_SockFilter * len(insns))(*[_SockFilter(*i) for i in insns])
    return _SockFprog(len(insns), filters), filters


_SECCOMP = _seccomp_program()
_LIBC = ctypes.CDLL(None, use_errno=True)


def no_inet():
    if _SECCOMP is None:
        raise OSError("seccomp: unsupported architecture")
    if _LIBC.prctl(38, 1, 0, 0, 0) != 0:  # PR_SET_NO_NEW_PRIVS
        raise OSError(ctypes.get_errno(), "PR_SET_NO_NEW_PRIVS")
    if _LIBC.prctl(22, 2, ctypes.byref(_SECCOMP[0]), 0, 0) != 0:  # PR_SET_SECCOMP, SECCOMP_MODE_FILTER
        raise OSError(ctypes.get_errno(), "PR_SET_SECCOMP")


def read_capped(f):
    f.seek(0)
    data = f.read(OUTPUT_LIMIT + 1)
    return data[:OUTPUT_LIMIT].decode("utf-8", "replace"), len(data) > OUTPUT_LIMIT


def first_to_die():
    """In a child before exec: be the one the kernel's OOM killer picks, never the
    server (raising one's own oom_score_adj needs no capability)."""
    with open("/proc/self/oom_score_adj", "w") as f:
        f.write("1000")


def become(uid, gid, umask):
    """In a child before exec: drop root for this uid (no-op when the server isn't root)."""
    if os.geteuid() == 0:
        os.setgroups([])
        os.setgid(gid)
        os.setuid(uid)
    os.umask(umask)


def limits(cpu_s, file_size, memory):
    def apply():
        first_to_die()
        become(VERIFY_UID, VERIFY_UID, 0o022)
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s))
        # Output goes to files: a process that writes past the limit is stopped (SIGXFSZ).
        resource.setrlimit(resource.RLIMIT_FSIZE, (file_size, file_size))
        # Per user — runs going at once share it with the server; generous enough for both.
        resource.setrlimit(resource.RLIMIT_NPROC, (128, 128))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        if memory:
            resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT, MEMORY_LIMIT))
        no_inet()

    return apply


def spawn(cmd, workdir, stdin, timeout_s, file_size, memory, env=None):
    """One sandboxed process (and whatever it starts): exit code, stdout, stderr — each capped.

    Output goes to unnamed files the server opened, never to a name in workdir:
    the program owns workdir and could put a symlink there for root to follow."""
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        p = subprocess.Popen(
            cmd,
            cwd=workdir,
            stdin=subprocess.PIPE,
            stdout=out,
            stderr=err,
            preexec_fn=limits(timeout_s + 1, file_size, memory),
            start_new_session=True,
            # A fresh environment — never the server's (RUNNER_TOKEN).
            env={**STEP_ENV, **(env or {})},
        )
        timed_out = False
        try:
            p.communicate(stdin.encode(), timeout=timeout_s)
        except subprocess.TimeoutExpired:
            timed_out = True
        # Always — nothing it forked outlives the step.
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        p.wait()
        stdout, out_cut = read_capped(out)
        stderr, err_cut = read_capped(err)
    return {
        "exitCode": p.returncode,
        "stdout": stdout,
        "stderr": stderr,
        "timedOut": timed_out,
        "truncated": out_cut or err_cut,
    }


def run(cmd, workdir, stdin, memory=True, env=None):
    """One run of a built program: 5 s, 64 KB of output."""
    return spawn(cmd, workdir, stdin, RUN_TIMEOUT_S, OUTPUT_LIMIT + 1, memory, env)


def compile_cpp(workdir, flags, out_name):
    r = spawn(["g++", *flags, "main.cpp", "-o", out_name], workdir, "", COMPILE_TIMEOUT_S, BINARY_LIMIT, False)
    stderr = "compile timed out" if r["timedOut"] else r["stderr"]
    ok = not r["timedOut"] and r["exitCode"] == 0
    warnings = [line for line in stderr.splitlines() if ": warning:" in line]
    return {"ok": ok, "stderr": stderr, "warnings": warnings}


def verify(req):
    if not isinstance(req, dict):
        raise BadRequest("body must be an object")
    source, stdin, check = req.get("source"), req.get("stdin", ""), req.get("check")
    if not isinstance(source, str) or not source or len(source) > SOURCE_LIMIT:
        raise BadRequest("source must be a non-empty string")
    if not isinstance(stdin, str) or len(stdin) > SOURCE_LIMIT:
        raise BadRequest("stdin must be a string")
    if check not in CHECKS:
        raise BadRequest(f"check must be one of {', '.join(CHECKS)}")
    flags = req.get("flags", "")
    if not isinstance(flags, str):
        raise BadRequest("flags must be a string")
    # A flag the Verifier won't pass is the file's fault, not the service's: a failed compile.
    refused = bad_flags(flags)
    if refused:
        message = f"flag ที่ Verifier ไม่อนุญาต: {' '.join(refused)}"
        return {"toolchain": TOOLCHAIN, "compile": {"ok": False, "stderr": message, "warnings": []}, "runs": None}

    # One of the Runner's slots, ahead of every Lab job (spec §3.5) — never refused.
    slot = SLOTS.take("verify")
    try:
        return verify_in(source, flags, stdin, check)
    finally:
        # Clean: /verify's processes run as VERIFY_UID, never the slot's uids.
        SLOTS.give(slot)


def verify_in(source, flags, stdin, check):
    """One /verify request's programs, while holding a slot."""
    with tempfile.TemporaryDirectory(prefix="verify-") as workdir:
        with open(os.path.join(workdir, "main.cpp"), "w", encoding="utf-8") as f:
            f.write(source)
        if os.geteuid() == 0:
            os.chown(workdir, VERIFY_UID, VERIFY_UID)
            os.chown(os.path.join(workdir, "main.cpp"), VERIFY_UID, VERIFY_UID)
        flags = flags.split()
        base = compile_cpp(workdir, flags, "prog")
        reply = {"toolchain": TOOLCHAIN, "compile": base, "runs": None}
        if check != "stdout" or not base["ok"]:
            return reply

        def rebuilt(extra, name, memory, env=None):
            built = compile_cpp(workdir, [*flags, *extra], name)
            return {
                "compile": {"ok": built["ok"], "stderr": built["stderr"]},
                "run": run([f"./{name}"], workdir, stdin, memory, env) if built["ok"] else None,
            }

        steps = [
            ("run1", lambda: run(["./prog"], workdir, stdin)),
            ("run2", lambda: run(["./prog"], workdir, stdin)),
            ("o2", lambda: rebuilt(["-O2"], "prog-o2", True)),
            # LeakSanitizer needs ptrace, which a container doesn't give — Valgrind checks leaks.
            ("sanitize", lambda: rebuilt(SANITIZE, "prog-san", False, {"ASAN_OPTIONS": "detect_leaks=0"})),
            ("valgrind", lambda: run([*VALGRIND, "./prog"], workdir, stdin, memory=False)),
        ]
        # Fail-fast (#178): after a step that plainly failed the rest are skipped (null).
        # Output that differs from run1 and sanitizer reports are not read here — the
        # app judges those (verify.ts#judgeProgram, which fails a skipped step it
        # reaches — keep plainly_failed and its runProblem in step), so they run on.
        runs, failed = {}, False
        for name, step in steps:
            runs[name] = None if failed else step()
            failed = failed or plainly_failed(runs[name])
        reply["runs"] = runs
        return reply


def plainly_failed(result):
    """A step that needs no reading to fail: a failed build, exit ≠ 0, or a kill (time, memory, output)."""
    if result is None:
        return False
    if "compile" in result:  # a rebuild
        return not result["compile"]["ok"] or plainly_failed(result["run"])
    return result["timedOut"] or result["truncated"] or result["exitCode"] != 0


# ── The Runner: POST /run (ADR 0016, #158) ────────────────────────────────────
RUNNER_TOKEN = os.environ.get("RUNNER_TOKEN", "")
RUNNER_CONCURRENCY = max(1, int(os.environ.get("RUNNER_CONCURRENCY", "2")))
RUNNER_QUEUE_MAX = max(0, int(os.environ.get("RUNNER_QUEUE_MAX", "8")))
FILES_LIMIT = int(float(os.environ.get("RUNNER_MAX_FILES_MB", "5")) * 1024 * 1024)
# base64 of FILES_LIMIT plus room for the steps.
RUN_BODY_LIMIT = FILES_LIMIT * 4 // 3 + 1024 * 1024
DRAIN_LIMIT = 64 * 1024 * 1024  # an oversized body up to this is read and dropped before the 413
JOBS_DIR = "/var/runner/jobs"
NAME_LIMIT = 200
MAX_FILES = 200
MAX_STEPS = 64
STEP_TIMEOUT_MAX_S = 600
STDIN_LIMIT = 1024 * 1024
OUTPUT_MAX_KB = 1024
# Largest file one step may write (RLIMIT_FSIZE; past it SIGXFSZ): a build's
# binaries, or a program's own files. The folders it can write are tmpfs too.
WRITE_FILE_LIMIT = 64 * 1024 * 1024
PROGRAM_FILE_LIMIT = 16 * 1024 * 1024
STEP_NPROC = 64  # per uid — a fork bomb stops here; the step's timeout ends it
MEMORY_DEFAULT_MB = 512  # resident memory of a step's processes (all of its uid)
BUILD_MEMORY_DEFAULT_MB = 1024  # = MEMORY_MAX_MB
# Below the container's 1.5 GB, so the server's own poll — not the kernel's OOM
# killer, which may pick another job's process — is what stops a step.
MEMORY_MIN_MB, MEMORY_MAX_MB = 16, 1024
POLL_S = 0.02
# World-writable places a program could leave something in; cleaned per job.
SHARED_TMP = ("/tmp", "/var/tmp", "/dev/shm", "/dev/mqueue", "/run/lock")
# How often a closed slot's uids are cleaned again (#185).
RECHECK_S = float(os.environ.get("RUNNER_TEST_RECHECK_S", "60"))
# Test only (never in Compose): a root-owned file listing uids the clean-up must
# treat as never clean, so closing / reopening / exiting can be tested.
TEST_STUCK_UIDS_FILE = os.environ.get("RUNNER_TEST_STUCK_UIDS_FILE", "")


def forced_dirty(uid):
    if not TEST_STUCK_UIDS_FILE:
        return False
    try:
        with open(TEST_STUCK_UIDS_FILE, encoding="ascii") as f:
            return str(uid) in f.read().split()
    except OSError:
        return False


def slot_ids(slot):
    """The build uid, the run uid and the group they share, for one job slot."""
    return 20000 + 2 * slot, 20001 + 2 * slot, 30000 + slot


class Busy(Exception):
    pass


# Who goes first when jobs wait (spec §3.5): an instructor's verify, then a
# Student's Lab submission, then a regrade. Same priority = arrival order.
PRIORITIES = {"verify": 0, "lab": 1, "regrade": 2}


class Slots:
    """RUNNER_CONCURRENCY jobs at once — /verify and /run alike. Up to RUNNER_QUEUE_MAX
    more wait, best priority first; past that, Busy (a verify is never refused).
    A slot given back dirty is closed: it takes no job until reopen()."""

    def __init__(self, concurrency, queue_max):
        self.concurrency, self.queue_max = concurrency, queue_max
        self.free = list(range(concurrency))
        self.closed = set()
        self.exiting = False  # every slot closed: the server is about to exit
        self.waiting = []  # (priority, arrival) of every job waiting, kept sorted
        self.arrivals = 0
        self.cond = threading.Condition()

    def take(self, priority="lab"):
        rank = PRIORITIES[priority]
        with self.cond:
            if not self.free and len(self.waiting) >= self.queue_max and priority != "verify":
                raise Busy()
            ticket = (rank, self.arrivals)
            self.arrivals += 1
            self.waiting.append(ticket)
            self.waiting.sort()
            try:
                while not (self.free and self.waiting[0] == ticket):
                    self.cond.wait()
            finally:
                self.waiting.remove(ticket)
                # Whoever is next now may be able to go too.
                self.cond.notify_all()
            return self.free.pop(0)

    def give(self, slot, clean=True):
        """Back to the free list — or, when its uids couldn't be cleaned, closed.
        Returns True when that closed the last open slot."""
        with self.cond:
            if clean:
                self.free.append(slot)
                self.cond.notify_all()
                return False
            self.closed.add(slot)
            self.exiting = len(self.closed) == self.concurrency
            return self.exiting

    def closed_slots(self):
        with self.cond:
            return sorted(self.closed)

    def reopen(self, slot):
        """Back in service — unless the server is already on its way out (a job
        started now would be killed by the exit)."""
        with self.cond:
            if self.exiting:
                return False
            self.closed.discard(slot)
            self.free.append(slot)
            self.cond.notify_all()
            return True

    def status(self):
        with self.cond:
            return {
                "running": self.concurrency - len(self.free) - len(self.closed),
                "queued": len(self.waiting),
                "concurrency": self.concurrency,
                "closed": len(self.closed),
            }


SLOTS = Slots(RUNNER_CONCURRENCY, RUNNER_QUEUE_MAX)


def check_name(name):
    """A file name of a job: relative, no '.' / '..' parts, not under .grader/."""
    if not isinstance(name, str) or not name or len(name) > NAME_LIMIT:
        raise BadRequest(f"file names must be 1–{NAME_LIMIT} characters")
    if "\0" in name or "\\" in name or name.startswith("/"):
        raise BadRequest(f"file name not allowed: {name!r}")
    parts = name.split("/")
    if any(part in ("", ".", "..") for part in parts) or parts[0] == ".grader":
        raise BadRequest(f"file name not allowed: {name!r}")
    return parts


def parse_run(req):
    if not isinstance(req, dict):
        raise BadRequest("body must be an object")
    files = req.get("files", {})
    if not isinstance(files, dict) or len(files) > MAX_FILES:
        raise BadRequest(f"files must be an object of at most {MAX_FILES} entries")
    decoded, total, dirs = {}, 0, set()
    for name, data in files.items():
        parts = check_name(name)
        if not isinstance(data, str):
            raise BadRequest(f"{name}: content must be base64")
        try:
            content = base64.b64decode(data, validate=True)
        except (binascii.Error, ValueError):
            raise BadRequest(f"{name}: content must be base64") from None
        total += len(content)
        if total > FILES_LIMIT:
            raise BadRequest(f"files over {FILES_LIMIT // (1024 * 1024)} MB")
        decoded[name] = content
        dirs.update("/".join(parts[:i]) for i in range(1, len(parts)))
    if dirs & decoded.keys():
        raise BadRequest("a file name is also a folder")

    steps = req.get("steps")
    if not isinstance(steps, list) or len(steps) > MAX_STEPS:
        raise BadRequest(f"steps must be a list of at most {MAX_STEPS}")
    parsed = []
    for i, step in enumerate(steps):
        if not isinstance(step, dict):
            raise BadRequest(f"steps[{i}] must be an object")
        sid, argv, stdin = step.get("id"), step.get("argv"), step.get("stdin", "")
        timeout_s, write = step.get("timeout_s"), step.get("write", False)
        if not isinstance(sid, str) or not sid or len(sid) > NAME_LIMIT:
            raise BadRequest(f"steps[{i}].id must be a string")
        if not isinstance(argv, list) or not argv or not all(isinstance(a, str) and "\0" not in a for a in argv):
            raise BadRequest(f"steps[{i}].argv must be a non-empty list of strings")
        if not isinstance(stdin, str) or len(stdin) > STDIN_LIMIT:
            raise BadRequest(f"steps[{i}].stdin must be a string")
        if isinstance(timeout_s, bool) or not isinstance(timeout_s, (int, float)) or not 0 < timeout_s <= STEP_TIMEOUT_MAX_S:
            raise BadRequest(f"steps[{i}].timeout_s must be 0–{STEP_TIMEOUT_MAX_S}")
        if not isinstance(write, bool):
            raise BadRequest(f"steps[{i}].write must be a boolean")
        memory_mb = step.get("memory_mb", BUILD_MEMORY_DEFAULT_MB if write else MEMORY_DEFAULT_MB)
        if isinstance(memory_mb, bool) or not isinstance(memory_mb, int) or not MEMORY_MIN_MB <= memory_mb <= MEMORY_MAX_MB:
            raise BadRequest(f"steps[{i}].memory_mb must be an integer {MEMORY_MIN_MB}–{MEMORY_MAX_MB}")
        parsed.append({"id": sid, "argv": argv, "stdin": stdin, "timeout_s": timeout_s, "write": write, "memory_mb": memory_mb})

    output_max_kb = req.get("output_max_kb", 64)
    if isinstance(output_max_kb, bool) or not isinstance(output_max_kb, int) or not 1 <= output_max_kb <= OUTPUT_MAX_KB:
        raise BadRequest(f"output_max_kb must be an integer 1–{OUTPUT_MAX_KB}")
    stop_on_fail = req.get("stop_on_fail", False)
    if not isinstance(stop_on_fail, bool):
        raise BadRequest("stop_on_fail must be a boolean")
    priority = req.get("priority", "lab")
    if not isinstance(priority, str) or priority not in PRIORITIES:
        raise BadRequest(f"priority must be one of {', '.join(PRIORITIES)}")
    return {
        "files": decoded,
        "steps": parsed,
        "output_max": output_max_kb * 1024,
        "stop_on_fail": stop_on_fail,
        "priority": priority,
    }


_UID_LINE = re.compile(r"^Uid:\s+(\d+)", re.M)
_RSS_LINE = re.compile(r"^VmRSS:\s+(\d+) kB", re.M)
_STATE_LINE = re.compile(r"^State:\s+(\S)", re.M)


def uid_pids(uid):
    """Every live process of this uid, with its resident memory (bytes). A zombie
    (or a process already dead) isn't one: tini, PID 1, reaps an orphan, and
    run_step reaps the step's own process once its clean-up is done."""
    found = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/status", encoding="ascii", errors="replace") as f:
                status = f.read()
        except OSError:
            continue
        uid_line = _UID_LINE.search(status)
        if not uid_line or int(uid_line.group(1)) != uid:
            continue
        state = _STATE_LINE.search(status)
        if state and state.group(1) in "ZX":  # zombie, dead
            continue
        rss = _RSS_LINE.search(status)
        found.append((int(entry), int(rss.group(1)) * 1024 if rss else 0))
    return found


KILL_UID_S = 2.0  # how long kill_uid keeps trying before it reports the uid not clean


def kill_uid(uid, gid):
    """Kill every process of this uid — whatever a step started, in its group or not.

    Each round stops them all (SIGSTOP), so a process forking in a loop can't make
    new children between the kills, then kills them (SIGKILL); rounds go on until
    the uid has no live process, for at most KILL_UID_S. Returns whether it's clean."""
    deadline = time.monotonic() + KILL_UID_S
    while uid_pids(uid):
        if time.monotonic() >= deadline:
            time.sleep(0.05)  # the last round's SIGKILLs may still be landing
            alive = len(uid_pids(uid))
            if alive:
                sys.stderr.write(f"runner: uid {uid} not clean after {KILL_UID_S:g} s, {alive} processes left\n")
            return not alive
        pid = os.fork()
        if pid == 0:  # child: become the uid and signal everything it owns (kill(-1) spares the caller)
            try:
                become(uid, gid, 0o077)
                for sig in (signal.SIGSTOP, signal.SIGKILL):
                    try:
                        os.kill(-1, sig)
                    except OSError:  # nothing left to signal
                        pass
            finally:
                os._exit(0)
        os.waitpid(pid, 0)
        time.sleep(0.01)
    return not forced_dirty(uid)


def step_limits(uid, gid, umask, cpu_s, file_size):
    def apply():
        first_to_die()
        become(uid, gid, umask)
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s))
        resource.setrlimit(resource.RLIMIT_FSIZE, (file_size, file_size))
        resource.setrlimit(resource.RLIMIT_NPROC, (STEP_NPROC, STEP_NPROC))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        no_inet()

    return apply


def run_step(step, jobdir, ids, output_max):
    """One step: exit, stdout + stderr (each cut at output_max), and why it was killed, if it was."""
    build_uid, run_uid, gid = ids
    uid = build_uid if step["write"] else run_uid
    started = time.monotonic()
    try:
        p = subprocess.Popen(
            step["argv"],
            cwd=jobdir,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            # A build's files are readable by the slot's run uid; a program's /tmp files by no one else.
            preexec_fn=step_limits(
                uid,
                gid,
                0o027 if step["write"] else 0o077,
                int(step["timeout_s"]) + 1,
                WRITE_FILE_LIMIT if step["write"] else PROGRAM_FILE_LIMIT,
            ),
            start_new_session=True,
            # A fresh environment — never the server's (RUNNER_TOKEN).
            env=STEP_ENV,
        )
    except OSError as e:  # argv[0] not found / not executable
        return {"exit": 127, "stdout": "", "stderr": f"{step['argv'][0]}: {e.strerror}\n", "truncated": False,
                "duration_ms": 0, "killed": None}

    over = threading.Event()
    streams = {}

    def drain(name, pipe):
        kept, cut = bytearray(), False
        while True:
            chunk = pipe.read1(65536)
            if not chunk:
                break
            room = output_max - len(kept)
            if len(chunk) > room:
                kept += chunk[:room]
                cut = True
                over.set()
                break
            kept += chunk
        streams[name] = (bytes(kept), cut)

    def feed():
        try:
            if step["stdin"]:
                p.stdin.write(step["stdin"].encode())
            p.stdin.close()
        except OSError:  # the program exited without reading it all
            pass

    readers = [threading.Thread(target=drain, args=(n, s), daemon=True) for n, s in (("out", p.stdout), ("err", p.stderr))]
    for t in [*readers, threading.Thread(target=feed, daemon=True)]:
        t.start()

    deadline = started + step["timeout_s"]
    memory_limit = step["memory_mb"] * 1024 * 1024
    killed = None
    while p.poll() is None:
        if over.is_set():
            killed = "output"
        elif time.monotonic() >= deadline:
            killed = "timeout"
        elif sum(rss for _, rss in uid_pids(uid)) > memory_limit:
            killed = "memory"
        if killed:
            break
        time.sleep(POLL_S)
    # Always — nothing the step started outlives it.
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    clean = kill_uid(uid, gid)
    p.wait()
    for t in readers:
        t.join(5)
    for pipe in (p.stdout, p.stderr):
        pipe.close()

    code = p.returncode
    if killed is None and over.is_set():
        killed = "output"
    if killed is None and code < 0:
        if -code == signal.SIGXCPU:
            killed = "timeout"
        elif -code == signal.SIGKILL:
            killed = "memory"  # nobody here sent it: the kernel's OOM killer
    out, out_cut = streams.get("out", (b"", False))
    err, err_cut = streams.get("err", (b"", False))
    return {
        "exit": 128 - code if code < 0 else code,
        "stdout": out.decode("utf-8", "replace"),
        "stderr": err.decode("utf-8", "replace"),
        "truncated": out_cut or err_cut,
        "duration_ms": int((time.monotonic() - started) * 1000),
        "killed": killed,
        "clean": clean,  # run_job takes it out: whether the uid was clean after the step
    }


def remove_ipc(uid, gid):
    """SysV shared memory, semaphores and queues this uid made (only an owner may remove them)."""
    subprocess.run(["ipcrm", "--all"], env=STEP_ENV, preexec_fn=lambda: become(uid, gid, 0o077),
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, check=False)


def clean_shared_tmp(uids):
    """Delete what these uids left in the world-writable folders."""
    for root in SHARED_TMP:
        try:
            entries = os.listdir(root)
        except OSError:
            continue
        for entry in entries:
            path = os.path.join(root, entry)
            try:
                if os.lstat(path).st_uid not in uids:
                    continue
                if os.path.isdir(path) and not os.path.islink(path):
                    shutil.rmtree(path, ignore_errors=True)
                else:
                    os.unlink(path)
            except OSError:
                pass


def make_jobdir(jobdir, files, owner, gid):
    """The job folder and .grader/ (owner's, 0750, the slot's group) holding the files (0640)."""

    def folder(path):
        os.mkdir(path, 0o750)
        os.chown(path, owner, gid)
        os.chmod(path, 0o750)

    folder(jobdir)
    folder(os.path.join(jobdir, ".grader"))
    for name, content in files.items():
        parent = jobdir
        for part in name.split("/")[:-1]:
            parent = os.path.join(parent, part)
            if not os.path.isdir(parent):
                folder(parent)
        path = os.path.join(jobdir, *name.split("/"))
        with open(path, "wb") as f:
            f.write(content)
        os.chown(path, owner, gid)
        os.chmod(path, 0o640)


def run_job(job):
    """Run one parsed /run request: wait for a slot (Busy when the queue is full), run, clean up."""
    if os.geteuid() != 0:
        raise OSError("the Runner needs the server to run as root (it drops to a uid per step)")
    slot = SLOTS.take(job["priority"])
    build_uid, run_uid, gid = ids = slot_ids(slot)
    job_id = secrets.token_hex(8)
    jobdir = os.path.join(JOBS_DIR, job_id)
    clean = True
    try:
        make_jobdir(jobdir, job["files"], build_uid, gid)
        results, failed = [], False
        for step in job["steps"]:
            if failed and job["stop_on_fail"]:
                results.append({"id": step["id"], "exit": None, "stdout": "", "stderr": "", "truncated": False,
                                "duration_ms": 0, "killed": None, "skipped": True})
                continue
            r = run_step(step, jobdir, ids, job["output_max"])
            clean = r.pop("clean", True) and clean
            # Never the files or the output: who ran what, how it ended.
            sys.stderr.write(f"runner: job={job_id} step={step['id']!r} exit={r['exit']} ms={r['duration_ms']} killed={r['killed']}\n")
            failed = failed or r["exit"] != 0 or r["killed"] is not None
            results.append({"id": step["id"], **r})
        return {"identity": TOOLCHAIN, "steps": results}
    finally:
        clean = clean_slot(slot) and clean
        shutil.rmtree(jobdir, ignore_errors=True)
        give_back(slot, clean)


def clean_slot(slot):
    """Kill both of the slot's uids' processes and delete what they left in /tmp and
    IPC. Returns whether both uids are clean."""
    build_uid, run_uid, gid = slot_ids(slot)
    clean = all([kill_uid(build_uid, gid), kill_uid(run_uid, gid)])
    clean_shared_tmp({build_uid, run_uid})
    remove_ipc(build_uid, gid)
    remove_ipc(run_uid, gid)
    return clean


def left_in(slot):
    """How many live processes a slot's uids still have."""
    build_uid, run_uid, _ = slot_ids(slot)
    return len(uid_pids(build_uid)) + len(uid_pids(run_uid))


def give_back(slot, clean):
    """Free the slot, or close it (no new job) when a clean-up of its uids — after a
    step or the job — failed. With no open slot left, exit — a second later, so the
    job's reply still goes out — and let Compose's restart bring the Runner back."""
    left = 0 if clean else left_in(slot)  # before give: once reopened, a new job's would count
    if SLOTS.give(slot, clean):
        sys.stderr.write(f"runner: slot {slot} closed ({left} processes left) — no open slot left, exiting\n")
        threading.Timer(1.0, os._exit, args=(1,)).start()
    elif not clean:
        sys.stderr.write(f"runner: slot {slot} closed ({left} processes left), re-checked every {RECHECK_S:g} s\n")


def recheck_closed_slots():
    """Every RECHECK_S, clean each closed slot's uids again; reopen it once clean."""
    while True:
        time.sleep(RECHECK_S)
        for slot in SLOTS.closed_slots():
            if clean_slot(slot) and SLOTS.reopen(slot):
                sys.stderr.write(f"runner: slot {slot} reopened (0 processes left)\n")


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body, headers=None):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"toolchain": TOOLCHAIN, "runner": SLOTS.status()})
        self.reply(404, {"error": "not found"})

    def body_length(self):
        try:
            return int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return 0

    def do_POST(self):
        if self.path == "/run":
            return self.post_run()
        if self.path != "/verify":
            return self.reply(404, {"error": "not found"})
        length = self.body_length()
        if not self.authorized():
            self.drain(length)
            return self.reply(401, {"error": "unauthorized"})
        if length <= 0 or length > BODY_LIMIT:
            return self.reply(400, {"error": "body required (≤ 1 MB)"})
        try:
            self.reply(200, verify(json.loads(self.rfile.read(length))))
        except (BadRequest, json.JSONDecodeError) as e:
            self.reply(400, {"error": str(e)})

    def post_run(self):
        length = self.body_length()
        if not self.authorized():
            self.drain(length)
            return self.reply(401, {"error": "unauthorized"})
        if length <= 0:
            return self.reply(400, {"error": "body required"})
        if length > RUN_BODY_LIMIT:
            self.drain(length)
            return self.reply(413, {"error": f"body over {RUN_BODY_LIMIT} bytes"})
        try:
            job = parse_run(json.loads(self.rfile.read(length)))
        except (BadRequest, json.JSONDecodeError, UnicodeDecodeError) as e:
            return self.reply(400, {"error": str(e)})
        try:
            self.reply(200, run_job(job))
        except Busy:
            self.reply(429, {"error": "the Runner is busy"}, {"Retry-After": "5"})
        except Exception as e:  # noqa: BLE001 — the caller gets a reply; the log gets the kind, not the files
            sys.stderr.write(f"runner: failed: {type(e).__name__}: {e}\n")
            self.reply(500, {"error": "the Runner failed"})

    def authorized(self):
        """Bearer RUNNER_TOKEN on /verify and /run; unset = every request refused."""
        return bool(RUNNER_TOKEN) and secrets.compare_digest(
            self.headers.get("Authorization", "").encode(), f"Bearer {RUNNER_TOKEN}".encode()
        )

    def drain(self, length):
        """Read a refused body so the client sees the reply, not a reset connection."""
        if 0 < length <= DRAIN_LIMIT:
            while length > 0:
                chunk = self.rfile.read(min(length, 1024 * 1024))
                if not chunk:
                    break
                length -= len(chunk)

    def log_message(self, fmt, *args):
        sys.stderr.write("verifier: " + (fmt % args) + "\n")


if __name__ == "__main__":
    if "--cli" in sys.argv:
        try:
            print(json.dumps(verify(json.load(sys.stdin))))
        except BadRequest as e:
            print(json.dumps({"error": str(e)}))
            sys.exit(2)
    else:
        threading.Thread(target=recheck_closed_slots, daemon=True).start()
        ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
