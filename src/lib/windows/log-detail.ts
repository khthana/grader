// What a window change's log says (#200) — the Round Window, Sitting Window and
// Lab Window logs all write it: per window, each time that changed, in Thai time
// with its date ("กลุ่ม 1: เปิด 3 ธ.ค. 69 18:39 ปิด 3 ธ.ค. 69 18:49"), a cleared
// time as ล้าง; a window the change left as it was is not named. Pure; formats
// in Asia/Bangkok whatever the server's zone.

/** The times a window has, each with its name in the log, in order. */
export type TimeFields<K extends string> = readonly (readonly [K, string])[]

export const OPEN_CLOSE: TimeFields<"opensAt" | "closesAt"> = [
  ["opensAt", "เปิด"],
  ["closesAt", "ปิด"],
]
export const OPEN_DUE_CLOSE: TimeFields<"opensAt" | "dueAt" | "closesAt"> = [
  ["opensAt", "เปิด"],
  ["dueAt", "กำหนดส่ง"],
  ["closesAt", "ปิด"],
]

/** An instant as the log writes it: day, month, 2-digit พ.ศ., 24-hour time, Bangkok. */
export const logInstant = (d: Date) =>
  d.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })

type Times<K extends string> = Record<K, Date | null>

/** One window's part — its name and the times that changed — or null when none did. */
export function windowChangeLine<K extends string>(
  windowName: string,
  was: Times<K> | undefined,
  now: Times<K>,
  fields: TimeFields<K>
): string | null {
  const changed = fields
    .filter(([k]) => (was?.[k]?.getTime() ?? null) !== (now[k]?.getTime() ?? null))
    .map(([k, label]) => `${label} ${now[k] ? logInstant(now[k]) : "ล้าง"}`)
  return changed.length > 0 ? `${windowName}: ${changed.join(" ")}` : null
}

/** The whole detail: every changed window's part, then anything else the change set; ไม่เปลี่ยน when nothing did. */
export function windowChangeDetail(lines: (string | null)[], extra: string[] = []): string {
  const parts = [...lines.filter((l): l is string => l !== null), ...extra]
  return parts.length > 0 ? parts.join("; ") : "ไม่เปลี่ยน"
}
