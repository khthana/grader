// What staff are told about an open Sitting Window's close (#203): the toast
// after "เปิด" names the close the server set (an Exit Ticket's ten-minute
// default included), and the open line counts down to it. Pure.
import { formatClock } from "@/lib/time/format"

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** "ปิดใน 10 นาที" / "ปิดใน 1 ชม. 30 นาที" — null when no close, it has passed, or it is a day or more away (the range says it). */
export function closesInText(closesAt: string | Date | null, now: Date = new Date()): string | null {
  if (!closesAt) return null
  const left = new Date(closesAt).getTime() - now.getTime()
  if (left <= 0 || left >= DAY) return null
  const minutes = Math.ceil(left / MINUTE)
  const [h, m] = [Math.floor(minutes / 60), minutes % 60]
  if (h === 0) return `ปิดใน ${m} นาที`
  return m === 0 ? `ปิดใน ${h} ชม.` : `ปิดใน ${h} ชม. ${m} นาที`
}

/** The toast after "+N นาที" (#204), from the close in the server's response. */
export function extendedMessage(groupLabel: string, minutes: number, closesAt: string | Date, now: Date = new Date()): string {
  return `ขยายเวลา ${groupLabel} +${minutes} นาที — ปิดเองเวลา ${formatClock(closesAt, now)}`
}

/** The toast after opening a Group's window, from the close in the server's response. */
export function openedMessage(groupLabel: string, closesAt: string | Date | null, now: Date = new Date()): string {
  const opened = `เปิดให้ทำ ${groupLabel} แล้ว`
  return closesAt ? `${opened} — ปิดเองเวลา ${formatClock(closesAt, now)}` : `${opened} — ยังไม่ตั้งเวลาปิด จะไม่ปิดเอง`
}
