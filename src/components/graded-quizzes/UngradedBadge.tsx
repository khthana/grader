import { kindRules, type GradedQuizKind } from "@/lib/graded-quizzes/kind"

/** The badge on every Student-facing heading of a kind that never reaches the Gradebook (an Exit Ticket). */
export function UngradedBadge({ kind, className = "" }: { kind: GradedQuizKind; className?: string }) {
  if (kindRules(kind).countsTowardGrade) return null
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 ${className}`}>
      ไม่คิดคะแนน ไม่เข้า gradebook
    </span>
  )
}
