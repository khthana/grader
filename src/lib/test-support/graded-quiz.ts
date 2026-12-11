// Test seeding for Graded Quizzes (#136): the Week 3 quiz, Sitting Windows and
// attempts set relative to the real clock (no clock seam — ADR 0014 testing).
import exitTicket from "@/lib/graded-quizzes/fixtures/exit-ticket.json"
import type { Queryable } from "@/lib/db"
import type { CourseKey } from "@/lib/courses/types"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { createGradedQuiz, getGradedQuizForCourse } from "@/lib/graded-quizzes/repository"
import { saveSittingWindows } from "@/lib/graded-quizzes/windows"
import { startAttempt } from "@/lib/graded-quizzes/attempt-repository"
import { fileOrderDraw } from "@/lib/graded-quizzes/randomize"
import { programsToVerify, type VerifyReport } from "@/lib/graded-quizzes/verify"
import type { QuizVerifier, VerifierReply, VerifierRun } from "@/lib/graded-quizzes/verifier"
import type { GradedQuizContent } from "@/lib/graded-quizzes/import"
import w03 from "@/lib/graded-quizzes/fixtures/w03-quiz.json"

export const MINUTE = 60_000
export const ACCESS_CODE = "4821"

/** The Week 3 Graded Quiz (20 minutes, 5 questions, 6 points) as Version 1. */
export async function seedGradedQuiz(db: Queryable, key: CourseKey, createdBy: number): Promise<number> {
  const parsed = parseGradedQuizImport(w03, { language: "cpp" })
  if (!parsed.ok) throw new Error("W3 fixture does not parse")
  return createGradedQuiz(db, key, { weekId: null, content: parsed.quiz, createdBy, verification: PASSED })
}

/** An Exit Ticket (#194) from the hand-written fixture (an mcq + a short; nothing to verify). */
export async function seedExitTicket(
  db: Queryable,
  key: CourseKey,
  createdBy: number,
  verification: VerifyReport = NOT_NEEDED
): Promise<number> {
  const parsed = parseGradedQuizImport(exitTicket, { language: "cpp" })
  if (!parsed.ok) throw new Error("Exit Ticket fixture does not parse")
  return createGradedQuiz(db, key, { weekId: null, content: parsed.quiz, createdBy, verification })
}

const NOT_NEEDED: VerifyReport = { status: "not-needed", message: null, toolchain: null, programs: [], verifiedAt: "2026-12-01T00:00:00.000Z" }

/** A Milestone Check (#219): the Exit Ticket fixture as kind check, tied to `milestoneLabId`. */
export async function seedMilestoneCheck(
  db: Queryable,
  key: CourseKey,
  createdBy: number,
  milestoneLabId: number | null,
  quizKey = "TEST-check"
): Promise<number> {
  const parsed = parseGradedQuizImport({ ...exitTicket, kind: "check", key: quizKey }, { language: "cpp" })
  if (!parsed.ok) throw new Error("Milestone Check fixture does not parse")
  return createGradedQuiz(db, key, { weekId: null, milestoneLabId, content: parsed.quiz, createdBy, verification: NOT_NEEDED })
}

/** A Version's report with every program passed (seeding skips the Verifier). */
export const PASSED: VerifyReport = {
  status: "passed",
  message: null,
  toolchain: { compiler: "g++ (Ubuntu 13.3.0) 13.3.0", valgrind: "valgrind-3.22.0", imageDigest: "test" },
  programs: [],
  verifiedAt: "2026-12-01T00:00:00.000Z",
}

/**
 * A fake Verifier that answers like the real service for a file whose
 * programs are all right: each program prints its expected output, a
 * compile-error claim fails with its words. `ok: false` makes every program
 * print something else.
 */
export function fakeVerifierFor(content: GradedQuizContent, opts: { ok?: boolean } = {}): QuizVerifier {
  const programs = programsToVerify(content)
  const toolchain = PASSED.toolchain!
  const ran = (stdout: string): VerifierRun => ({ exitCode: 0, stdout, stderr: "", timedOut: false, truncated: false })
  return {
    async identity() {
      return toolchain
    },
    async verify(req): Promise<VerifierReply> {
      const e = programs.find((p) => p.source === req.source && p.expectation.check === req.check)?.expectation
      if (e?.check === "compile-error") {
        return { toolchain, compile: { ok: false, stderr: `error: ${e.errorContains}`, warnings: [] }, runs: null }
      }
      const out = opts.ok === false ? "wrong\n" : e?.check === "stdout" ? e.expected : ""
      const build = { ok: true, stderr: "" }
      return {
        toolchain,
        compile: { ...build, warnings: [] },
        runs:
          req.check === "stdout"
            ? {
                run1: ran(out),
                run2: ran(out),
                o2: { compile: build, run: ran(out) },
                sanitize: { compile: build, run: ran(out) },
                valgrind: ran(out),
              }
            : null,
      }
    },
  }
}

export type SittingPhase = "not-open" | "open" | "closed"

/** One Group's Sitting Window, not yet open / open (for an hour) / closed now, with ACCESS_CODE. */
export function setSittingWindow(db: Queryable, quizId: number, groupKey: string, phase: SittingPhase) {
  const at = (min: number) => new Date(Date.now() + min * MINUTE)
  const times = {
    "not-open": { opensAt: at(60), closesAt: at(120) },
    open: { opensAt: at(-5), closesAt: at(60) },
    closed: { opensAt: at(-120), closesAt: at(-60) },
  }[phase]
  return saveSittingWindows(db, quizId, [{ groupKey, ...times, accessCode: ACCESS_CODE }])
}

/** An attempt started `startedMinAgo` minutes ago whose deadline is `deadlineInMs` from now. */
export async function seedAttempt(
  db: Queryable,
  key: CourseKey,
  quizId: number,
  userId: number,
  opts: { startedMinAgo: number; deadlineInMs: number }
) {
  const quiz = await getGradedQuizForCourse(db, key, quizId)
  if (!quiz) throw new Error("no quiz")
  const { attempt } = await startAttempt(db, {
    gradedQuizId: quizId,
    userId,
    versionId: quiz.versionId,
    startedAt: new Date(Date.now() - opts.startedMinAgo * MINUTE),
    deadlineAt: new Date(Date.now() + opts.deadlineInMs),
    draw: fileOrderDraw(quiz.content),
    source: "window",
  })
  return attempt
}
