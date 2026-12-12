import { hasTestItem, NO_TEST_ITEM_ERROR } from "@/lib/grading/unit-check"
import { isProblemTypeAllowed, toProblemType } from "./problem-type"
import { testSetError } from "./test-set"

export interface ProblemInput {
  title?: string
  weekId?: number
  score?: number
  dueAt?: string | null
  closeAt?: string | null
  testCases?: unknown[]
  problemType?: string
  functionName?: string
  unitTestCode?: string
  blacklist?: unknown[]
  whitelist?: unknown[]
  language?: string
  // The Roster's named Groups: a Split Test Set needs cases for each (#225).
  groups?: string[]
}

export function validateProblemInput(input: ProblemInput): {
  valid: boolean
  errors: Record<string, string>
} {
  const errors: Record<string, string> = {}

  if (!input.title?.trim()) {
    errors.title = "ชื่อโจทย์ห้ามว่าง"
  }

  if (input.weekId == null) {
    errors.weekId = "กรุณาระบุสัปดาห์"
  }

  if (input.score != null && input.score < 0) {
    errors.score = "คะแนนโจทย์ต้องไม่ต่ำกว่า 0"
  }

  // A type the course language can't use is rejected (#64, #86) — e.g. unit
  // in a C course, so a C submission can never reach the Python harness.
  if (input.language != null && !isProblemTypeAllowed(toProblemType(input.problemType), input.language)) {
    errors.problemType = "โหมด Unit Test ใช้ได้กับภาษา Python เท่านั้น"
  }

  // Unit mode (#55) uses a single test-code block instead of per-case test cases.
  if (input.problemType === "unit") {
    if (!input.unitTestCode?.trim()) {
      errors.unitTestCode = "ต้องระบุ Unit Test Code สำหรับโจทย์ประเภท Unit Test"
    } else if (!hasTestItem(input.unitTestCode)) {
      errors.unitTestCode = NO_TEST_ITEM_ERROR
    }
  } else {
    const cases = input.testCases ?? []
    if (cases.length === 0) {
      errors.testCases = "ต้องมีอย่างน้อย 1 test case"
    } else if (
      cases.some((tc) => {
        const score = (tc as { score?: unknown } | null)?.score
        return score != null && !(Number.isInteger(score) && (score as number) >= 0)
      })
    ) {
      errors.testCases = "คะแนนของ test case ต้องเป็นจำนวนเต็มไม่ติดลบ"
    } else {
      // Split Test Set (#225): every case names a Group, every Roster Group has
      // a case, equal totals per Group.
      const splitError = testSetError(cases as { groupKey?: string; score?: number }[], input.groups)
      if (splitError) errors.testCases = splitError
    }
  }

  for (const list of ["blacklist", "whitelist"] as const) {
    const terms = input[list]
    if (terms != null && terms.some((t) => typeof t !== "string" || !(t as string).trim())) {
      errors[list] = `${list} ต้องเป็นรายการสตริงที่ไม่ว่าง`
    }
  }

  if (input.dueAt && input.closeAt) {
    if (new Date(input.closeAt) < new Date(input.dueAt)) {
      errors.closeAt = "วันปิดรับต้องไม่ก่อนกำหนดส่ง"
    }
  }

  return { valid: Object.keys(errors).length === 0, errors }
}
