import { fromLocalInput, toLocalInput } from "@/components/graded-quizzes/local-time"

/**
 * The times a schedule draft really changes against one window's stored times —
 * compared as the input shows them (minutes). An untouched time is left out, so
 * saving never moves a stored instant by its seconds: a moved open instant would
 * count as opening (a new Access Code, a Fixtures / verify check). Applied per
 * Group, "ใช้กับทุกกลุ่ม" sends each Group only what differs from its own times.
 */
export function editedTimes<K extends string>(
  stored: Record<K, string | null>,
  draft: Record<K, string>,
  keys: readonly K[]
): Partial<Record<K, string | null>> {
  const change: Partial<Record<K, string | null>> = {}
  for (const key of keys) {
    if (draft[key] !== toLocalInput(stored[key])) change[key] = fromLocalInput(draft[key])
  }
  return change
}
