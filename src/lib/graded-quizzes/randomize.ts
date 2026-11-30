// Randomisation of a Graded Attempt (ADR 0014, #138): what one attempt is
// given when it starts — a Variant per trace question, the order of each
// mcq's choices and the order of questions inside each section — drawn once,
// stored on the attempt, and the same on every reopening. Sections keep file
// order; a fill question's dropdown options are never shuffled. Pure; the RNG
// comes in so tests are deterministic.
import type { GradedQuizContent } from "./import"

/** A source of numbers in [0, 1) — Math.random's shape. */
export type Rng = () => number

/** questionId → the trace Variant id this attempt was given. */
export type VariantMap = Record<string, string>

export interface AttemptDraw {
  variantMap: VariantMap
  /** mcq questionId → choice ids in the order shown (absent = file order). */
  choiceOrder: Record<string, string[]>
  /** sectionId → question ids in the order shown (absent = file order). */
  questionOrder: Record<string, string[]>
}

/** Fisher–Yates on a copy. */
function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const pick = <T,>(items: readonly T[], rng: Rng): T => items[Math.floor(rng() * items.length)]

/** Draw everything one attempt is given, as the file's `shuffle` settings allow. */
export function drawAttempt(content: GradedQuizContent, rng: Rng = Math.random): AttemptDraw {
  const draw: AttemptDraw = { variantMap: {}, choiceOrder: {}, questionOrder: {} }
  for (const s of content.sections) {
    if (content.shuffle.questions && s.questions.length > 1) {
      draw.questionOrder[s.id] = shuffled(s.questions.map((q) => q.id), rng)
    }
    for (const q of s.questions) {
      if (q.type === "trace" && q.variants.length > 0) draw.variantMap[q.id] = pick(q.variants, rng).id
      if (q.type === "mcq" && content.shuffle.choices) {
        draw.choiceOrder[q.id] = shuffled(q.choices.map((c) => c.id), rng)
      }
    }
  }
  return draw
}

/** Every trace on its first Variant, nothing shuffled — the file as written. */
export function fileOrderDraw(content: GradedQuizContent): AttemptDraw {
  const noShuffle = { sections: false, questions: false, choices: false }
  return drawAttempt({ ...content, shuffle: noShuffle }, () => 0)
}

/**
 * `items` in the order `ids` gives; anything `ids` doesn't name follows in
 * its own order — so an order drawn earlier never hides a question or choice.
 */
export function inDrawnOrder<T extends { id: string }>(items: readonly T[], ids: readonly string[] | undefined): T[] {
  if (!ids) return [...items]
  const rank = new Map(ids.map((id, i) => [id, i]))
  const named = items.filter((x) => rank.has(x.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  return [...named, ...items.filter((x) => !rank.has(x.id))]
}
