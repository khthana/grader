import Link from "next/link"
import { FaClipboardCheck } from "react-icons/fa"
import { loadLabReview } from "@/lib/labs/review-loader"
import { matchesReviewFilter } from "@/lib/labs/review"
import { notFound } from "next/navigation"
import { parseCourseSlug, buildCoursePath, courseSlugString } from "@/lib/courses/slug"
import { getFeatureAccess } from "@/lib/courses/server"
import { formatTerm } from "@/lib/courses/term"
import { getDb } from "@/lib/db"
import { listWeeks } from "@/lib/weeks/repository"
import { findLabForCourse } from "@/lib/labs/route-helpers"
import { CrumbLabels } from "@/components/shell/CrumbNames"
import { LabActions } from "@/components/labs/LabActions"
import { Remount, ResetScope } from "@/components/reset/ResetScope"
import { RefreshWhilePending } from "@/components/labs/RefreshWhilePending"
import { weekOptions } from "@/components/labs/WeekSelect"
import { LabPackSummary } from "@/components/labs/LabPackSummary"
import { FixturesReport, RecheckWarning } from "@/components/labs/FixturesReport"
import { LabWindows } from "@/components/labs/LabWindows"
import { LabRelease } from "@/components/labs/LabRelease"
import { LabExtensions } from "@/components/labs/LabExtensions"
import { takesTeamExtensions } from "@/lib/labs/extensions"
import { LabStudentPanel } from "@/components/labs/LabStudentPanel"
import { LabUploadForm } from "@/components/labs/LabUploadForm"
import { labViewer, resolveStudentLab, studentLabPage, studentTagBanner } from "@/lib/labs/student-access"

interface PageProps {
  params: Promise<{ code: string; year: string; semester: string; lid: string }>
}

// One Lab. Instructor/Admin: its Lab Windows and every Version (newest first)
// with its pack and Fixtures report (#160, #161), Lab Extensions (#164), the Result Release switch +
// results CSV (#163), uploading a new Version (#165 — current once its Fixtures pass). A Student: once their Group's
// window has opened, the upload form, their submissions and results (#161).
export default async function LabPage({ params }: PageProps) {
  const { code, year, semester, lid } = await params
  const slug = parseCourseSlug(code, year, semester)
  if (!slug) notFound()
  const access = await getFeatureAccess(slug, "lab")
  const viewer = access && labViewer(access)
  if (!access || !viewer) notFound()

  const db = getDb()
  if (viewer === "student") {
    const student = await resolveStudentLab(db, slug, access.user.id, lid, new Date())
    if (!student) notFound()
    // The tag lookup (#217) waits on GitHub: run it alongside the page's own reads.
    const [page, tagBanner] = await Promise.all([
      studentLabPage(db, slug, student, access.user.id),
      studentTagBanner(db, slug, student, access.user.id),
    ])
    return (
      <div className="font-thai">
        <CrumbLabels names={{ "[lid]": page.title }} />
        <div className="mb-6">
          <h1 className="text-2xl font-semibold text-primary">{page.title}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {code} · {formatTerm(slug)}
            {page.weekNo ? ` · สัปดาห์ที่ ${page.weekNo}` : ""}
          </p>
        </div>
        <LabStudentPanel courseSlug={courseSlugString(slug)} initial={page} tagBanner={tagBanner} />
      </div>
    )
  }
  const lab = await findLabForCourse(db, slug, lid)
  if (!lab) notFound()
  const weeks = await listWeeks(db, slug)
  // The review table's "ยังไม่ตรวจ" count, on the button that opens it.
  const pendingReviews = (await loadLabReview(db, slug, lab)).rows.filter((r) => matchesReviewFilter(r, "pending")).length

  return (
    <ResetScope>
      <div className="font-thai">
        <CrumbLabels names={{ "[lid]": lab.title }} />
        <RefreshWhilePending pending={lab.versions.some((v) => v.fixturesStatus === "pending" || v.recheck?.status === "pending")} />
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-primary">{lab.title}</h1>
            <p className="mt-0.5 text-sm text-slate-500">{code} · {formatTerm(slug)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`${buildCoursePath(slug)}/labs/${lab.id}/review`}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover"
            >
              <FaClipboardCheck className="h-3.5 w-3.5" />
              ตรวจงาน
              {pendingReviews > 0 && (
                <span className="rounded-full bg-white/25 px-2 py-0.5 text-xs">รอตรวจ {pendingReviews}</span>
              )}
            </Link>
            <LabActions
              courseSlug={courseSlugString(slug)}
              coursePath={buildCoursePath(slug)}
              labId={lab.id}
              title={lab.title}
              weekId={lab.weekId}
              weeks={weekOptions(weeks)}
              category={lab.category}
            />
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Remount>
            <LabWindows courseSlug={courseSlugString(slug)} labId={lab.id} />
            <LabExtensions courseSlug={courseSlugString(slug)} labId={lab.id} />
            {takesTeamExtensions(lab) && <LabExtensions courseSlug={courseSlugString(slug)} labId={lab.id} team />}
            <LabRelease courseSlug={courseSlugString(slug)} labId={lab.id} />
          </Remount>
          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="font-medium text-slate-800">อัปโหลด Version ใหม่</h2>
            <p className="mb-3 text-xs text-slate-400">
              ใช้แทน Version {lab.versionNo} เมื่อ fixtures ผ่าน แล้วงานที่นับคะแนนของทุกคนจะถูกตรวจใหม่ — คะแนนผู้สอน
              คงไว้ถ้าข้อ rubric มี id และคะแนนเต็มเดิม ไม่อย่างนั้นย้ายไปประวัติและรอตรวจใหม่
            </p>
            <LabUploadForm courseSlug={courseSlugString(slug)} coursePath={buildCoursePath(slug)} labId={lab.id} />
          </section>
          {lab.versions.map((v) => (
            <section key={v.id} className="rounded-xl border border-gray-200 bg-white p-5">
              <h2 className="mb-3 font-medium text-slate-800">
                Version {v.versionNo}
                <span className="ml-2 text-xs font-normal text-slate-400">
                  {new Date(v.createdAt).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}
                </span>
                {v.id === lab.currentVersionId && (
                  <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-normal text-emerald-700">
                    Version ปัจจุบัน
                  </span>
                )}
              </h2>
              {v.versionNo > lab.versionNo && (
                <p className="mb-3 text-sm text-amber-700">
                  ยังไม่ใช้ — {v.fixturesStatus === "failed" ? "fixtures ไม่ผ่าน จึงยังใช้" : "จะแทน"} Version {lab.versionNo}
                  {v.fixturesStatus === "failed" ? " ต่อไป" : " เมื่อ fixtures ผ่าน"}
                </p>
              )}
              <div className="flex flex-col gap-3">
                {v.id === lab.currentVersionId && <RecheckWarning version={v} />}
                <FixturesReport version={v} />
              </div>
              <details className="mt-4">
                <summary className="cursor-pointer text-sm text-secondary">ดู pack</summary>
                <div className="mt-3">
                  <LabPackSummary pack={v.pack} overlayFiles={v.overlayFiles} fixtureNames={v.fixtureNames} notices={v.notices} />
                </div>
              </details>
            </section>
          ))}
        </div>
      </div>
    </ResetScope>
  )
}
