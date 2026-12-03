// Student View of a Graded Quiz (ADR 0014, #136): the one module that decides
// what of a Version's file a Student is sent. Before Result Release a
// question carries no answer-key field — each is built field by field from an
// allow-list, never by copying and deleting, so a field added to the file
// later stays on the server (fails closed). After Result Release (#140) —
// and for staff at any time — `resultFor` adds the score per question, the
// Student's answer and the key: the correct choice's text, a fill's accepted
// answers, a trace's line diff and the feedback. Pure.
import type { GradedAnswer, GradedAnswers } from "./answers"
import type { GradedQuestion, GradedQuizContent } from "./import"
import type { GradedQuizKind } from "./kind"
import type { CodeTries } from "./lockout"
import { inDrawnOrder, type AttemptDraw } from "./randomize"
import { questionCount, timePerPerson, type GradedQuizRecord } from "./repository"
import { scoreTotals, type QuestionScore, type TraceLine } from "./scoring"
import { rubricSum } from "./rubric"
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
  | (StudentQuestionBase & {
      type: "short"
      maxChars: number | null
      /** An Exit Ticket's short answer (#195): shown as "ไม่คิดคะแนน", not as points. */
      notScored?: true
    })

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
      return { ...base, type: "short", maxChars: q.maxChars, ...(q.notScored ? { notScored: true as const } : {}) }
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

/** What one question's result adds to the question as it was shown. */
export type ResultKey =
  | { type: "mcq"; correctChoiceId: string | null; correctText: string }
  | { type: "fill"; blanks: { id: string; accepted: string[]; correct: boolean }[] }
  | { type: "trace"; diff: TraceLine[] }
  | {
      type: "short"
      /** false until staff reviewed it (#142) — then the rubric shows what it earned. */
      reviewed: boolean
      /** The reviewer gave other points than the ticked rubric adds up to (the reason stays with staff). */
      adjusted: boolean
      rubric: { id: string; text: string; points: number; earned: boolean }[]
      comment: string
      /**
       * An Exit Ticket's short answer (#195): not scored, so no rubric (staff
       * only) — the file's sample answer instead.
       */
      notScored?: true
      sample?: string
    }

export type ResultQuestion = StudentQuestion & {
  answer: GradedAnswer | null
  /** null = a short answer staff have not scored yet. */
  earned: number | null
  feedback: string
  key: ResultKey
  /** Staff overrode the automatic score (#144) — the reason stays with staff. */
  overridden: boolean
  /** Staff only: the automatic score and the override behind `earned`. */
  staffScore?: { auto: number | null; override: { points: number; reason: string; by: string | null; at: string } | null }
}

export interface StudentResult {
  earned: number
  max: number
  /** Questions not scored yet (short answers waiting for staff). */
  pending: number
  sections: { id: string; title: string; questions: ResultQuestion[] }[]
}

function staffScore(score: QuestionScore | undefined): NonNullable<ResultQuestion["staffScore"]> {
  const o = score?.override ?? null
  return {
    auto: score?.auto ?? null,
    override: o && { points: o.points, reason: o.reason, by: o.by?.name ?? null, at: o.at },
  }
}

function resultKey(q: GradedQuestion, score: QuestionScore | undefined): ResultKey {
  const detail = score?.detail
  switch (q.type) {
    case "mcq": {
      const correct = q.choices.find((c) => c.correct) ?? null
      return { type: "mcq", correctChoiceId: correct?.id ?? null, correctText: correct?.text ?? "" }
    }
    case "fill":
      return {
        type: "fill",
        blanks: q.blanks.map((b) => ({
          id: b.id,
          accepted: [...b.answers],
          correct: detail?.type === "fill" && detail.blanks.some((x) => x.id === b.id && x.correct),
        })),
      }
    case "trace":
      return { type: "trace", diff: detail?.type === "trace" ? detail.diff : [] }
    case "short": {
      if (q.notScored) {
        return { type: "short", reviewed: false, adjusted: false, rubric: [], comment: "", notScored: true, sample: q.sample }
      }
      // The review's reason and reviewer stay with staff (the review queue).
      const review = score?.review ?? null
      return {
        type: "short",
        reviewed: review !== null,
        adjusted: review !== null && review.points !== rubricSum(q, review.rubricIds),
        rubric: q.rubric.map((r) => ({
          id: r.id,
          text: r.text,
          points: r.points,
          earned: review?.rubricIds.includes(r.id) ?? false,
        })),
        comment: review?.comment ?? "",
      }
    }
  }
}

