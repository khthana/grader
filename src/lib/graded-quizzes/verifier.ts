// The Verifier seam (ADR 0015, #141): the app's only way to the `verifier`
// service, which builds and runs a Graded Quiz's C++ programs with the course
// toolchain. Like `CodeRunner`: an interface, the real HTTP adapter, and
// `setTestVerifier(fake | null)` for tests. The service reports what each
// step did; judging it against the file is `verify.ts`.

/** The course toolchain the service must be — guarded by verifier/verifier.test.ts against drift. */
export const VERIFIER_TOOLCHAIN = { gcc: "13.3.0", valgrind: "3.22.0" } as const

export type VerifierCheck = "stdout" | "compile-ok" | "compile-error"

export interface VerifierRequest {
  source: string
  /** The file's `language.flags`, as written. */
  flags: string
  stdin: string
  check: VerifierCheck
}

export interface VerifierRun {
  /** Negative = killed by that signal. */
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** Wrote past the 64 KB limit (and was stopped there). */
  truncated: boolean
}

export interface VerifierBuild {
  ok: boolean
  stderr: string
}

export interface VerifierRebuild {
  compile: VerifierBuild
  run: VerifierRun | null
}

export interface VerifierToolchain {
  compiler: string | null
  valgrind: string | null
  imageDigest: string | null
}

export interface VerifierReply {
  toolchain: VerifierToolchain
  compile: VerifierBuild & { warnings: string[] }
  /**
   * Only for `check: "stdout"` with a build that compiled. A step is null when
   * the service skipped it: an earlier one plainly failed — exit ≠ 0, killed,
   * a failed build (#178). run1 always runs.
   */
  runs: {
    run1: VerifierRun
    run2: VerifierRun | null
    o2: VerifierRebuild | null
    sanitize: VerifierRebuild | null
    valgrind: VerifierRun | null
  } | null
}

export interface QuizVerifier {
  /**
   * Rejects with `VerifierUnavailableError` when the service can't be reached or answers wrongly,
   * `VerifierRejectedError` when it refuses the program itself (too long, a bad request).
   */
  verify(request: VerifierRequest): Promise<VerifierReply>
  /**
   * The toolchain the service runs now (`GET /health`), asked when a Sitting
   * opens (#179) — quickly: rejects with `VerifierUnavailableError` after
   * `HEALTH_TIMEOUT_MS` or on any wrong answer.
   */
  identity(): Promise<VerifierToolchain>
}

export class VerifierUnavailableError extends Error {
  constructor(cause: string) {
    super(`ติดต่อ Verifier ไม่ได้ (${cause})`)
    this.name = "VerifierUnavailableError"
  }
}

/** The service refused the program (HTTP 400) — the file's fault: verify fails, it isn't pending. */
export class VerifierRejectedError extends Error {
  constructor(reason: string) {
    super(`Verifier ไม่รับโปรแกรมนี้: ${reason}`)
    this.name = "VerifierRejectedError"
  }
}

const VERIFIER_URL = process.env.VERIFIER_URL ?? "http://localhost:2100"
/**
 * One program: up to four 30 s builds and five 5 s runs, plus waiting its turn
 * (it shares the Runner's RUNNER_CONCURRENCY slots, ahead of every Lab job) —
 * a request that outlasts this is pending.
 */
const REQUEST_TIMEOUT_MS = 5 * 60_000

/** Opening a Sitting waits no longer than this for `/health` before using the Last Seen Runner Identity. */
export const HEALTH_TIMEOUT_MS = 2_000

export const httpVerifier: QuizVerifier = {
  async identity() {
    let body: { toolchain?: Partial<VerifierToolchain> } | null
    try {
      const res = await fetch(`${VERIFIER_URL}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) })
      body = res.ok ? await res.json() : null
    } catch (err) {
      throw new VerifierUnavailableError(err instanceof Error ? err.message : String(err))
    }
    const t = body?.toolchain
    // A /health without both versions can't be compared: treat it as no answer (the last seen one is used).
    if (!t || typeof t !== "object" || !t.compiler || !t.valgrind) throw new VerifierUnavailableError("no toolchain in /health")
    return { compiler: t.compiler ?? null, valgrind: t.valgrind ?? null, imageDigest: t.imageDigest ?? null }
  },
  async verify(request) {
    let res: Response
    try {
      res = await fetch(`${VERIFIER_URL}/verify`, {
        method: "POST",
        // The same Bearer token as the Runner's /run (ADR 0016).
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RUNNER_TOKEN ?? ""}` },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (err) {
      throw new VerifierUnavailableError(err instanceof Error ? err.message : String(err))
    }
    const body = await res.json().catch(() => null)
    if (res.status === 400) throw new VerifierRejectedError(body?.error ?? "bad request")
    if (!res.ok || !body || typeof body !== "object" || !("compile" in body)) {
      throw new VerifierUnavailableError(`HTTP ${res.status}${body?.error ? `: ${body.error}` : ""}`)
    }
    return body as VerifierReply
  },
}

let testVerifier: QuizVerifier | null = null
/** Route-level seam, like `setTestRunner`: tests inject a fake Verifier; null restores the real one. */
export function setTestVerifier(verifier: QuizVerifier | null): void {
  testVerifier = verifier
}
export function getQuizVerifier(): QuizVerifier {
  return testVerifier ?? httpVerifier
}
