import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { readLabFiles } from "./upload"

const packFiles = [
  { name: "lab1.cpp", maxKb: 1 },
  { name: "notes.txt", maxKb: 2 },
]
const bytes = (s: string) => new TextEncoder().encode(s)
const sha = (s: string) => createHash("sha256").update(bytes(s)).digest("hex")
const both = (lab1: Uint8Array, notes: Uint8Array = bytes("ok")) => new Map([["lab1.cpp", lab1], ["notes.txt", notes]])

describe("readLabFiles", () => {
  it("keeps each file under the pack's name, with its sha256", () => {
    const r = readLabFiles(packFiles, both(bytes("int main(){}\n"), bytes("ไทย")))
    expect(r).toEqual({
      ok: true,
      files: {
        "lab1.cpp": { text: "int main(){}\n", sha256: sha("int main(){}\n") },
        "notes.txt": { text: "ไทย", sha256: sha("ไทย") },
      },
    })
  })

  it("strips a UTF-8 BOM (and hashes what is kept)", () => {
    const r = readLabFiles(packFiles, both(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes("x")])))
    expect(r).toMatchObject({ ok: true, files: { "lab1.cpp": { text: "x", sha256: sha("x") } } })
  })

  it("takes a file exactly at max_kb", () => {
    expect(readLabFiles(packFiles, both(bytes("a".repeat(1024)))).ok).toBe(true)
  })

  it.each([
    ["over max_kb", both(bytes("a".repeat(1025))), { file: "lab1.cpp", message: "ไฟล์ใหญ่เกิน 1 KB" }],
    ["binary (a NUL byte)", both(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1])), { file: "lab1.cpp", message: "เป็นไฟล์ binary — ส่งได้เฉพาะไฟล์ข้อความ" }],
    ["not UTF-8", both(new Uint8Array([0x63, 0xe0, 0x20])), { file: "lab1.cpp", message: "ไม่ใช่ข้อความ UTF-8 — บันทึกไฟล์เป็น UTF-8 แล้วส่งใหม่" }],
    ["missing", new Map([["notes.txt", bytes("ok")]]), { file: "lab1.cpp", message: "ยังไม่ได้เลือกไฟล์" }],
  ])("refuses a file %s", (_name, uploads, error) => {
    expect(readLabFiles(packFiles, uploads)).toEqual({ ok: false, errors: [error] })
  })

  it("reports every file's problem at once", () => {
    const r = readLabFiles(packFiles, new Map([["notes.txt", bytes("a".repeat(3000))]]))
    expect(r).toEqual({
      ok: false,
      errors: [
        { file: "lab1.cpp", message: "ยังไม่ได้เลือกไฟล์" },
        { file: "notes.txt", message: "ไฟล์ใหญ่เกิน 2 KB" },
      ],
    })
  })

  it("ignores an upload the pack doesn't name", () => {
    const uploads = both(bytes("x"))
    uploads.set("overlay.cpp", bytes("evil"))
    const r = readLabFiles(packFiles, uploads)
    expect(r.ok && Object.keys(r.files)).toEqual(["lab1.cpp", "notes.txt"])
  })
})
