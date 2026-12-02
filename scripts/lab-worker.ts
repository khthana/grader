// The lab-worker (ADR 0017, #160): runs the Lab queue — claims each run in
// priority order, checks it through the Runner, stores the result. The Compose
// service `lab-worker` runs it; on the host: `npx tsx scripts/lab-worker.ts`.
//
// Env: DATABASE_URL; RUNNER_URL (else VERIFIER_URL, else http://localhost:2100)
// and RUNNER_TOKEN for the Runner; LAB_WORKER_CONCURRENCY runs at once (default 2 —
// keep it at most the Runner's RUNNER_CONCURRENCY, or the extra wait in its queue).
import { readFileSync } from "node:fs"
import { Pool } from "pg"
import type { Queryable } from "../src/lib/db"
import { processNextRun } from "../src/lib/labs/queue"
import { getLabRunner } from "../src/lib/labs/runner"

if (!process.env.DATABASE_URL) {
  try {
    for (const line of readFileSync(".env.local", "utf8").split("\n")) {
      const match = line.match(/^([^#=]+)=(.*)$/)
      if (match) process.env[match[1].trim()] = match[2].trim()
    }
  } catch { /* .env.local not found — rely on the environment */ }
}

/** How long a loop waits when the queue is empty, or after the Runner couldn't be reached. */
const IDLE_MS = 2_000
const RETRY_MS = 15_000

const concurrency = Math.max(1, Number(process.env.LAB_WORKER_CONCURRENCY) || 2)
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const db = pool as unknown as Queryable
const runner = getLabRunner()
let stopping = false

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function loop(n: number): Promise<void> {
  while (!stopping) {
    try {
      const run = await processNextRun(db, runner, new Date())
      if (run) console.log(`[${n}] run ${run.runId} ${run.kind}: ${run.outcome}`)
      if (!run) await sleep(IDLE_MS)
      else if (run.outcome === "retry") await sleep(RETRY_MS)
    } catch (err) {
      console.error(`[${n}]`, err instanceof Error ? err.message : err)
      await sleep(RETRY_MS)
    }
  }
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    // A run in progress finishes; one cut off is taken back as stuck later.
    stopping = true
  })
}

console.log(`lab-worker: ${concurrency} at once`)
Promise.all(Array.from({ length: concurrency }, (_, i) => loop(i + 1)))
  .then(() => pool.end())
  .then(() => process.exit(0))
