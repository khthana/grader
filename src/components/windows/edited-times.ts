import { fromTimeDraft, toTimeDraft } from "@/lib/time/input"

/**
 * The times a schedule draft really changes against one window's stored times —
 * compared to the minute the input shows, as instants (so "9:05" and "09:05" are the same time). An untouched time is left out, so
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
    const edited = fromTimeDraft(draft[key])
    if (edited !== fromTimeDraft(toTimeDraft(stored[key]))) change[key] = edited
  }
  return change
}
