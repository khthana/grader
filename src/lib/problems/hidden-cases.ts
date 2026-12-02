// The editor's one rule for hiding Test Cases (CONTEXT "Test Case"): a hidden
// case's content is never shown to Students, but it still runs on a test run and
// a submit. Pure, client-safe.

/** How many of the cases a Student sees (as examples and with their output). */
export function visibleCaseCount(cases: readonly { isHidden: boolean }[]): number {
  return cases.filter((c) => !c.isHidden).length
}

/** The "ซ่อนทั้งหมด / แสดงทั้งหมด" toggle: hides every case while any is visible, else shows them all. */
export function setAllHidden<C extends { isHidden: boolean }>(cases: readonly C[]): C[] {
  const hide = visibleCaseCount(cases) > 0
  return cases.map((c) => ({ ...c, isHidden: hide }))
}
