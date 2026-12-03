// X1 (#194): the course's twelve Exit Tickets import as kind "exit" and pass
// verify on the real course toolchain. The files hold the answer keys, so they
// live outside the repo — EXIT_TICKETS_DIR, or requirement/material (never
// committed: the repo is public, and it is gitignored). Skipped when the files
// or the Verifier image are absent. Not part of `npm test`; run `npm run test:verifier`.
import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { parseGradedQuizImport } from "@/lib/graded-quizzes/import"
import { verifyContent } from "@/lib/graded-quizzes/verify"
import { cliVerifier } from "./cli-verifier"

const DIR = process.env.EXIT_TICKETS_DIR ?? path.resolve(__dirname, "../requirement/material")
const WEEKS = Array.from({ length: 12 }, (_, i) => `W${String(i + 1).padStart(2, "0")}`)
const fileOf = (week: string) => path.join(DIR, week, "instructor", `${week}_ExitTicket.json`)
const HAVE_FILES = WEEKS.every((w) => existsSync(fileOf(w)))
const IMAGE = process.env.VERIFIER_IMAGE ?? "grader-verifier"
function haveImage() {
  try {
    execFileSync("docker", ["image", "inspect", IMAGE], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

describe.skipIf(!HAVE_FILES || !haveImage())("X1 — the W01–W12 Exit Tickets import and pass verify", () => {
  it.each(WEEKS)("%s", async (week) => {
    const parsed = parseGradedQuizImport(JSON.parse(readFileSync(fileOf(week), "utf-8")), { language: "cpp" })
    if (!parsed.ok) throw new Error(`${week}: ${JSON.stringify(parsed.errors)}`)
    expect(parsed.quiz.kind).toBe("exit")
    const report = await verifyContent(parsed.quiz, cliVerifier)
    const failed = report.programs.filter((p) => !p.ok).map((p) => `${p.questionId}: ${p.message}`)
    expect(failed).toEqual([])
    expect(report.status).toBe("passed")
  })
})
