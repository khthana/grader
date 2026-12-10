"use client"

import { useEffect, useState } from "react"
import { FaTimes } from "react-icons/fa"
import { validateCourseInput } from "@/lib/courses/validation"
import { isCourseLanguageLocked } from "@/lib/courses/access"
import { courseSlugString } from "@/lib/courses/slug"
import { semesterOptions } from "@/lib/courses/term"
import { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS } from "@/lib/languages"
import { DEFAULT_CATEGORY, parseCategorySettings, type CategorySettings } from "@/lib/graded-quizzes/category"
import { useToast } from "@/components/shell/ToastProvider"
import {
  ALL_FEATURES_ON,
  COURSE_FEATURES,
  COURSE_FEATURE_LABELS,
  featuresForLanguage,
  isFeatureAvailable,
  languageNote,
  setFeature,
  type CourseFeatures,
} from "@/lib/courses/features"

export interface CourseValue {
  code: string
  year: number
  semester: number
  nameTh: string
  nameEn: string
  program: string | null
  language: string
  features: CourseFeatures
  gradedQuizCategory: CategorySettings
  labCategory: CategorySettings
  projectCategory: CategorySettings
}

type FormState = { code: string; year: string; semester: string; nameTh: string; nameEn: string; program: string; language: string }

interface Props {
  course?: CourseValue
  onClose: () => void
  onSaved: () => void
}

