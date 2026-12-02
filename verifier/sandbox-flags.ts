// The verifier service's security options in docker-compose.yml, as `docker run`
// flags — the docker tests start the image with exactly these. runner.test.ts
// checks they haven't drifted from the Compose file.

export const SANDBOX_CAPS = ["SETUID", "SETGID", "CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL"]

/** Every folder a program or build can write: a sized tmpfs (ADR 0016). */
export const SANDBOX_TMPFS = [
  "/tmp:rw,exec,nosuid,nodev,size=256m,mode=1777",
  "/var/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777",
  "/run/lock:rw,noexec,nosuid,nodev,size=1m,mode=1777",
  "/var/runner/jobs:rw,exec,nosuid,nodev,size=512m,mode=0711",
]

export const SANDBOX_FLAGS = [
  "--memory", "1536m",
  "--pids-limit", "256",
  "--cap-drop", "ALL",
  ...SANDBOX_CAPS.flatMap((c) => ["--cap-add", c]),
  "--security-opt", "no-new-privileges:true",
  ...SANDBOX_TMPFS.flatMap((t) => ["--tmpfs", t]),
  "--shm-size", "64m",
]
