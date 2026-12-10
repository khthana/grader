// Reading a repository tarball (#215, SPEC_GitHub_Grader §6.1 step 1): GitHub's
// `.tar.gz` of one commit, read in memory into `{ path: bytes }`. Safe by rule:
// an entry with a `..` part or an absolute path refuses the whole archive (it
// was made to escape), symlinks and hard links are skipped, and the files may
// not add up to more than the pack's `repo_max_mb`. GitHub puts everything
// under one top folder (`owner-repo-sha/`) — it is taken off. Pure.
import { gunzipSync } from "node:zlib"

export class TarballError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "TarballError"
  }
}

const BLOCK = 512
const decoder = new TextDecoder()

/** A NUL-terminated header field as text. */
function field(block: Uint8Array, start: number, length: number): string {
  const bytes = block.subarray(start, start + length)
  const end = bytes.indexOf(0)
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end))
}

/** A header's octal number (sizes), or a base-256 one for a huge file. */
function octal(block: Uint8Array, start: number, length: number): number {
  if (block[start] & 0x80) {
    let n = 0
    for (let i = start + 1; i < start + length; i++) n = n * 256 + block[i]
    return n
  }
  const text = field(block, start, length).trim()
  if (!text) return 0
  if (!/^[0-7]+$/.test(text)) throw new TarballError("ไฟล์ repository เสีย (ขนาดไฟล์อ่านไม่ได้)")
  return parseInt(text, 8)
}

/** The `path` of a pax extended header (`<len> path=<value>\n` records), if it has one. */
function paxPath(data: Uint8Array): string | null {
  const text = decoder.decode(data)
  for (const record of text.split("\n")) {
    const eq = record.indexOf("=")
    const key = record.slice(record.indexOf(" ") + 1, eq)
    if (eq > 0 && key === "path") return record.slice(eq + 1)
  }
  return null
}

/**
 * The path below GitHub's top folder, or null for the top folder itself.
 * Throws on an absolute path or a `..` part — the archive is refused.
 */
function repoPath(raw: string): string | null {
  if (raw.startsWith("/")) throw new TarballError(`ไฟล์ใน repository มี path ที่ไม่ปลอดภัย: ${raw}`)
  const parts = raw.split("/").filter((p) => p !== "" && p !== ".")
  if (parts.includes("..")) throw new TarballError(`ไฟล์ใน repository มี path ที่ไม่ปลอดภัย: ${raw}`)
  return parts.length > 1 ? parts.slice(1).join("/") : null
}

/** Every regular file of a repository tarball by its path in the repository. */
export function readRepositoryTarball(gz: Uint8Array, maxBytes: number): Record<string, Uint8Array> {
  let tar: Uint8Array
  try {
    // Headers and padding cost a block or two a file — room for many small files;
    // the files' own size is checked exactly below. A bomb stops here.
    tar = gunzipSync(gz, { maxOutputLength: maxBytes * 2 + 32 * 1024 * 1024 })
  } catch (err) {
    if (err instanceof RangeError) throw new TarballError(`repository ใหญ่เกิน ${maxBytes / 1024 / 1024} MB`)
    throw new TarballError("อ่านไฟล์ repository ไม่ได้ (ไม่ใช่ .tar.gz)")
  }
  const files: Record<string, Uint8Array> = {}
  let total = 0
  let nextPath: string | null = null
  for (let at = 0; at + BLOCK <= tar.length; ) {
    const header = tar.subarray(at, at + BLOCK)
    if (header.every((b) => b === 0)) break
    const size = octal(header, 124, 12)
    const type = String.fromCharCode(header[156] || 48)
    const dataStart = at + BLOCK
    if (dataStart + size > tar.length) throw new TarballError("ไฟล์ repository ไม่ครบ")
    const data = tar.subarray(dataStart, dataStart + size)
    at = dataStart + Math.ceil(size / BLOCK) * BLOCK

    if (type === "x") {
      nextPath = paxPath(data)
      continue
    }
    if (type === "L") {
      nextPath = field(data, 0, data.length)
      continue
    }
    if (type === "g") continue
    const prefix = field(header, 345, 155)
    const name = nextPath ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100))
    nextPath = null
    const path = repoPath(name)
    // Only regular files: directories, symlinks, hard links, devices are skipped.
    if (path === null || (type !== "0" && type !== "7")) continue
    total += size
    if (total > maxBytes) throw new TarballError(`repository ใหญ่เกิน ${maxBytes / 1024 / 1024} MB`)
    files[path] = data.slice()
  }
  return files
}
