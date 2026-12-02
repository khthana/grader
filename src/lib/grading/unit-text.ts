// The Thai wording of a Unit Check (#169) — the one place, shared by the
// student editor, "รันเฉลย" and staff views. Pure and client-safe.
import type { UnitCheckReport, UnitFailure } from "@/types"

// Every Test Item passed — a block with none never counts as passed.
export function allItemsPassed(report: Pick<UnitCheckReport, "items" | "passing">): boolean {
  return report.items > 0 && report.passing >= report.items
}

// About how many Test Items one Unit Check can report: each passing one prints
// a nonce-tagged line and Piston cuts a run at ~1 KB of output (#169). Past it
// the editor warns — saving is never blocked.
export const UNIT_ITEM_LIMIT = 50

export function tooManyTestItems(count: number): string | null {
  if (count <= UNIT_ITEM_LIMIT) return null
  return `โค้ดทดสอบมี ${count} ข้อ เกินที่ระบบตรวจได้ (~${UNIT_ITEM_LIMIT} ข้อ) — ข้อท้าย ๆ จะตรวจไม่ถึง แนะนำให้แบ่งเป็นหลายโจทย์ หรือรวม assert ไว้ใน def test_…`
}

// The headline of "รันเฉลย" in unit mode (#170), e.g. "✅ ผ่าน 5/5 ข้อ". With
// 0 items and a failure (broken Unit Test Code, runner down) nothing could be
// counted — the failure's reason says why.
export function unitReferenceHeadline(report: Pick<UnitCheckReport, "items" | "passing" | "failure">): string {
  if (report.items === 0) return report.failure ? "🔴 ตรวจไม่ได้" : "🔴 ไม่มี Test Item ใน Unit Test Code"
  return `${allItemsPassed(report) ? "✅" : "🔴"} ผ่าน ${report.passing}/${report.items} ข้อ`
}

// The one-line feedback of a graded Unit Check.
export function unitFeedback(report: Pick<UnitCheckReport, "items" | "passing">, earned: number, max: number): string {
  if (allItemsPassed(report)) return "ผ่านทุกข้อ!"
  return `ผ่าน ${report.passing}/${report.items} ข้อ — ได้ ${earned}/${max} คะแนน`
}

function errorText(f: UnitFailure): string {
  if (!f.errorType) return ""
  return f.errorMessage ? `${f.errorType}: ${f.errorMessage}` : f.errorType
}

function joined(head: string, detail: string): string {
  return detail ? `${head}: ${detail}` : head
}

// Why the Unit Check stopped, in a Student's words.
export function unitFailureReason(f: UnitFailure): string {
  switch (f.kind) {
    case "assertion":
      return "ค่าที่ได้ไม่ตรงกับที่คาด"
    case "error":
      return errorText(f) || "เกิดข้อผิดพลาด"
    case "setup":
      return joined("เกิดข้อผิดพลาดระหว่างเตรียมข้อมูล", errorText(f))
    case "load":
      return joined("โค้ดของคุณมีข้อผิดพลาด", errorText(f))
    case "ended":
      return "โปรแกรมจบก่อนตรวจครบ (อย่าเรียก exit / quit ในโค้ด)"
    case "timeout":
      return "ใช้เวลานานเกินไป"
    case "tests":
      return "โค้ดทดสอบของโจทย์นี้มีข้อผิดพลาด — โปรดแจ้งผู้สอน"
    case "output":
      return "ผลการตรวจยาวเกินขีดจำกัดของระบบ (Test Item มากเกินไป) — โปรดแจ้งผู้สอน"
    case "runner":
      return "ระบบตรวจโค้ดไม่พร้อมใช้งาน ลองใหม่อีกครั้ง"
  }
}

// "(บรรทัด 4 ในโค้ดของคุณ)" when the error came from the Student's code.
export function unitFailureLine(f: UnitFailure): string | null {
  return f.line ? `บรรทัด ${f.line} ในโค้ดของคุณ` : null
}

// "ข้อ 3" — null when nothing could be checked (a load error, …).
export function unitFailureItem(f: UnitFailure): string | null {
  return f.item > 0 ? `ข้อ ${f.item}` : null
}

// The Passing Run, e.g. "ข้อ 1–3 ผ่าน ✓".
export function unitPassedText(passing: number, items: number): string | null {
  if (allItemsPassed({ items, passing })) return `ผ่านทุกข้อ (${items} ข้อ) ✓`
  if (passing <= 0) return null
  return passing === 1 ? "ข้อ 1 ผ่าน ✓" : `ข้อ 1–${passing} ผ่าน ✓`
}
