#!/usr/bin/env python3
"""Verifier (ADR 0015, #141): runs a Graded Quiz's C++ programs the way the
course does — g++ 13.3, Valgrind 3.22 — so an expected output is known to be
right and stable before a Sitting Window may open.

It only ever runs instructor programs, at import. It never compares against an
expected output: it reports what each step did, and the app judges it with the
same normalization it scores Students with.

  POST /verify  { source, flags, stdin?, check: "stdout" | "compile-ok" | "compile-error" }
  GET  /health  → the toolchain
  python3 server.py --cli   reads one request on stdin, prints the reply (docker test)

Every compiler and program process runs as an unprivileged user under a
seccomp filter that refuses Internet sockets (the container's internal-only
Compose network leads nowhere but the app anyway), in its own process group
that is killed when the step ends. A run gets 5 s, a memory limit and 64 KB of
output; a compile gets 30 s.
"""
import ctypes
import json
import os
import platform
import re
import resource
import signal
import subprocess
import sys
import tempfile
import threading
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

# At most two programs build at once — a big import queues rather than starving the box.
BUSY = threading.Semaphore(2)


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


def read_capped(path):
    with open(path, "rb") as f:
        data = f.read(OUTPUT_LIMIT + 1)
    return data[:OUTPUT_LIMIT].decode("utf-8", "replace"), len(data) > OUTPUT_LIMIT


def limits(cpu_s, file_size, memory):
    def apply():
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
    """One sandboxed process (and whatever it starts): exit code, stdout, stderr — each capped."""
    out_path = os.path.join(workdir, "out.txt")
    err_path = os.path.join(workdir, "err.txt")
    with open(out_path, "wb") as out, open(err_path, "wb") as err:
        p = subprocess.Popen(
            cmd,
            cwd=workdir,
            stdin=subprocess.PIPE,
            stdout=out,
            stderr=err,
            preexec_fn=limits(timeout_s + 1, file_size, memory),
            start_new_session=True,
            env={"PATH": "/usr/bin:/bin", **(env or {})},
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
    stdout, out_cut = read_capped(out_path)
    stderr, err_cut = read_capped(err_path)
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

    with BUSY, tempfile.TemporaryDirectory(prefix="verify-") as workdir:
        with open(os.path.join(workdir, "main.cpp"), "w", encoding="utf-8") as f:
            f.write(source)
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

        reply["runs"] = {
            "run1": run(["./prog"], workdir, stdin),
            "run2": run(["./prog"], workdir, stdin),
            "o2": rebuilt(["-O2"], "prog-o2", True),
            # LeakSanitizer needs ptrace, which a container doesn't give — Valgrind checks leaks.
            "sanitize": rebuilt(SANITIZE, "prog-san", False, {"ASAN_OPTIONS": "detect_leaks=0"}),
            "valgrind": run([*VALGRIND, "./prog"], workdir, stdin, memory=False),
        }
        return reply


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"toolchain": TOOLCHAIN})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/verify":
            return self.reply(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > BODY_LIMIT:
            return self.reply(400, {"error": "body required (≤ 1 MB)"})
        try:
            self.reply(200, verify(json.loads(self.rfile.read(length))))
        except (BadRequest, json.JSONDecodeError) as e:
            self.reply(400, {"error": str(e)})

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
        ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
