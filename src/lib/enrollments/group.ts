// A Student's Group (กลุ่มเรียน, enrollments.study_group) as a key — pure and
// client-safe, shared by Quiz / Graded Quiz / Lab windows and the Split Test
// Set (#225).

/** The Group key for students with no Group (ไม่ระบุกลุ่ม). */
export const NO_GROUP = ""

/** An Enrollment's study group as a key — blank or missing = ไม่ระบุกลุ่ม. */
export const groupKeyOf = (studyGroup: string | null | undefined) => studyGroup?.trim() || NO_GROUP

export const groupLabel = (groupKey: string) => (groupKey === NO_GROUP ? "ไม่ระบุกลุ่ม" : `กลุ่ม ${groupKey}`)

/** Group keys in the order every Group list uses (numeric: 9 before 17). */
export const compareGroupKeys = (a: string, b: string) => a.localeCompare(b, "th", { numeric: true })
