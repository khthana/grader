// What a Student may upload for a Lab (SPEC_Lab_Grader §4, #161): one file per
// file the pack names, kept under the pack's name whatever it was called on the
// Student's machine (`Lab1 (1).cpp` → `lab1.cpp`), each no larger than its
// `max_kb`, text in UTF-8 (a BOM is accepted and stripped). Pure.
import { createHash } from "node:crypto"
import type { LabPackFile } from "./pack"

export interface LabFile {
  /** The file as UTF-8 text, BOM stripped — what is checked and served back. */
  text: string
  /** Of the text's UTF-8 bytes. */
  sha256: string
}

export interface LabFileError {
  /** The pack's file name. */
  file: string
  message: string
}

const BOM = [0xef, 0xbb, 0xbf]
const hasBom = (b: Uint8Array) => BOM.every((byte, i) => b[i] === byte)

function readOne(spec: LabPackFile, bytes: Uint8Array | undefined): LabFile | string {
  if (!bytes) return "ยังไม่ได้เลือกไฟล์"
  if (bytes.length > spec.maxKb * 1024) return `ไฟล์ใหญ่เกิน ${spec.maxKb} KB`
  if (bytes.includes(0)) return "เป็นไฟล์ binary — ส่งได้เฉพาะไฟล์ข้อความ"
  const body = hasBom(bytes) ? bytes.subarray(BOM.length) : bytes
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body)
  } catch {
    return "ไม่ใช่ข้อความ UTF-8 — บันทึกไฟล์เป็น UTF-8 แล้วส่งใหม่"
  }
  return { text, sha256: createHash("sha256").update(body).digest("hex") }
}

/**
 * The pack's files from an upload (`uploads` keyed by the pack's file name):
 * every file kept, or every file's problem. An upload the pack doesn't name
 * is ignored.
 */
export function readLabFiles(
  packFiles: LabPackFile[],
  uploads: Map<string, Uint8Array>
): { ok: true; files: Record<string, LabFile> } | { ok: false; errors: LabFileError[] } {
  const files: Record<string, LabFile> = {}
  const errors: LabFileError[] = []
  for (const spec of packFiles) {
    const read = readOne(spec, uploads.get(spec.name))
    if (typeof read === "string") errors.push({ file: spec.name, message: read })
    else files[spec.name] = read
  }
  return errors.length ? { ok: false, errors } : { ok: true, files }
}
