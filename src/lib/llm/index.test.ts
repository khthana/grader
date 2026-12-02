import { describe, it, expect, afterEach, vi } from "vitest"
import { AnthropicError, generateTestPlan, LlmNotConfiguredError, verifyAnthropicKey } from "./index"

const AI = { apiKey: "test-key", model: "test-model" }

const CLEAN_RESPONSE = {
  content: [
    {
      text: JSON.stringify({
        solution: "print(int(input())**2)",
        inputs: ["3", "5", "0"],
      }),
    },
  ],
}

const FENCED_RESPONSE = {
  content: [
    {
      text:
        "Here is the solution:\n```json\n" +
        JSON.stringify({ solution: "print(int(input())**2)", inputs: ["3", "5", "0"] }) +
        "\n```\n",
    },
  ],
}

function mockFetch(data: unknown, ok = true, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok, status, json: async () => data })
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("generateTestPlan", () => {
  it("returns solution and inputs from clean JSON response", async () => {
    mockFetch(CLEAN_RESPONSE)
    const result = await generateTestPlan({ title: "Square", description: "Print n squared" }, AI)
    expect(result.solution).toBe("print(int(input())**2)")
    expect(result.inputs).toEqual(["3", "5", "0"])
  })

  it("parses solution and inputs when LLM wraps JSON in markdown fences", async () => {
    mockFetch(FENCED_RESPONSE)
    const result = await generateTestPlan({ title: "Square", description: "Print n squared" }, AI)
    expect(result.solution).toBe("print(int(input())**2)")
    expect(result.inputs).toEqual(["3", "5", "0"])
  })

  it("throws LlmNotConfiguredError without an API key", async () => {
    await expect(
      generateTestPlan({ title: "Square", description: "Print n squared" }, { apiKey: "", model: "m" })
    ).rejects.toThrow(LlmNotConfiguredError)
  })

  it("throws AnthropicError with the status and message when Anthropic refuses", async () => {
    mockFetch({ error: { message: "rate limit exceeded" } }, false, 429)
    const err = await generateTestPlan({ title: "Square", description: "Print n squared" }, AI).catch((e) => e)
    expect(err).toBeInstanceOf(AnthropicError)
    expect(err).toMatchObject({ status: 429, apiMessage: "rate limit exceeded" })
  })

  it("sends the key and model it is given (#173)", async () => {
    mockFetch(CLEAN_RESPONSE)
    await generateTestPlan({ title: "Square", description: "Print n squared" }, { apiKey: "sk-mine", model: "claude-x" })
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe("https://api.anthropic.com/v1/messages")
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("sk-mine")
    expect(JSON.parse(init?.body as string).model).toBe("claude-x")
  })

  it("coerces numeric inputs to strings", async () => {
    mockFetch({
      content: [
        { text: JSON.stringify({ solution: "print(int(input()))", inputs: [1, 2, 3] }) },
      ],
    })
    const result = await generateTestPlan({ title: "Echo", description: "Print n" }, AI)
    expect(result.inputs).toEqual(["1", "2", "3"])
  })

  it("problemType='unit' → result has solution and unitTestCode", async () => {
    mockFetch({
      content: [
        {
          text: JSON.stringify({
            solution: "def add(a, b): return a + b",
            unit_test_code: "assert add(1, 2) == 3\nassert add(0, 0) == 0",
          }),
        },
      ],
    })
    const result = await generateTestPlan({
      title: "Add", description: "Write add(a,b)", problemType: "unit",
    }, AI)
    expect("unitTestCode" in result).toBe(true)
    if ("unitTestCode" in result) {
      expect(result.solution).toBe("def add(a, b): return a + b")
      expect(result.unitTestCode).toContain("assert add(1, 2) == 3")
    }
  })

  it("problemType='unit' → prompt sent to API contains unit-test signal", async () => {
    mockFetch({
      content: [{
        text: JSON.stringify({ solution: "def add(a,b): return a+b", unit_test_code: "assert add(1,2)==3" }),
      }],
    })
    await generateTestPlan({ title: "Add", description: "Write add(a,b)", problemType: "unit" }, AI)
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string) as { messages: Array<{ content: string }> }
    const prompt = body.messages[0].content
    expect(prompt).toContain("unit-test")
    expect(prompt).toContain("unit_test_code")
  })

  it("problemType='unit' → asks for one-line asserts, easy to hard, case-naming messages without values (#171)", async () => {
    mockFetch({
      content: [{ text: JSON.stringify({ solution: "def add(a,b): return a+b", unit_test_code: "assert add(1,2)==3" }) }],
    })
    await generateTestPlan({ title: "Add", description: "Write add(a,b)", problemType: "unit" }, AI)
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string) as { messages: Array<{ content: string }> }
    const prompt = body.messages[0].content
    expect(prompt).toMatch(/one line/i)
    expect(prompt).toMatch(/top-level/i)
    expect(prompt).toMatch(/easiest .* hardest/i)
    expect(prompt).toMatch(/message/i)
    expect(prompt).toMatch(/never .*(input|expected).*value/i)
    expect(prompt).toContain('assert add(0, 0) == 0, "')
  })

  it("problemType='io' → returns inputs[], not unitTestCode", async () => {
    mockFetch(CLEAN_RESPONSE)
    const result = await generateTestPlan({ title: "Square", description: "Print n squared", problemType: "io" }, AI)
    expect("inputs" in result).toBe(true)
    expect("unitTestCode" in result).toBe(false)
  })

  it("problemType omitted → returns inputs[] (backward compat)", async () => {
    mockFetch(CLEAN_RESPONSE)
    const result = await generateTestPlan({ title: "Square", description: "Print n squared" }, AI)
    expect("inputs" in result).toBe(true)
    expect("unitTestCode" in result).toBe(false)
  })

  it("passes inputSpec and outputSpec to the API when provided", async () => {
    mockFetch(CLEAN_RESPONSE)
    await generateTestPlan({
      title: "Square",
      description: "Print n squared",
      inputSpec: "one integer n",
      outputSpec: "n squared",
    }, AI)
    const fetchCall = vi.mocked(fetch).mock.calls[0]
    const body = JSON.parse(fetchCall[1]?.body as string) as {
      messages: Array<{ content: string }>
    }
    const prompt = body.messages[0].content
    expect(prompt).toContain("one integer n")
    expect(prompt).toContain("n squared")
  })
})

describe("verifyAnthropicKey (#173)", () => {
  function respond(status: number) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: status < 300, status, json: async () => ({}) }))
  }

  it("asks GET /v1/models with the key", async () => {
    respond(200)
    expect(await verifyAnthropicKey("sk-check")).toBe("ok")
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe("https://api.anthropic.com/v1/models")
    expect(init?.method ?? "GET").toBe("GET")
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe("sk-check")
  })

  it.each([401, 403])("%i → rejected", async (status) => {
    respond(status)
    expect(await verifyAnthropicKey("sk-bad")).toBe("rejected")
  })

  it.each([429, 500, 529])("%i → unreachable (can't tell)", async (status) => {
    respond(status)
    expect(await verifyAnthropicKey("sk-x")).toBe("unreachable")
  })

  it("a network failure → unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")))
    expect(await verifyAnthropicKey("sk-x")).toBe("unreachable")
  })
})
