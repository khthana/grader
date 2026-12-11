// The one rule for how a Graded Quiz's kind changes it (#193): a Quiz is a
// graded exam; an Exit Ticket is the ungraded end-of-class check; a Milestone
// Check (#219) is sat like a Quiz but tied to one Project Milestone and kept
// out of the Graded Quiz grade (CONTEXT.md).
// Every place that differs by kind asks here — never `kind === "exit"` inline.
// Pure and client-safe.

export const GRADED_QUIZ_KINDS = ["quiz", "exit", "check"] as const
export type GradedQuizKind = (typeof GRADED_QUIZ_KINDS)[number]

export const isGradedQuizKind = (v: unknown): v is GradedQuizKind =>
  typeof v === "string" && (GRADED_QUIZ_KINDS as readonly string[]).includes(v)

/** The kind when none is given: every Graded Quiz from before kinds is a Quiz. */
export const DEFAULT_GRADED_QUIZ_KIND: GradedQuizKind = "quiz"

/** A kind from anywhere (a URL, a stored file); anything else is the default. */
export const parseKind = (v: unknown): GradedQuizKind => (isGradedQuizKind(v) ? v : DEFAULT_GRADED_QUIZ_KIND)

export interface KindRules {
  /** What users see it named. */
  label: string
  /** The staff list's heading. */
  listHeading: string
  /** Reaches the Gradebook, the Scorebook and the Category Score. */
  countsTowardGrade: boolean
  /** Short written answers are scored (staff review them); else they carry no score at all. */
  scoresShortAnswers: boolean
  /** Make-up Sittings exist. */
  makeUps: boolean
  /** Paste is blocked and window switches are logged as Attempt Events. */
  antiCheat: boolean
  /** A changed toolchain refuses opening (409); else it only warns. */
  toolchainChangeRefuses: boolean
  /** A window opened with no close (or a past one) closes this many minutes after it actually opens (`mergeSittingWindowChanges`); null = none set. */
  defaultWindowMin: number | null
  /** An open window's "+N นาที" button moves its close this many minutes (#204); null = none (a Quiz's close moves only through the editor). */
  extendWindowMin: number | null
  /** While its window is open, a Student's course home shows its card with the Access Code box (#197). */
  homeCard: boolean
  /** Its report is the class check (`exit-report.ts`, #198 — no names, a CSV) instead of the scored one (`report.ts`). */
  classReport: boolean
  /** Tied to exactly one Project Milestone of the course, chosen when it is created (#219). */
  milestone: boolean
}

const RULES: Record<GradedQuizKind, KindRules> = {
  quiz: {
    label: "Quiz",
    listHeading: "Quiz (มีคะแนน · จับเวลา)",
    countsTowardGrade: true,
    scoresShortAnswers: true,
    makeUps: true,
    antiCheat: true,
    toolchainChangeRefuses: true,
    defaultWindowMin: null,
    extendWindowMin: null,
    homeCard: false,
    classReport: false,
    milestone: false,
  },
  exit: {
    label: "Exit Ticket",
    listHeading: "Exit Ticket (ไม่คิดคะแนน · ท้ายคาบ)",
    countsTowardGrade: false,
    scoresShortAnswers: false,
    makeUps: false,
    antiCheat: false,
    toolchainChangeRefuses: false,
    defaultWindowMin: 10,
    extendWindowMin: 10,
    homeCard: true,
    classReport: true,
    milestone: false,
  },
  check: {
    label: "Milestone Check",
    listHeading: "Milestone Check (ตรวจความเข้าใจ Milestone · ไม่นับในคะแนน Quiz)",
    countsTowardGrade: false,
    scoresShortAnswers: false,
    makeUps: true,
    antiCheat: true,
    toolchainChangeRefuses: true,
    defaultWindowMin: null,
    extendWindowMin: null,
    homeCard: false,
    classReport: false,
    milestone: true,
  },
}

export const kindRules = (kind: GradedQuizKind): KindRules => RULES[kind]
