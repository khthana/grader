// Crafting `.tar.gz` archives for tests (#215): ustar headers by hand, so an
// entry can be anything — `../x`, an absolute path, a symlink, a pax path.
import { gzipSync } from "node:zlib"

export interface TarEntry {
  name: string
  /** "0" file (default), "2" symlink, "5" directory, "x" pax header. */
  type?: string
  data?: string | Uint8Array
  linkname?: string
}

function header(name: string, size: number, type: string, linkname = ""): Uint8Array {
  const h = new Uint8Array(512)
  const put = (text: string, at: number) => h.set(new TextEncoder().encode(text), at)
  put(name.slice(0, 100), 0)
  put("0000644\0", 100)
  put("0000000\0", 108)
  put("0000000\0", 116)
  put(size.toString(8).padStart(11, "0") + "\0", 124)
  put("00000000000\0", 136)
  put("        ", 148)
  put(type, 156)
  put(linkname, 157)
  put("ustar\0", 257)
  put("00", 263)
  let sum = 0
  for (const b of h) sum += b
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148)
  return h
}

/** A GitHub-style tarball: every entry under `top/` unless its name starts with "!" (taken as is). */
export function makeTarball(entries: TarEntry[], top = "Cyber-OOP-69-team-1-abc1234"): Uint8Array {
  const blocks: Uint8Array[] = [header(`${top}/`, 0, "5")]
  for (const e of entries) {
    const name = e.name.startsWith("!") ? e.name.slice(1) : `${top}/${e.name}`
    const data = typeof e.data === "string" ? new TextEncoder().encode(e.data) : (e.data ?? new Uint8Array())
    blocks.push(header(name, data.length, e.type ?? "0", e.linkname))
    blocks.push(data)
    const pad = (512 - (data.length % 512)) % 512
    if (pad) blocks.push(new Uint8Array(pad))
  }
  blocks.push(new Uint8Array(1024))
  const size = blocks.reduce((s, b) => s + b.length, 0)
  const tar = new Uint8Array(size)
  let at = 0
  for (const b of blocks) {
    tar.set(b, at)
    at += b.length
  }
  return gzipSync(tar)
}

/** A pax extended header record giving the next entry's path. */
export function paxRecord(path: string): string {
  const body = ` path=${path}\n`
  let len = body.length
  while (String(len).length + body.length !== len) len = String(len).length + body.length
  return `${len}${body}`
}
