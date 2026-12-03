import { describe, it, expect } from "vitest"
import { readdirSync } from "node:fs"
import { dirname, join, sep } from "node:path"
import { COURSE_PAGES, deriveBreadcrumbs } from "./breadcrumbs"

describe("deriveBreadcrumbs", () => {
  it("returns just the home crumb for the dashboard", () => {
    expect(deriveBreadcrumbs("/dashboard")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
    ])
  })

  it("prefixes a known top-level page with home", () => {
    expect(deriveBreadcrumbs("/users")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "จัดการผู้ใช้", href: "/users" },
    ])
    expect(deriveBreadcrumbs("/logs")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "บันทึกกิจกรรม", href: "/logs" },
    ])
  })

  it("accumulates hrefs for nested paths and keeps order", () => {
    expect(deriveBreadcrumbs("/problems/123")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "โจทย์ปัญหา", href: "/problems" },
      { label: "123", href: "/problems/123" },
    ])
  })

  it("labels the Pre/Post-test shortcut, old and new (#189)", () => {
    for (const path of ["/pre-post-tests", "/quizzes"]) {
      expect(deriveBreadcrumbs(path)).toEqual([
        { label: "หน้าหลัก", href: "/dashboard" },
        { label: "Pre/Post-test", href: path },
      ])
    }
  })

  it("labels the Graded Quizzes section Quiz (#135)", () => {
    expect(deriveBreadcrumbs("/graded-quizzes/new")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "Quiz", href: "/graded-quizzes" },
      { label: "new", href: "/graded-quizzes/new" },
    ])
  })

  it("labels a Teaching Material page by its Kind (#109)", () => {
    expect(deriveBreadcrumbs("/materials/3/lab")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "เอกสารการสอน", href: "/materials" },
      { label: "3", href: "/materials/3" },
      { label: "ใบงานปฏิบัติการ", href: "/materials/3/lab" },
    ])
  })

  it("falls back to the decoded segment for unknown labels", () => {
    expect(deriveBreadcrumbs("/students/%E0%B8%81%E0%B8%81")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "รายชื่อนักศึกษา", href: "/students" },
      { label: "กก", href: "/students/%E0%B8%81%E0%B8%81" },
    ])
  })

  it("ignores trailing slashes and empty segments", () => {
    expect(deriveBreadcrumbs("/users/")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
      { label: "จัดการผู้ใช้", href: "/users" },
    ])
  })

  it("returns home alone for the root path", () => {
    expect(deriveBreadcrumbs("/")).toEqual([
      { label: "หน้าหลัก", href: "/dashboard" },
    ])
  })
})

describe("deriveBreadcrumbs — course paths (#154)", () => {
  const home = { label: "หน้าหลัก", href: "/dashboard" }
  const base = "/courses/01076021/2569/2"
  const code = { label: "01076021", href: `${base}/syllabus` }

  it("collapses courses / code / year / semester into one course-code crumb", () => {
    expect(deriveBreadcrumbs(`${base}/problems`, { courseHome: `${base}/syllabus` })).toEqual([
      home,
      code,
      { label: "โจทย์ปัญหา", href: `${base}/problems` },
    ])
  })

  it("never shows the year or semester", () => {
    const labels = deriveBreadcrumbs(`${base}/pre-post-tests/7/pre`, { courseHome: null }).map((c) => c.label)
    expect(labels).not.toContain("courses")
    expect(labels).not.toContain("2569")
    expect(labels).not.toContain("2")
  })

  it("the course-code crumb is text when there is nowhere to go", () => {
    expect(deriveBreadcrumbs(`${base}/syllabus`, { courseHome: null })).toEqual([
      home,
      { label: "01076021", href: null },
      { label: "ประมวลรายวิชา", href: `${base}/syllabus` },
    ])
    expect(deriveBreadcrumbs(base)).toEqual([home, { label: "01076021", href: null }])
  })

  it("a crumb whose path has no page is text", () => {
    expect(deriveBreadcrumbs(`${base}/problems/3/2/edit`, { courseHome: null }).slice(2)).toEqual([
      { label: "โจทย์ปัญหา", href: `${base}/problems` },
      { label: "สัปดาห์ 3", href: null },
      { label: "ข้อ 2", href: `${base}/problems/3/2` },
      { label: "แก้ไข", href: `${base}/problems/3/2/edit` },
    ])
    expect(deriveBreadcrumbs(`${base}/materials/3/lab`, { courseHome: null }).slice(2)).toEqual([
      { label: "เอกสารการสอน", href: `${base}/materials` },
      { label: "สัปดาห์ 3", href: null },
      { label: "ใบงานปฏิบัติการ", href: `${base}/materials/3/lab` },
    ])
  })

  it("links every page the course tree has, and nothing else", () => {
    const dir = join(__dirname, "../app/(app)/courses/[code]/[year]/[semester]")
    const pages = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((p) => p.endsWith("page.tsx"))
      .map((p) => dirname(p).split(sep).join("/"))
    expect([...COURSE_PAGES].sort()).toEqual(pages.sort())
  })

  it("leaves non-course paths alone", () => {
    for (const path of ["/users", "/logs", "/profile", "/courses"]) {
      expect(deriveBreadcrumbs(path, { courseHome: "/x" }).every((c) => c.href !== null)).toBe(true)
    }
    expect(deriveBreadcrumbs("/courses")).toEqual([home, { label: "courses", href: "/courses" }])
  })
})

