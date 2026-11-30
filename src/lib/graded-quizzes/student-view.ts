// Student View of a Graded Quiz (ADR 0014, #136): the one module that decides
// what of a Version's file a Student is sent. Before Result Release a
// question carries no answer-key field — each is built field by field from an
// allow-list, never by copying and deleting, so a field added to the file
// later stays on the server (fails closed). Pure.
import type { GradedAnswers } from "./answers"
import type { GradedQuestion, GradedQuizContent } from "./import"
import type { CodeTries } from "./lockout"
import { inDrawnOrder, type AttemptDraw } from "./randomize"
import { questionCount, timePerPerson, type GradedQuizRecord } from "./repository"
import {
  attemptStatus,
  studentSittingStatus,
  type AttemptTimes,
  type SittingState,
  type StudentSittingStatus,
  type SubmitReason,
} from "./sitting"

/** The fields of a Version's file that only staff may read (before Result Release). */
export const ANSWER_KEY_FIELDS = [
  "correct",
  "expected",
  "answer",
  "answers",
  "feedback",
  "rubric",
  "sample",
  "verify",
  "scoring",
] as const

interface StudentQuestionBase {
  id: string
  points: number
  prompt: string
  topic: string
  code: string | null
}

export type StudentQuestion =
  | (StudentQuestionBase & { type: "mcq"; choices: { id: string; letter: string; text: string }[] })
  | (StudentQuestionBase & { type: "trace"; stdin: string })
  | (StudentQuestionBase & {
      type: "fill"
      template: string
      blanks: { id: string; kind: "select" | "text"; options: string[] }[]
    })
  | (StudentQuestionBase & { type: "short"; maxChars: number | null })