/**
 * One graded attempt's result as `viewer` may see it: staff at any time, a
 * Student only once the Graded Quiz is released — otherwise null, as it is
 * with no scores (not graded yet). Questions in the order the attempt drew.
 */
export function resultFor(
  viewer: { staff: boolean },
  quiz: { releasedAt: string | null },
  content: GradedQuizContent,
  attempt: AttemptDraw & { answers: GradedAnswers },
  scores: QuestionScore[]
): StudentResult | null {
  if ((!viewer.staff && quiz.releasedAt === null) || scores.length === 0) return null
  const scoreOf = new Map(scores.map((s) => [s.questionId, s]))
  const sections = content.sections.map((s) => ({
    id: s.id,
    title: s.title,
    questions: inDrawnOrder(s.questions, attempt.questionOrder[s.id]).flatMap((q): ResultQuestion[] => {
      const shown = questionForStudent(q, attempt)
      if (!shown) return []
      const score = scoreOf.get(q.id)
      return [
        {
          ...shown,
          answer: attempt.answers[q.id] ?? null,
          earned: score ? score.points : 0,
          feedback: q.feedback,
          key: resultKey(q, score),
          overridden: Boolean(score?.override),
          ...(viewer.staff ? { staffScore: staffScore(score) } : {}),
        },
      ]
    }),
  }))
  return { ...scoreTotals(scores), sections }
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
    released: boolean
    /** Quiz or Exit Ticket (#196) — what the taker watches for (`kindRules#antiCheat`). */
    kind: GradedQuizKind
  }
  /** Their Group's window — never its Access Code. */
  window: { state: SittingState; opensAt: string | null; closesAt: string | null }
  status: StudentSittingStatus | null
  attempt: StudentAttempt | null
  /** Their result — only after Result Release (#140). */
  result: StudentResult | null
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
  /** Quiz or Exit Ticket (#194): which tab it is listed under. */
  kind: GradedQuizKind
  title: string
  description: string
  weekNo: number | null
  timeLimitMin: number
  opensAt: string | null
  closesAt: string | null
  state: SittingState
  status: StudentSittingStatus
  /** Results are out (#140) — the score is on the quiz's page. */
  released: boolean
}

export function gradedQuizItemForStudent(
  quiz: GradedQuizRecord,
  window: WindowTimes,
  state: SittingState,
  status: StudentSittingStatus
): StudentGradedQuizItem {
  return {
    id: quiz.id,
    kind: quiz.kind,
    title: quiz.title,
    description: quiz.description,
    weekNo: quiz.weekNo,
    timeLimitMin: timePerPerson(quiz),
    opensAt: window?.opensAt?.toISOString() ?? null,
    closesAt: window?.closesAt?.toISOString() ?? null,
    state,
    status,
    released: quiz.releasedAt !== null,
  }
}

/**
 * Everything a Student is sent about one sitting at `now`: the quiz's summary,
 * their window's times, their status and — only through `attemptForStudent` —
 * their attempt on the Version it started on (`attemptContent`), and through
 * `resultFor` its result once released.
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
  scores: QuestionScore[],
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
      released: quiz.releasedAt !== null,
      kind: quiz.kind,
    },
    window: { state, opensAt: window?.opensAt?.toISOString() ?? null, closesAt: window?.closesAt?.toISOString() ?? null },
    status: studentSittingStatus(state, attempt, now),
    attempt: attempt && attemptContent ? attemptForStudent(attemptContent, attempt, now) : null,
    result: attempt && attemptContent ? resultFor({ staff: false }, quiz, attemptContent, attempt, scores) : null,
    code: sitting.code,
    serverNow: now.toISOString(),
  }
}
