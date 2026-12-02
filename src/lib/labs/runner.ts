// The LabRunner seam (ADR 0016, #159): the app's only way to the Runner — the
// Verifier service's `POST /run`. Like `QuizVerifier`: an interface, the real
// HTTP adapter, and `setTestLabRunner(fake | null)` for tests. The Runner only
// runs steps and reports what each did; what that means for a Lab is `check.ts`.
import type { KilledReason } from "./rubric"

export interface RunnerStep {
  id: string
  argv: string[]
  stdin?: string
  timeout_s: number
  /** A build step: may write the job folder (runs as the build uid). */
  write?: boolean
  memory_mb?: number
}

/**
 * Where a job waits in the Runner's one line, shared with the Quiz Verifier's
 * `/verify` (spec §3.5): an instructor's check first, then a Student's
 * submission, then a regrade.
 */
export type RunnerPriority = "verify" | "lab" | "regrade"

export interface RunnerRequest {
  /** Relative path → base64 bytes. */
  files: Record<string, string>
  steps: RunnerStep[]
  output_max_kb?: number
  stop_on_fail?: boolean
  /** Default `lab`. */
  priority?: RunnerPriority
}

export interface RunnerStepResult {
  id: string
  exit: number | null
  stdout: string
  stderr: string
  truncated: boolean
  duration_ms: number
  killed: KilledReason | null
  skipped?: boolean
}

/** Which Runner checked it — stored with every result. */
export interface RunnerIdentity {
  compiler: string | null
  valgrind: string | null
  imageDigest: string | null
}

export interface RunnerReply {
  identity: RunnerIdentity
  steps: RunnerStepResult[]
}

export interface LabRunner {
  /**
   * Rejects with `RunnerUnavailableError` when the Runner can't be reached, is busy or answers
   * wrongly (try again later), `RunnerRejectedError` when it refuses the job itself (HTTP 400).
   */
  run(request: RunnerRequest): Promise<RunnerReply>
  /**
   * The Runner Identity it runs now (`GET /health`) — the lab-worker compares it
   * with what each Lab's current Version was checked on (#166). Rejects with
   * `RunnerUnavailableError` when the Runner can't be reached.
   */
  identity(): Promise<RunnerIdentity>
}

export class RunnerUnavailableError extends Error {
  constructor(cause: string) {
    super(`ติดต่อ Runner ไม่ได้ (${cause})`)
    this.name = "RunnerUnavailableError"
  }
}

/** The Runner refused the job (a bad file name, files too large) — retrying won't help. */
export class RunnerRejectedError extends Error {
  constructor(reason: string) {
    super(`Runner ไม่รับงานนี้: ${reason}`)
    this.name = "RunnerRejectedError"
  }
}

/** Every step's own timeout plus waiting for a slot; a job that outlasts this is retried later. */
const REQUEST_TIMEOUT_MS = 10 * 60_000

/** How long the HTTP adapter reuses the identity `/health` gave — the worker asks before every run. */
const IDENTITY_TTL_MS = 30_000

/** The Runner at `url` (the Verifier service — `RUNNER_URL`, else `VERIFIER_URL`) with its Bearer token. */
export function createHttpLabRunner({ url, token }: { url: string; token: string }): LabRunner {
  let known: { identity: RunnerIdentity; at: number } | null = null
  return {
    async identity() {
      if (known && Date.now() - known.at < IDENTITY_TTL_MS) return known.identity
      let body: { toolchain?: RunnerIdentity } | null
      try {
        const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(10_000) })
        body = res.ok ? await res.json() : null
      } catch (err) {
        throw new RunnerUnavailableError(err instanceof Error ? err.message : String(err))
      }
      const t = body?.toolchain
      if (!t) throw new RunnerUnavailableError("/health ไม่บอกรุ่นเครื่องตรวจ")
      known = {
        identity: { compiler: t.compiler ?? null, valgrind: t.valgrind ?? null, imageDigest: t.imageDigest ?? null },
        at: Date.now(),
      }
      return known.identity
    },
    async run(request) {
      let res: Response
      try {
        res = await fetch(`${url}/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
      } catch (err) {
        throw new RunnerUnavailableError(err instanceof Error ? err.message : String(err))
      }
      const body = await res.json().catch(() => null)
      if (res.status === 400 || res.status === 413) throw new RunnerRejectedError(body?.error ?? `HTTP ${res.status}`)
      if (!res.ok || !body || !Array.isArray(body.steps) || !body.identity) {
        throw new RunnerUnavailableError(`HTTP ${res.status}${body?.error ? `: ${body.error}` : ""}`)
      }
      return body as RunnerReply
    },
  }
}

let testRunner: LabRunner | null = null
/** Tests inject a fake Runner; null restores the real one. */
export function setTestLabRunner(runner: LabRunner | null): void {
  testRunner = runner
}
export function getLabRunner(): LabRunner {
  return (
    testRunner ??
    createHttpLabRunner({
      url: process.env.RUNNER_URL ?? process.env.VERIFIER_URL ?? "http://localhost:2100",
      token: process.env.RUNNER_TOKEN ?? "",
    })
  )
}
