import type { ProblemType } from "./problem-type"
import { groupTotal, testSetGroups } from "./test-set"

// The single rule for a Problem's max score (#66). io mode: the sum of every
// Test Case's score (PRD-unit-test-blacklist #26). Unit mode is all-or-nothing,
// so the max is the problem's own score. Grading, the problem page, and the
// problem save path all go through here so the numbers can't drift apart.

// 1 point per Test Case: an io Problem is worth as many points as it has
// cases, while a unit Problem keeps its own score (default 10).
export const DEFAULT_TEST_CASE_SCORE = 1

export function testCaseScore(score?: number | null): number {
  return score ?? DEFAULT_TEST_CASE_SCORE
}

export function problemMaxScore(problem: {
  problemType: ProblemType
  score: number
  testCases: Array<{ score?: number | null; groupKey?: string }>
}): number {
  if (problem.problemType === "unit") return problem.score
  // A Split Test Set (#225) is worth one Group's total — every Group's is equal.
  const [group] = testSetGroups(problem.testCases)
  if (group !== undefined) return groupTotal(problem.testCases, group)
  return problem.testCases.reduce((sum, tc) => sum + testCaseScore(tc.score), 0)
}
