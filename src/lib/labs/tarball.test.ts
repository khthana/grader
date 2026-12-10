import { describe, it, expect } from "vitest"
import { makeTarball, paxRecord } from "@/lib/test-support/tar"
import { readRepositoryTarball, TarballError } from "./tarball"

const MB = 1024 * 1024
const text = (files: Record<string, Uint8Array>) =>
  Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new TextDecoder().decode(v)]))

describe("readRepositoryTarball (#215)", () => {
  it("reads every file under GitHub's top folder, by its path in the repository", () => {
    const gz = makeTarball([
      { name: "src/", type: "5" },
      { name: "src/main.cpp", data: "int main() {}\n" },
      { name: "README.md", data: "# team" },
    ])
    expect(text(readRepositoryTarball(gz, MB))).toEqual({ "src/main.cpp": "int main() {}\n", "README.md": "# team" })
  })

  it("takes a long path from a pax header", () => {
    const long = `${"d".repeat(120)}/file.h`
    const gz = makeTarball([
      { name: "!pax_global_header", type: "g", data: "52 comment=abc\n" },
      { name: "PaxHeader", type: "x", data: paxRecord(`Cyber-OOP-69-team-1-abc1234/${long}`) },
      { name: "ignored-short-name", data: "x" },
    ])
    expect(Object.keys(readRepositoryTarball(gz, MB))).toEqual([long])
  })

  it("refuses an entry with a .. part or an absolute path", () => {
    expect(() => readRepositoryTarball(makeTarball([{ name: "../../etc/x", data: "pwn" }]), MB)).toThrow(TarballError)
    expect(() => readRepositoryTarball(makeTarball([{ name: "!/etc/passwd", data: "pwn" }]), MB)).toThrow(/ไม่ปลอดภัย/)
  })

  it("skips symlinks and hard links", () => {
    const gz = makeTarball([
      { name: "link", type: "2", linkname: "/etc/passwd" },
      { name: "up", type: "2", linkname: "../../secret" },
      { name: "hard", type: "1", linkname: "README.md" },
      { name: "README.md", data: "ok" },
    ])
    expect(Object.keys(readRepositoryTarball(gz, MB))).toEqual(["README.md"])
  })

  it("stops over the size limit", () => {
    const gz = makeTarball([
      { name: "a.bin", data: new Uint8Array(600 * 1024) },
      { name: "b.bin", data: new Uint8Array(600 * 1024) },
    ])
    expect(() => readRepositoryTarball(gz, MB)).toThrow(/ใหญ่เกิน 1 MB/)
    expect(Object.keys(readRepositoryTarball(gz, 2 * MB))).toEqual(["a.bin", "b.bin"])
  })

  it("a gzip bomb stops while inflating", () => {
    const gz = makeTarball([{ name: "zeros.bin", data: new Uint8Array(12 * MB) }])
    expect(gz.length).toBeLessThan(MB)
    expect(() => readRepositoryTarball(gz, MB)).toThrow(/ใหญ่เกิน 1 MB/)
  })

  it("a path with a backslash is just a file name", () => {
    const gz = makeTarball([{ name: "odd\\name.txt", data: "x" }])
    expect(Object.keys(readRepositoryTarball(gz, MB))).toEqual(["odd\\name.txt"])
  })

  it("not a gzip → refused", () => {
    expect(() => readRepositoryTarball(new TextEncoder().encode("nope"), MB)).toThrow(TarballError)
  })
})
