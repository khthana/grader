// How a GitHub sign-in ended (#209): the callback sends the browser to
// `/profile?github=<outcome>`, and the profile page says it in Thai. Pure.

export const GITHUB_LINK_OUTCOMES = {
  linked: { ok: true, text: "ผูกบัญชี GitHub สำเร็จ" },
  taken: { ok: false, text: "บัญชี GitHub นี้ผูกกับนักศึกษาคนอื่นแล้ว กรุณาติดต่อผู้สอน" },
  "already-linked": { ok: false, text: "คุณผูกบัญชี GitHub ไว้แล้ว ถ้าต้องการเปลี่ยนบัญชี ให้ผู้สอนปลดการผูกก่อน" },
  cancelled: { ok: false, text: "ยกเลิกการผูกบัญชี GitHub" },
  error: { ok: false, text: "ติดต่อ GitHub ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" },
  "invalid-state": { ok: false, text: "การผูกบัญชีหมดอายุหรือไม่ได้เริ่มจากหน้านี้ กรุณากดผูกบัญชีใหม่" },
  impersonating: { ok: false, text: "ผูกบัญชี GitHub แทนผู้อื่นไม่ได้ ระหว่างดูในฐานะผู้ใช้อื่น" },
  unavailable: { ok: false, text: "ระบบยังไม่ได้ตั้งค่าการเชื่อมต่อ GitHub กรุณาแจ้งผู้สอน" },
} as const satisfies Record<string, { ok: boolean; text: string }>

export type GitHubLinkOutcome = keyof typeof GITHUB_LINK_OUTCOMES

/** The message for a `?github=` value, or null for anything else. */
export function githubLinkMessage(value: string | null | undefined): { ok: boolean; text: string } | null {
  return value && Object.hasOwn(GITHUB_LINK_OUTCOMES, value) ? GITHUB_LINK_OUTCOMES[value as GitHubLinkOutcome] : null
}
