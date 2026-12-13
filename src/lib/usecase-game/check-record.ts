// One check a Student made in the Use Case Game (#12), as the game sends it —
// the contract in the game's spec. It says nothing about who or which course:
// those come from the game token alone.

export const MISTAKE_KINDS = ["missing", "extra", "wrong-type", "wrong-direction", "wrong-place"] as const
export type MistakeKind = (typeof MISTAKE_KINDS)[number]

export interface CheckMistake {
  spot: string
  kind: MistakeKind
  label: string
}

export interface CheckRecord {
  scenario: string
  level: number
  runNo: number
  checkNo: number
  /** When the Student pressed ตรวจ — may be long before it arrives (the game retries). */
  checkedAt: string
  passed: boolean
  mistakes: CheckMistake[]
  revealsUsed: number
}

const MAX_TEXT = 200
const MAX_MISTAKES = 200
const MAX_LEVEL = 20
// A check may be days old (the game sends again from its queue), never from the future — a day of slack for a wrong clock.
const MAX_AHEAD_MS = 24 * 60 * 60 * 1000

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_TEXT
const isCount = (v: unknown, min: number): v is number => Number.isInteger(v) && (v as number) >= min
const isPastInstant = (v: unknown, now: number): v is string =>
  typeof v === "string" && !Number.isNaN(Date.parse(v)) && Date.parse(v) <= now + MAX_AHEAD_MS

function parseMistake(value: unknown): CheckMistake | null {
  if (typeof value !== "object" || value === null) return null
  const { spot, kind, label } = value as Record<string, unknown>
  if (!isText(spot) || !isText(label)) return null
  if (!(MISTAKE_KINDS as readonly unknown[]).includes(kind)) return null
  return { spot, kind: kind as MistakeKind, label }
}

/** The record in a request body, or null when it doesn't match the contract. */
export function parseCheckRecord(value: unknown, now = Date.now()): CheckRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (!isText(v.scenario) || !isCount(v.level, 1) || (v.level as number) > MAX_LEVEL) return null
  if (!isCount(v.runNo, 1) || !isCount(v.checkNo, 1) || !isCount(v.revealsUsed, 0)) return null
  if (!isPastInstant(v.checkedAt, now) || typeof v.passed !== "boolean") return null
  if (!Array.isArray(v.mistakes) || v.mistakes.length > MAX_MISTAKES) return null
  const mistakes = v.mistakes.map(parseMistake)
  if (mistakes.some((m) => m === null)) return null
  return {
    scenario: v.scenario,
    level: v.level as number,
    runNo: v.runNo as number,
    checkNo: v.checkNo as number,
    checkedAt: new Date(v.checkedAt).toISOString(),
    passed: v.passed,
    mistakes: mistakes as CheckMistake[],
    revealsUsed: v.revealsUsed as number,
  }
}