export function CourseFormDialog({ course, onClose, onSaved }: Props) {
  const { notify } = useToast()
  const isEdit = course != null
  const [form, setForm] = useState<FormState>({
    code: course?.code ?? "",
    year: course ? String(course.year) : String(new Date().getFullYear() + 543),
    semester: course ? String(course.semester) : "1",
    nameTh: course?.nameTh ?? "",
    nameEn: course?.nameEn ?? "",
    program: course?.program ?? "",
    language: course?.language ?? DEFAULT_LANGUAGE,
  })
  const [features, setFeatures] = useState<CourseFeatures>(course ? course.features : ALL_FEATURES_ON)
  // The Category Score settings — Graded Quiz (#146), Lab (#163), Project (#213) — typed as text until saved.
  const [category, setCategory] = useState(() => categoryText(course?.gradedQuizCategory))
  const [labCategory, setLabCategory] = useState(() => categoryText(course?.labCategory))
  const [projectCategory, setProjectCategory] = useState(() => categoryText(course?.projectCategory))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  // Edit mode: the language is frozen once the course has problems. Until the
  // count arrives (or if it can't be fetched) the picker stays enabled — the
  // PUT route's 409 remains the real guard.
  const [problemCount, setProblemCount] = useState<number | null>(null)
  const languageLocked = problemCount !== null && isCourseLanguageLocked(problemCount)
  const courseSlug = course ? courseSlugString(course) : null
  const storedLanguage = course?.language ?? DEFAULT_LANGUAGE

  useEffect(() => {
    if (!courseSlug) return
    let cancelled = false
    fetch(`/api/courses/${courseSlug}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { counts?: { problems: number } } | null) => {
        if (cancelled || !body?.counts) return
        const count = body.counts.problems
        setProblemCount(count)
        // A pick made before the count arrived can't be saved once locked —
        // snap back to the stored language so the disabled select is honest.
        if (isCourseLanguageLocked(count)) setForm((f) => ({ ...f, language: storedLanguage }))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [courseSlug, storedLanguage])

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  async function submit() {
    const input = {
      code: form.code.trim(),
      year: Number(form.year),
      semester: Number(form.semester),
      nameTh: form.nameTh.trim(),
      nameEn: form.nameEn.trim(),
      program: form.program.trim() || undefined,
      language: form.language,
    }
    const { errors: ve } = validateCourseInput(input, { isNew: !isEdit })
    // Each sent only while its Feature is on — off, the stored setting is kept.
    const sendCategory = features["graded-quiz"]
    const gradedQuizCategory = categoryValue(category)
    const parsedCategory = parseCategorySettings(gradedQuizCategory, DEFAULT_CATEGORY)
    if (sendCategory && !parsedCategory.ok) ve.gradedQuizCategory = parsedCategory.error
    const sendLabCategory = featuresForLanguage(features, form.language).lab
    const labCategoryValue = categoryValue(labCategory)
    const parsedLab = parseCategorySettings(labCategoryValue, DEFAULT_CATEGORY)
    if (sendLabCategory && !parsedLab.ok) ve.labCategory = parsedLab.error
    const projectCategoryValue = categoryValue(projectCategory)
    const parsedProject = parseCategorySettings(projectCategoryValue, DEFAULT_CATEGORY)
    if (sendLabCategory && !parsedProject.ok) ve.projectCategory = parsedProject.error
    if (Object.keys(ve).length > 0) {
      setErrors(ve)
      return
    }
    setSubmitting(true)
    try {
      const url = isEdit
        ? `/api/courses/${course!.code}/${course!.year}/${course!.semester}`
        : "/api/courses"
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        // A Feature the picked language cannot have is sent off (Labs are C++ only — #160).
        body: JSON.stringify({
          ...input,
          features: featuresForLanguage(features, form.language),
          ...(sendCategory ? { gradedQuizCategory } : {}),
          ...(sendLabCategory ? { labCategory: labCategoryValue, projectCategory: projectCategoryValue } : {}),
        }),
      })
      if (res.ok) {
        notify("success", isEdit ? "บันทึกรายวิชาแล้ว" : "เพิ่มรายวิชาแล้ว")
        onSaved()
        onClose()
        return
      }
      const body = await res.json().catch(() => ({}))
      if (res.status === 400 || res.status === 409) setErrors(body.errors ?? {})
      else notify("error", "เกิดข้อผิดพลาด ไม่สามารถบันทึกได้")
    } catch {
      notify("error", "เกิดข้อผิดพลาดในการเชื่อมต่อ")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 font-thai">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-primary">
            {isEdit ? "แก้ไขรายวิชา" : "เพิ่มรายวิชา"}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="ปิด">
            <FaTimes />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <section className="grid grid-cols-1 content-start gap-4">
            <h3 className="text-sm font-semibold text-slate-700">ข้อมูลรายวิชา</h3>
            <Field label="รหัสวิชา *" error={errors.code}>
              <Input
                value={form.code}
                onChange={(v) => set("code", v)}
                error={!!errors.code}
                disabled={isEdit}
              />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="ปีการศึกษา (พ.ศ.) *" error={errors.year}>
                <Input
                  value={form.year}
                  onChange={(v) => set("year", v)}
                  error={!!errors.year}
                  disabled={isEdit}
                />
              </Field>
              <Field label="ภาคการศึกษา *" error={errors.semester}>
                <select
                  value={form.semester}
                  onChange={(e) => set("semester", e.target.value)}
                  disabled={isEdit}
                  className={`mt-1 w-full rounded-xl border bg-slate-50 px-4 py-2.5 text-sm transition focus:border-transparent focus:outline-none focus:ring-2 ${
                    errors.semester ? "border-red-300 focus:ring-red-400" : "border-slate-200 focus:ring-blue-500"
                  } disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  {semesterOptions(course?.semester).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="ชื่อวิชา (ภาษาไทย) *" error={errors.nameTh}>
              <Input value={form.nameTh} onChange={(v) => set("nameTh", v)} error={!!errors.nameTh} />
            </Field>
            <Field label="ชื่อวิชา (ภาษาอังกฤษ) *" error={errors.nameEn}>
              <Input value={form.nameEn} onChange={(v) => set("nameEn", v)} error={!!errors.nameEn} />
            </Field>
            <Field label="หลักสูตร (ค่าเริ่มต้นของนักศึกษาในวิชา)">
              <Input value={form.program} onChange={(v) => set("program", v)} />
            </Field>
          </section>

          <section className="grid grid-cols-1 content-start gap-3 md:border-l md:border-slate-200 md:pl-6">
            <h3 className="text-sm font-semibold text-slate-700">ความสามารถของรายวิชา</h3>
            {COURSE_FEATURES.map((feature) => {
              const available = isFeatureAvailable(features, feature, form.language)
              const checked = features[feature] && available
              // The language picks which Features a course can have (Labs), so it shows
              // under Programming Assignments — or under Labs while those are off.
              const showLanguage = feature === "programming" ? features.programming : feature === "lab" && !features.programming
              return (
                <div key={feature}>
                  <label className={`flex items-center gap-2 text-sm ${available ? "text-slate-700" : "text-slate-400"}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!available}
                      onChange={(e) => setFeatures((f) => setFeature(f, feature, e.target.checked, form.language))}
                      className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-blue-500 disabled:cursor-not-allowed"
                    />
                    {COURSE_FEATURE_LABELS[feature]}
                  </label>
                  {!available && (
                    <p className="ml-6 mt-0.5 text-xs text-slate-400">
                      {languageNote(feature) ?? "ต้องเปิดประมวลรายวิชาก่อน"}
                    </p>
                  )}
                  {showLanguage && (
                    <div className="ml-6 mt-2">
                      <Field
                        label="ภาษาโปรแกรม *"
                        error={errors.language}
                        hint={
                          languageLocked
                            ? `เปลี่ยนไม่ได้ — รายวิชานี้มีโจทย์แล้ว ${problemCount} ข้อ`
                            : isEdit
                              ? "เปลี่ยนได้เฉพาะเมื่อรายวิชายังไม่มีโจทย์"
                              : undefined
                        }
                      >
                        <select
                          value={form.language}
                          onChange={(e) => set("language", e.target.value)}
                          disabled={languageLocked}
                          className={`mt-1 w-full rounded-xl border bg-slate-50 px-4 py-2.5 text-sm transition focus:border-transparent focus:outline-none focus:ring-2 ${
                            errors.language ? "border-red-300 focus:ring-red-400" : "border-slate-200 focus:ring-blue-500"
                          } disabled:cursor-not-allowed disabled:opacity-60`}
                        >
                          {LANGUAGE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  )}
                  {/* A Category Score setting sits under its Feature, shown while it is on (#146, #163). */}
                  {feature === "graded-quiz" && features["graded-quiz"] && (
                    <CategoryFields
                      label="คะแนนหมวด Quiz"
                      hint="แต่ละครั้งคิดเป็นร้อยละ (ขาดสอบ = 0%) ตัดครั้งที่ต่ำสุดออก แล้วแปลงคะแนนดิบที่เหลือเป็นคะแนนเต็มของหมวด"
                      value={category}
                      onChange={setCategory}
                      error={errors.gradedQuizCategory}
                    />
                  )}
                  {feature === "lab" && available && features.lab && (
                    <CategoryFields
                      label="คะแนนหมวด Lab"
                      hint="แต่ละ Lab คิดเป็นร้อยละ (ไม่ส่ง = 0%) ตัด Lab ที่ต่ำสุดออก แล้วแปลงคะแนนดิบที่เหลือเป็นคะแนนเต็มของหมวด"
                      value={labCategory}
                      onChange={setLabCategory}
                      error={errors.labCategory}
                    />
                  )}
                  {feature === "lab" && available && features.lab && (
                    <CategoryFields
                      label="คะแนนหมวด Project"
                      hint="Lab ที่ทำเครื่องหมายเป็นงานโปรเจกต์ (Project Milestone) แยกมาคิดหมวดนี้ ด้วยวิธีเดียวกับหมวด Lab"
                      value={projectCategory}
                      onChange={setProjectCategory}
                      error={errors.projectCategory}
                    />
                  )}
                </div>
              )
            })}
            {errors.features && <p className="text-xs text-red-500">{errors.features}</p>}
          </section>
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-gray-700 transition hover:bg-gray-100"
          >
            ยกเลิก
          </button>
          <button
            onClick={submit}
            disabled={submitting}
            className="rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
          >
            {submitting ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  )
}

type CategoryText = { scaleTo: string; dropLowest: string }

const categoryText = (c: CategorySettings = DEFAULT_CATEGORY): CategoryText => ({
  scaleTo: String(c.scaleTo),
  dropLowest: String(c.dropLowest),
})
const categoryValue = (c: CategoryText): CategorySettings => ({ scaleTo: Number(c.scaleTo), dropLowest: Number(c.dropLowest) })

/** One Category Score setting: "ปรับเป็น X, ตัดตัวต่ำสุด N". */
function CategoryFields({
  label,
  hint,
  value,
  onChange,
  error,
}: {
  label: string
  hint: string
  value: CategoryText
  onChange: (update: (c: CategoryText) => CategoryText) => void
  error?: string
}) {
  return (
    <div className="ml-6 mt-2">
      <Field label={label} error={error} hint={hint}>
        <div className="mt-1 grid grid-cols-2 gap-3">
          <label className="text-xs text-slate-500">
            คะแนนเต็ม
            <Input value={value.scaleTo} onChange={(v) => onChange((c) => ({ ...c, scaleTo: v }))} error={!!error} />
          </label>
          <label className="text-xs text-slate-500">
            ตัดครั้งที่ต่ำสุด (ครั้ง)
            <Input value={value.dropLowest} onChange={(v) => onChange((c) => ({ ...c, dropLowest: v }))} error={!!error} />
          </label>
        </div>
      </Field>
    </div>
  )
}

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-sm text-gray-500">{label}</label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-red-600">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-slate-400">{hint}</p>
      ) : null}
    </div>
  )
}

function Input({
  value,
  onChange,
  error,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  error?: boolean
  disabled?: boolean
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={`mt-1 w-full rounded-xl border bg-slate-50 px-4 py-2.5 text-sm transition focus:border-transparent focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 ${
        error ? "border-red-300 focus:ring-red-400" : "border-slate-200 focus:ring-blue-500"
      }`}
    />
  )
}
