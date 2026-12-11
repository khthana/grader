// A Lab's category (#213) — the one place it is written: a Lab counts toward
// the Lab Category Score, or, marked as a Project Milestone, the Project one.
// Pure and client-safe.

export type LabCategory = "lab" | "project"
export const LAB_CATEGORIES: readonly LabCategory[] = ["lab", "project"]

/** A Lab marked as a Project Milestone (#213) — the one test for it. */
export const isProjectMilestone = (lab: { category: string }): boolean => lab.category === "project"

/** The category a request names; null when it names none. */
export function parseLabCategory(value: unknown): LabCategory | null {
  return LAB_CATEGORIES.find((c) => c === value) ?? null
}
