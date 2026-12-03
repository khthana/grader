import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// Feature names users no longer see (spec #186; each entry names its ticket). The code
// keeps its names (Graded Quiz, Quiz, Lab); only the on-screen text changed —
// CONTEXT.md records both.
const RETIRED_WORDS = [
  "แบบทดสอบย่อย", // → "Quiz" (#187)
]

const SRC = join(__dirname, "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

describe("retired on-screen feature names", () => {
  const files = sourceFiles(SRC)

  it("reads the source tree", () => {
    expect(files.length).toBeGreaterThan(100)
  })

  for (const word of RETIRED_WORDS) {
    it(`no source file still says "${word}"`, () => {
      const hits = files.flatMap((file) =>
        readFileSync(file, "utf8")
          .split("\n")
          .flatMap((line, i) => (line.includes(word) ? [`${relative(SRC, file)}:${i + 1}`] : []))
      )
      expect(hits).toEqual([])
    })
  }
})