describe("deriveBreadcrumbs — Thai labels inside a Course (#156)", () => {
  const base = "/courses/01076021/2569/2"
  const labels = (path: string) => deriveBreadcrumbs(`${base}/${path}`).slice(2).map((c) => c.label)

  it("a Problem reads สัปดาห์ N / ข้อ N, then its page", () => {
    expect(labels("problems/3/2")).toEqual(["โจทย์ปัญหา", "สัปดาห์ 3", "ข้อ 2"])
    expect(labels("problems/3/2/edit")).toEqual(["โจทย์ปัญหา", "สัปดาห์ 3", "ข้อ 2", "แก้ไข"])
    expect(labels("problems/3/2/submissions")).toEqual(["โจทย์ปัญหา", "สัปดาห์ 3", "ข้อ 2", "การส่งงาน"])
  })

  it("a Teaching Material reads สัปดาห์ N / its Kind", () => {
    expect(labels("materials/3/slides")).toEqual(["เอกสารการสอน", "สัปดาห์ 3", "สไลด์"])
    expect(labels("materials/12/handout")).toEqual(["เอกสารการสอน", "สัปดาห์ 12", "เอกสารประกอบ"])
  })

  it("each new page is named for what it makes", () => {
    expect(labels("problems/new")).toEqual(["โจทย์ปัญหา", "สร้างโจทย์"])
    expect(labels("pre-post-tests/new")).toEqual(["Pre/Post-test", "นำเข้า Pre/Post-test"])
    expect(labels("graded-quizzes/new")).toEqual(["Quiz", "นำเข้า Quiz"])
    expect(labels("labs/new")).toEqual(["Lab", "อัปโหลด Lab Pack"])
  })

  it("a Quiz round reads Pre-test / Post-test; the Quiz id stays", () => {
    expect(labels("pre-post-tests/17/pre")).toEqual(["Pre/Post-test", "17", "Pre-test"])
    expect(labels("pre-post-tests/17/post")).toEqual(["Pre/Post-test", "17", "Post-test"])
  })

  it("Graded Quiz pages are in Thai; Graded Quiz and user ids stay", () => {
    expect(labels("graded-quizzes/5/projector")).toEqual(["Quiz", "5", "หน้าฉายรหัส"])
    expect(labels("graded-quizzes/5/grading")).toEqual(["Quiz", "5", "ตรวจข้อตอบสั้น"])
    expect(labels("graded-quizzes/5/report")).toEqual(["Quiz", "5", "รายงาน"])
    expect(labels("graded-quizzes/5/students/42")).toEqual(["Quiz", "5", "รายชื่อนักศึกษา", "42"])
  })

  it("sections read in Thai", () => {
    expect(labels("scorebook")).toEqual(["สมุดคะแนน"])
    expect(labels("graded-quizzes/5/students")).toEqual(["Quiz", "5", "รายชื่อนักศึกษา"])
  })

  it("course-only labels leave non-course paths alone", () => {
    expect(deriveBreadcrumbs("/problems/123/edit").map((c) => c.label)).toEqual(["หน้าหลัก", "โจทย์ปัญหา", "123", "edit"])
  })

  it("a segment only means something in its own place", () => {
    // "pre" is a round only after a Quiz id; a week/number only under problems.
    expect(labels("graded-quizzes/pre")).toEqual(["Quiz", "pre"])
    expect(labels("pre-post-tests/7")).toEqual(["Pre/Post-test", "7"])
  })
})

describe("deriveBreadcrumbs — names a page passes for its ids (#151)", () => {
  const base = "/courses/01076021/2569/2"
  const labels = (path: string, names: Record<string, string>) =>
    deriveBreadcrumbs(`${base}/${path}`, { names }).slice(2).map((c) => c.label)

  it("replaces each id crumb with the name for its placeholder", () => {
    expect(labels("graded-quizzes/5/students/42", { "[gid]": "W03 Quiz", "[userId]": "นายสมชาย ใจดี" })).toEqual([
      "Quiz",
      "W03 Quiz",
      "รายชื่อนักศึกษา",
      "นายสมชาย ใจดี",
    ])
    expect(labels("pre-post-tests/17/pre", { "[qid]": "Pre/Post W1" })).toEqual(["Pre/Post-test", "Pre/Post W1", "Pre-test"])
  })

  it("keys by place, so equal ids don't collide", () => {
    expect(labels("graded-quizzes/5/students/5", { "[gid]": "Q", "[userId]": "S" })).toEqual([
      "Quiz",
      "Q",
      "รายชื่อนักศึกษา",
      "S",
    ])
  })

  it("an id without a name stays as it is; links are unchanged", () => {
    expect(labels("graded-quizzes/5/report", {})).toEqual(["Quiz", "5", "รายงาน"])
    const crumb = deriveBreadcrumbs(`${base}/graded-quizzes/5`, { names: { "[gid]": "Q" } })[3]
    expect(crumb).toEqual({ label: "Q", href: `${base}/graded-quizzes/5` })
  })

  it("never names a fixed or positional part", () => {
    expect(labels("problems/3/2", { "[week]": "x", "[no]": "y" })).toEqual(["โจทย์ปัญหา", "สัปดาห์ 3", "ข้อ 2"])
  })
})
