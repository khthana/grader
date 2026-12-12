// TA Test Case editing (#228): the one rule for what a TA — course staff who
// doesn't manage the course — may change on a Problem: an I/O Problem's Test
// Cases, and nothing else. A manager's edits never pass through here. Pure, so
// the editor and the route share it.

import type { ProblemType } from "./problem-type"

/** The Problem fields a TA may send. */
const TA_EDITABLE_FIELDS: readonly string[] = ["testCases"]

/** What the Problem editor lets a viewer do: all of it, the Test Cases, or nothing. */
export type EditorAccess = "manage" | "testCases" | "view"

/** Whether a TA may edit this Problem's Test Cases at all. */
export function taCanEditTestCases(problemType: ProblemType): boolean {
  return problemType === "io"
}

/** The editor access of course staff: a manager edits all; a TA an I/O Problem's cases. */
export function editorAccess(manager: boolean, problemType: ProblemType): EditorAccess {
  if (manager) return "manage"
  return taCanEditTestCases(problemType) ? "testCases" : "view"
}

/** Why a TA can't save this body over a Problem of `problemType`, or null. */
export function taEditError(body: unknown, problemType: ProblemType): string | null {
  if (!taCanEditTestCases(problemType)) return "ผู้ช่วยสอนแก้ได้เฉพาะ test case ของโจทย์แบบ I/O"
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "ผู้ช่วยสอนแก้ได้เฉพาะ test case"
  const keys = Object.keys(body)
  if (keys.length === 0 || keys.some((k) => !TA_EDITABLE_FIELDS.includes(k))) {
    return "ผู้ช่วยสอนแก้ได้เฉพาะ test case"
  }
  return null
}

/** The part of the editor's save a TA sends — the fields `taEditError` accepts. */
export function taPayload(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).filter(([k]) => TA_EDITABLE_FIELDS.includes(k)))
}

/**
 * Why a TA's save can't stand, score-wise, or null: a TA may re-weight and
 * replace Test Cases, but the Problem's max score — what the gradebook counts —
 * stays the manager's (#228).
 */
export function taScoreError(before: number, after: number): string | null {
  return after === before
    ? null
    : `ผู้ช่วยสอนเปลี่ยนคะแนนเต็มของโจทย์ไม่ได้ — คะแนนรวมของ test case ต้องเท่ากับ ${before} (ตอนนี้ ${after})`
}
