// The Verifier's own `--cli` mode in a fresh container with no network and the
// Compose security options — a QuizVerifier for the docker tests
// (`npm run test:verifier`). Needs Docker and the image (VERIFIER_IMAGE or
// `grader-verifier`).
import { spawn } from "node:child_process"
import type { QuizVerifier, VerifierReply, VerifierRequest } from "@/lib/graded-quizzes/verifier"
import { SANDBOX_FLAGS } from "./sandbox-flags"

const IMAGE = process.env.VERIFIER_IMAGE ?? "grader-verifier"

export const cliVerifier: QuizVerifier = {
  identity: () => Promise.reject(new Error("not asked")),
  verify(request: VerifierRequest) {
    return new Promise<VerifierReply>((resolve, reject) => {
      const p = spawn("docker", [
        "run", "--rm", "-i", "--network", "none",
        // Compose's security options: root inside, only the caps to drop each process to its uid.
        ...SANDBOX_FLAGS,
        IMAGE, "python3", "/srv/server.py", "--cli",
      ])
      let out = ""
      let err = ""
      p.stdout.on("data", (d) => (out += d))
      p.stderr.on("data", (d) => (err += d))
      p.on("error", reject)
      p.on("close", (code) => {
        if (code !== 0) reject(new Error(`docker exited ${code}: ${err}`))
        else resolve(JSON.parse(out) as VerifierReply)
      })
      p.stdin.end(JSON.stringify(request))
    })
  },
}
