// Reading a Student's source the way a Lab Pack's hints do (SPEC_Lab_Grader §5.5):
// on the code with comments and string / char literals taken out, so a comment
// that explains why `scanf` was wrong never raises the `printf` hint. Pure.
import type { LabHint } from "./pack"

/**
 * The source without comments and string / char literals (a literal becomes
 * `""` / `''`). Every line break is kept, so a line of the result is the same
 * line of the source (#162 highlights hint lines by it).
 */
export function stripCode(src: string): string {
  let out = ""
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    if (src.startsWith("//", i)) {
      const j = src.indexOf("\n", i)
      i = j < 0 ? n : j
    } else if (src.startsWith("/*", i)) {
      const j = src.indexOf("*/", i + 2)
      const end = j < 0 ? n : j + 2
      out += " " + newlinesIn(src, i, end)
      i = end
    } else if (c === "'" && isDigitSeparator(src, i)) {
      out += c
      i += 1
    } else if (c === '"' || c === "'") {
      const start = i
      i += 1
      while (i < n && src[i] !== c) i += src[i] === "\\" ? 2 : 1
      i += 1
      out += c + c + newlinesIn(src, start, Math.min(i, n))
    } else {
      out += c
      i += 1
    }
  }
  return out
}

/** The line breaks in src[from, to) — kept where text is taken out, so lines still line up. */
const newlinesIn = (src: string, from: number, to: number) => "\n".repeat((src.slice(from, to).match(/\n/g) ?? []).length)

/** A `'` inside a number (C++14 `1'000`, `0xFF'FF`): the token before it starts with a digit. */
function isDigitSeparator(src: string, i: number): boolean {
  let j = i
  while (j > 0 && /[0-9A-Za-z'.]/.test(src[j - 1])) j--
  return j < i && /[0-9]/.test(src[j]) && /[0-9A-Za-z]/.test(src[i + 1] ?? "")
}

/**
 * The tail comment: the `//` or `/* *\/` block after the last line of code
 * ("" when there is none). Lab 1 asks Students to explain their findings there.
 */
export function tailComment(src: string): string {
  const lines = src.trimEnd().split("\n")
  const block: string[] = []
  /** Where the /* *\/ block being read started in `block` (null = not inside one). */
  let blockStart: number | null = null
  for (let k = lines.length - 1; k >= 0; k--) {
    const line = lines[k]
    const s = line.trim()
    if (blockStart !== null) {
      if (!s.includes("/*")) {
        block.push(line)
        continue
      }
      if (s.startsWith("/*")) {
        block.push(line)
        blockStart = null
        continue
      }
      // the block opens after code on this line: it isn't after the last line of code
      block.length = blockStart
      break
    }
    if (!s || s.startsWith("//")) {
      block.push(line)
      continue
    }
    if (s.endsWith("*/")) {
      if (s.startsWith("/*")) block.push(line)
      else if (s.includes("/*")) break // code, then a comment on the same line
      else {
        blockStart = block.length
        block.push(line)
      }
      continue
    }
    break
  }
  return block.reverse().join("\n").trim()
}

/** The ids of the hints this source raises, in pack order. */
export function findHints(hints: LabHint[], src: string): string[] {
  const code = stripCode(src)
  const tail = tailComment(src)
  return hints
    .filter(({ rule }) => {
      if ("match" in rule) return new RegExp(rule.match).test(code)
      if ("absent" in rule) return !new RegExp(rule.absent).test(code)
      return !tail
    })
    .map((h) => h.id)
}

/**
 * The 1-based lines of `src` each `match` hint is raised on (#162 — the review
 * page highlights them), read on `stripCode` like `findHints`. A hint with no
 * line (`absent`, `special`) or that matches nowhere is left out.
 */
export function hintLines(hints: LabHint[], src: string): Record<string, number[]> {
  const lines = stripCode(src).split("\n")
  const out: Record<string, number[]> = {}
  for (const { id, rule } of hints) {
    if (!("match" in rule)) continue
    const re = new RegExp(rule.match)
    const found = lines.flatMap((line, k) => (re.test(line) ? [k + 1] : []))
    if (found.length) out[id] = found
  }
  return out
}
