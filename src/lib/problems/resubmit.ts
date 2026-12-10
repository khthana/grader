import type { SubmissionWindow } from "./submission-window"

// Resubmit hints (#222): a Student may submit a Problem again, as often as they
// like, until the Close Date — the latest Submission counts. The problem page
// says so. `notice` = the line beside the submit button; `onScore` = "ส่งใหม่ได้"
// on the latest-score box (only when below full marks). Staff see neither.
export function resubmitHints(input: {
  staff: boolean
  window: SubmissionWindow
  score: number | null
  max: number
}): { notice: boolean; onScore: boolean } {
  const notice = !input.staff && input.window !== "closed"
  return { notice, onScore: notice && input.score != null && input.score < input.max }
}
