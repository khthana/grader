import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { updateCourse, deleteCourse, getCourseCascadeCounts } from "@/lib/courses/repository"
import { canChangeCourseLanguage } from "@/lib/courses/access"
import { validateCourseLanguage } from "@/lib/courses/validation"
import { safeLog } from "@/lib/logs"
import { featureChangeDetail, parseCourseFeatures } from "@/lib/courses/features"
import { categoryChangeDetail, parseCategorySettings } from "@/lib/graded-quizzes/category"
import { LAB_CATEGORY_NAME, PROJECT_CATEGORY_NAME } from "@/lib/labs/scores"
import { sweepAttachmentsQuietly } from "@/lib/materials/attachments/sweep"

export const GET = courseRoute({ manage: true }, async (_request, auth) => {
  const db = getDb()
  const counts = await getCourseCascadeCounts(db, auth.course)
  return NextResponse.json({ ...auth.course, counts })
})

export const PUT = courseRoute({ manage: true }, async (request, auth) => {
  const { user, course } = auth

  const body = (await request.json().catch(() => ({}))) as {
    nameTh?: string
    nameEn?: string
    program?: string
    language?: string
    features?: unknown
    gradedQuizCategory?: unknown
    labCategory?: unknown
    projectCategory?: unknown
  }
  const nameTh = (body.nameTh ?? "").trim()
  const nameEn = (body.nameEn ?? "").trim()
  if (!nameTh || !nameEn) {
    return NextResponse.json({ errors: { nameTh: !nameTh ? "required" : undefined, nameEn: !nameEn ? "required" : undefined } }, { status: 400 })
  }

  // Course Features are optional — omitted keeps the stored setting (#123).
  const features = parseCourseFeatures(
    body.features,
    course.features,
    typeof body.language === "string" ? body.language : course.language
  )
  if (!features.ok) {
    return NextResponse.json({ errors: { features: features.error } }, { status: 400 })
  }
  // The Category Score settings likewise — omitted keeps the stored one (#146, Lab #163).
  const category = parseCategorySettings(body.gradedQuizCategory, course.gradedQuizCategory)
  if (!category.ok) {
    return NextResponse.json({ errors: { gradedQuizCategory: category.error } }, { status: 400 })
  }
  const labCategory = parseCategorySettings(body.labCategory, course.labCategory)
  if (!labCategory.ok) {
    return NextResponse.json({ errors: { labCategory: labCategory.error } }, { status: 400 })
  }
  const projectCategory = parseCategorySettings(body.projectCategory, course.projectCategory)
  if (!projectCategory.ok) {
    return NextResponse.json({ errors: { projectCategory: projectCategory.error } }, { status: 400 })
  }

  const db = getDb()

  // Language is optional. When supplied it must be a supported language, and
  // may only differ from the stored value while the course has no problems
  // (problems inherit the language at creation — #63). A name-only edit sends
  // the current language, so it never trips the lock.
  const language = typeof body.language === "string" ? body.language : undefined
  if (language !== undefined) {
    const languageError = validateCourseLanguage(language)
    if (languageError) {
      return NextResponse.json({ errors: { language: languageError } }, { status: 400 })
    }
    const { problems } = await getCourseCascadeCounts(db, course)
    if (!canChangeCourseLanguage({ current: course.language, desired: language, problemCount: problems })) {
      return NextResponse.json(
        { errors: { language: "เปลี่ยนภาษาไม่ได้เมื่อรายวิชามีโจทย์อยู่แล้ว" } },
        { status: 409 }
      )
    }
  }

  const updated = await updateCourse(db, course, {
    nameTh,
    nameEn,
    program: body.program?.trim() || null,
    language,
    features: features.features,
    gradedQuizCategory: category.settings,
    labCategory: labCategory.settings,
    projectCategory: projectCategory.settings,
  })
  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 })

  await safeLog(db, {
    actorId: user.id,
    actorEmail: user.email,
    action: "course.update",
    targetEmail: course.code,
    detail:
      [
        featureChangeDetail(course.features, features.features),
        categoryChangeDetail(course.gradedQuizCategory, category.settings),
        categoryChangeDetail(course.labCategory, labCategory.settings, LAB_CATEGORY_NAME),
        categoryChangeDetail(course.projectCategory, projectCategory.settings, PROJECT_CATEGORY_NAME),
      ]
        .filter(Boolean)
        .join(", ") || null,
  })
  return NextResponse.json(updated)
})

export const DELETE = courseRoute({ manage: true }, async (_request, auth) => {
  const { user, course } = auth

  const db = getDb()
  const ok = await deleteCourse(db, course)
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 })

  await safeLog(db, {
    actorId: user.id,
    actorEmail: user.email,
    action: "course.delete",
    targetEmail: course.code,
  })
  // The Attachments of its Teaching Materials went with it (cascade); sweep their bytes.
  await sweepAttachmentsQuietly(db)
  return NextResponse.json({ ok: true })
})