export interface StudentSection {
  id: string
  title: string
  questions: StudentQuestion[]
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

function questionForStudent(q: GradedQuestion, draw: AttemptDraw): StudentQuestion | null {
  const base = { id: q.id, points: q.points, prompt: q.prompt, topic: q.topic, code: q.code }
  switch (q.type) {
    case "mcq":
      return {
        ...base,
        type: "mcq",
        // Lettered as shown — a shuffled attempt's "A" is its first choice on screen.
        choices: inDrawnOrder(q.choices, draw.choiceOrder[q.id]).map((c, i) => ({
          id: c.id,
          letter: LETTERS[i] ?? String(i + 1),
          text: c.text,
        })),
      }
    case "trace": {
      const variant = q.variants.find((v) => v.id === draw.variantMap[q.id])
      if (!variant) return null
      return { ...base, type: "trace", code: variant.code, stdin: variant.stdin }
    }
    case "fill":
      return {
        ...base,
        type: "fill",
        template: q.template,
        blanks: q.blanks.map((b) => ({ id: b.id, kind: b.kind, options: b.kind === "select" ? [...b.options] : [] })),
      }
    case "short":
      return { ...base, type: "short", maxChars: q.maxChars }
    default:
      return null
  }
}

/**
 * The questions as a Student taking the attempt sees them: sections in file
 * order, questions and choices in the order the attempt drew (#138).
 */
export function sectionsForStudent(content: GradedQuizContent, draw: AttemptDraw): StudentSection[] {
  return content.sections.map((s) => ({
    id: s.id,
    title: s.title,
    questions: inDrawnOrder(s.questions, draw.questionOrder[s.id]).flatMap((q) => questionForStudent(q, draw) ?? []),
  }))
}

/** What `attemptForStudent` needs of a Graded Attempt. */
export interface StudentAttemptSource extends AttemptTimes, AttemptDraw {
  startedAt: Date
  answers: GradedAnswers
}

export interface StudentAttempt {
  startedAt: string
  /** The server's deadline — the countdown runs to it. */
  deadlineAt: string
  submitted: boolean
  submitReason: SubmitReason | null
  /** When it was submitted — a timeout counts at the deadline. */
  submittedAt: string | null
  /** The questions, only while the attempt runs. */
  sections: StudentSection[]
  /** The Student's saved answers, only while the attempt runs. */
  responses: GradedAnswers
}

/**
 * The Student's own attempt at `now`. Once submitted — by them or by the
 * deadline — it shows only that it was: no questions, no answers and no
 * score before Result Release.
 */
export function attemptForStudent(
  content: GradedQuizContent,
  attempt: StudentAttemptSource,
  now: Date
): StudentAttempt {
  const { submitted, reason } = attemptStatus(attempt, now)
  const submittedAt = attempt.submittedAt ?? (submitted ? attempt.deadlineAt : null)
  return {
    startedAt: attempt.startedAt.toISOString(),
    deadlineAt: attempt.deadlineAt.toISOString(),
    submitted,
    submitReason: reason,
    submittedAt: submittedAt?.toISOString() ?? null,
    sections: submitted ? [] : sectionsForStudent(content, attempt),
    responses: submitted ? {} : attempt.answers,
  }
}

/** Everything a Student is sent about one sitting (`GET …/attempt` and the writes that answer with it). */
export interface StudentSittingPayload {
  quiz: {
    id: number
    title: string
    description: string
    weekNo: number | null
    timeLimitMin: number
    maxScore: number
    questionCount: number
  }
  /** Their Group's window — never its Access Code. */
  window: { state: SittingState; opensAt: string | null; closesAt: string | null }
  status: StudentSittingStatus | null
  attempt: StudentAttempt | null
  /** Their wrong Access Codes in this window and whether they are locked out (#137). */
  code: CodeTries
  /** The server clock when the response was built — the countdown corrects the browser's by it. */
  serverNow: string
}

/** A Group's Sitting Window as far as a Student is concerned — its times, never its Access Code. */
type WindowTimes = { opensAt: Date | null; closesAt: Date | null } | null

/** What a Student's list shows of one Graded Quiz — never its content. */
export interface StudentGradedQuizItem {
  id: number
  title: string
  description: string
  weekNo: number | null
  timeLimitMin: number
  opensAt: string | null
  closesAt: string | null
  state: SittingState
  status: StudentSittingStatus
}

export function gradedQuizItemForStudent(
  quiz: GradedQuizRecord,
  window: WindowTimes,
  state: SittingState,
  status: StudentSittingStatus
): StudentGradedQuizItem {
  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description,
    weekNo: quiz.weekNo,
    timeLimitMin: timePerPerson(quiz),
    opensAt: window?.opensAt?.toISOString() ?? null,
    closesAt: window?.closesAt?.toISOString() ?? null,
    state,
    status,
  }
}

/**
 * Everything a Student is sent about one sitting at `now`: the quiz's summary,
 * their window's times, their status and — only through `attemptForStudent` —
 * their attempt on the Version it started on (`attemptContent`).
 */
export function sittingForStudent(
  sitting: {
    quiz: GradedQuizRecord & { content: GradedQuizContent }
    window: WindowTimes
    state: SittingState
    attempt: StudentAttemptSource | null
    code: CodeTries
  },
  attemptContent: GradedQuizContent | null,
  now: Date
): StudentSittingPayload {
  const { quiz, window, state, attempt } = sitting
  return {
    quiz: {
      id: quiz.id,
      title: quiz.title,
      description: quiz.description,
      weekNo: quiz.weekNo,
      timeLimitMin: timePerPerson(quiz),
      maxScore: quiz.maxScore,
      questionCount: questionCount(quiz.content),
    },
    window: { state, opensAt: window?.opensAt?.toISOString() ?? null, closesAt: window?.closesAt?.toISOString() ?? null },
    status: studentSittingStatus(state, attempt, now),
    attempt: attempt && attemptContent ? attemptForStudent(attemptContent, attempt, now) : null,
    code: sitting.code,
    serverNow: now.toISOString(),
  }
}
