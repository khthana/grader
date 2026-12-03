import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
// Next's own matcher, so the test reads `source` / `destination` as Next does.
import { compile, match } from "next/dist/compiled/path-to-regexp"
import nextConfig from "../../next.config"

type Redirect = { source: string; destination: string; permanent: boolean }

/** Where Next sends `path`, by the first redirect whose source matches it. */
async function redirectFor(path: string): Promise<{ to: string; permanent: boolean } | null> {
  const redirects = ((await nextConfig.redirects?.()) ?? []) as Redirect[]
  for (const r of redirects) {
    const hit = match(r.source)(path)
    if (hit) return { to: compile(r.destination)(hit.params as object), permanent: r.permanent }
  }
  return null
}

describe("old Pre/Post-test URLs redirect to /pre-post-tests (#189)", () => {
  const base = "/courses/01076021/2569/2"

  it.each(["", "/new", "/7", "/7/pre", "/7/post"])("…/quizzes%s → the same page under pre-post-tests", async (rest) => {
    expect(await redirectFor(`${base}/quizzes${rest}`)).toEqual({ to: `${base}/pre-post-tests${rest}`, permanent: false })
  })

  it("leaves the Graded Quiz (Quiz) pages and the API alone", async () => {
    expect(await redirectFor(`${base}/graded-quizzes/7`)).toBeNull()
    expect(await redirectFor(`/api${base}/quizzes/7`)).toBeNull()
    expect(await redirectFor(`${base}/pre-post-tests/7`)).toBeNull()
  })
})

describe("the old /quizzes shortcut (#189)", () => {
  it("is still a page, the same one as /pre-post-tests", () => {
    const page = join(__dirname, "../app/(app)/quizzes/page.tsx")
    expect(existsSync(page)).toBe(true)
    expect(readFileSync(page, "utf8")).toContain('export { default } from "../pre-post-tests/page"')
  })
})
