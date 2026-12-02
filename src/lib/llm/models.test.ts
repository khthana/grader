import { describe, expect, it } from "vitest"
import { AI_MODELS, DEFAULT_AI_MODEL, aiModelLabel, isAiModel, listedPick, parseAiModelInput } from "./models"

describe("AI Models (#176)", () => {
  it("is the fixed list, cheapest first, each with a Thai note", () => {
    expect(AI_MODELS.map((m) => m.id)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"])
    for (const m of AI_MODELS) expect(m.note).toBeTruthy()
  })

  it("the system default is Haiku 5.5", () => {
    expect(DEFAULT_AI_MODEL).toBe("claude-haiku-5-5")
  })

  it.each([
    ["claude-sonnet-5-5", true],
    ["claude-haiku-4-5-20251001", false],
    ["", false],
    [null, false],
    [42, false],
  ])("isAiModel(%j) → %s", (id, ok) => {
    expect(isAiModel(id)).toBe(ok)
  })

  it("listedPick keeps only a listed pick", () => {
    expect(listedPick("claude-opus-5-5")).toBe("claude-opus-5-5")
    expect(listedPick("claude-old-1")).toBeNull()
    expect(listedPick(null)).toBeNull()
  })

  it.each([
    [null, { ok: true, model: null }],
    ["claude-sonnet-5-5", { ok: true, model: "claude-sonnet-5-5" }],
    ["claude-old-1", { ok: false, error: "ไม่มี AI Model นี้ในรายการ" }],
    [undefined, { ok: false, error: "ไม่มี AI Model นี้ในรายการ" }],
  ])("parseAiModelInput(%j)", (raw, expected) => {
    expect(parseAiModelInput(raw)).toEqual(expected)
  })

  it("labels a listed model, and gives back the id of one that isn't", () => {
    expect(aiModelLabel("claude-opus-5-5")).toBe("Opus 5.5")
    expect(aiModelLabel("claude-old-1")).toBe("claude-old-1")
  })
})
