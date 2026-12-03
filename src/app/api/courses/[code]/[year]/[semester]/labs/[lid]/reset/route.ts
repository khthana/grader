import { findLabForCourse } from "@/lib/labs/route-helpers"
import { labResetSummary, resetLab } from "@/lib/labs/reset"
import { resetRoutes } from "@/lib/reset/route"

type Params = { code: string; year: string; semester: string; lid: string }

/**
 * Manager: Reset (ล้างการทดสอบ, #207) a Lab — GET the summary, POST
 * `{ confirmTitle? }` deletes every submission (runs, manual scores, history),
 * window and Extension; refused while results are released (`lib/reset/route.ts`).
 */
export const { GET, POST } = resetRoutes<Params, { windows: number; extensions: number }>({
  feature: "lab",
  find: (db, course, { lid }) => findLabForCourse(db, course, lid),
  summary: labResetSummary,
  reset: resetLab,
  action: "lab.reset",
  cleared: ({ windows, extensions }) => `ล้างเวลาเปิด–ปิด ${windows} กลุ่ม, ขยายเวลารายคน ${extensions} คน`,
})
