import { describe, it, expect } from "vitest"
import { stripCode, tailComment, findHints } from "./source"
import type { LabHint } from "./pack"

describe("stripCode", () => {
  it("drops // and /* */ comments, string and char literals", () => {
    const src = `int main() { // scanf here\n  /* printf( */ puts("printf(\\"x\\")"); char c = '\\''; }\n`
    const code = stripCode(src)
    expect(code).not.toContain("scanf")
    expect(code).not.toContain("printf")
    expect(code).toContain("puts(")
    expect(code).toContain("char c =")
  })

  it("a C++14 digit separator is not a char literal", () => {
    const code = stripCode("int n = 1'000'000, h = 0xFF'FF; printf(x); char c = 'a';\n")
    expect(code).toContain("printf(x)")
    expect(code).toContain("1'000'000")
    expect(code).toContain("char c = ''")
  })

  it("keeps line breaks after a // comment so code on the next line stays separate", () => {
    expect(stripCode("a // x\nb")).toBe("a \nb")
  })
})

describe("tailComment", () => {
  it("is the // block after the last line of code", () => {
    const src = `int main() {}\n\n// ขั้นที่ 3: scanf("%s") หยุดที่ช่องว่าง\n// ขั้นที่ 4: เขียนทับ id\n`
    expect(tailComment(src)).toBe(`// ขั้นที่ 3: scanf("%s") หยุดที่ช่องว่าง\n// ขั้นที่ 4: เขียนทับ id`)
  })

  it("is a /* */ block after the last line of code, one line or many", () => {
    expect(tailComment("int x;\n/* why */\n")).toBe("/* why */")
    expect(tailComment("int x;\n/*\n  because\n*/\n")).toBe("/*\n  because\n*/")
  })

  it("is empty when the file ends with code, or a comment only above the code", () => {
    expect(tailComment("// header\nint main() {}\n")).toBe("")
    expect(tailComment("int main() {} // trailing on the code line\n")).toBe("")
    expect(tailComment("")).toBe("")
  })

  it("a /* */ comment that ends on a line of code is not a tail comment", () => {
    expect(tailComment("int a;\nint main() { return 0; } /* done */\n")).toBe("")
    expect(tailComment("int a;\nint b; /* one\n two */\n")).toBe("")
    expect(tailComment("int a;\n/* one */ /* two */\n")).toBe("/* one */ /* two */")
  })
})

describe("findHints", () => {
  const hints: LabHint[] = [
    { id: "printf", label: "printf", rule: { match: "\\b(printf|scanf)\\s*\\(" } },
    { id: "no-string", label: "string", rule: { absent: "\\bstring\\b(?!\\s*[>.])" } },
    { id: "no-tail-comment", label: "tail", rule: { special: "no-tail-comment" } },
  ]

  it("matches on the code, never on words in comments or strings", () => {
    const src = `#include <string>\nint main() { std::string s; std::cout << "printf(" ; }\n// scanf("%s") stops at spaces\n`
    expect(findHints(hints, src)).toEqual([])
  })

  it("raises match when found, absent when not found, no-tail-comment when there is none", () => {
    const src = `#include <cstdio>\nint main() { printf("%d", 1); }\n`
    expect(findHints(hints, src)).toEqual(["printf", "no-string", "no-tail-comment"])
  })
})
