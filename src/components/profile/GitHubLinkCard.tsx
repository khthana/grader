import { FaGithub, FaCheckCircle, FaExclamationCircle } from "react-icons/fa"

// GitHub Link (#209, ADR 0018) on the profile page: a Student proves which
// GitHub account is theirs by signing in with GitHub — never by typing it.
// Server-rendered; the button is a plain link to the start route.
export function GitHubLinkCard({
  link,
  message,
  locked,
}: {
  link: { login: string; linkedAt: string } | null
  /** The outcome of the sign-in that just ended (`?github=`), if any. */
  message: { ok: boolean; text: string } | null
  /** An Admin viewing as this user cannot link for them. */
  locked: boolean
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 font-thai">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-800">
        <FaGithub className="h-5 w-5" />
        บัญชี GitHub
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        ใช้ส่งงานโปรเจกต์จาก repository ของทีม ระบบเก็บเฉพาะชื่อผู้ใช้ GitHub ไม่ได้รับสิทธิ์ใด ๆ ในบัญชีของคุณ
      </p>

      {message && (
        <p
          role="status"
          className={`mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${
            message.ok ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"
          }`}
        >
          {message.ok ? <FaCheckCircle className="mt-0.5 shrink-0" /> : <FaExclamationCircle className="mt-0.5 shrink-0" />}
          {message.text}
        </p>
      )}

      {link ? (
        <div className="mt-4 text-sm text-slate-700">
          <p>
            ผูกกับ{" "}
            <a
              href={`https://github.com/${encodeURIComponent(link.login)}`}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-secondary hover:underline"
            >
              @{link.login}
            </a>{" "}
            แล้ว
          </p>
          <p className="mt-1 text-xs text-slate-500">ถ้าผูกผิดบัญชี ให้ผู้สอนปลดการผูก แล้วผูกใหม่ที่หน้านี้</p>
        </div>
      ) : locked ? (
        <p className="mt-4 text-sm text-slate-500">ยังไม่ได้ผูกบัญชี (ผูกแทนไม่ได้ระหว่างดูในฐานะผู้ใช้อื่น)</p>
      ) : (
        <a
          href="/api/github/link"
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          <FaGithub className="h-4 w-4" />
          ผูกบัญชี GitHub
        </a>
      )}
    </section>
  )
}
