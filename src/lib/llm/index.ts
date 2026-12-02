import type { ProblemType } from "@/lib/problems/problem-type"

const ANTHROPIC = "https://api.anthropic.com/v1"
const ANTHROPIC_VERSION = "2023-06-01"

export class LlmNotConfiguredError extends Error {
  name = "LlmNotConfiguredError"
  constructor() {
    super("LLM not configured — set ANTHROPIC_API_KEY or LLM_API_KEY, or a Personal AI Key")
  }
}

// Anthropic answered, but not with a result — its status and own message.
export class AnthropicError extends Error {
  name = "AnthropicError"
  constructor(
    readonly status: number,
    readonly apiMessage: string,
  ) {
    super(`Anthropic API error ${status}: ${apiMessage}`)
  }
}

// Whether Anthropic takes a key (#173) — GET /v1/models costs nothing. Only a
// 401 / 403 is the key's fault; anything else (rate limit, outage, no network)
// can't tell, so the caller saves it with a "not checked yet" notice.
export async function verifyAnthropicKey(apiKey: string): Promise<"ok" | "rejected" | "unreachable"> {
  try {
    const res = await fetch(`${ANTHROPIC}/models`, {
      headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION },
      signal: AbortSignal.timeout(10_000),
    })
    if (res.ok) return "ok"
    return res.status === 401 || res.status === 403 ? "rejected" : "unreachable"
  } catch {
    return "unreachable"
  }
}

function extractJson(text: string): string {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end === -1) throw new Error("No JSON found in LLM response")
  return text.slice(start, end + 1)
}

export type IoTestPlan   = { solution: string; inputs: string[] }
export type UnitTestPlan = { solution: string; unitTestCode: string }

export async function generateTestPlan(problem: {
  title: string
  description: string
  inputSpec?: string | null
  outputSpec?: string | null
  problemType?: ProblemType
}, ai: { apiKey: string; model: string }): Promise<IoTestPlan | UnitTestPlan> {
  // Which key and model is the caller's choice (`ai-key.ts#resolveAiKey`).
  const { apiKey, model } = ai
  if (!apiKey) throw new LlmNotConfiguredError()

  const isUnit = problem.problemType === "unit"

  const parts = [
    `Title: ${problem.title}`,
    `Description: ${problem.description}`,
    problem.inputSpec ? `Input format: ${problem.inputSpec}` : null,
    problem.outputSpec ? `Output format: ${problem.outputSpec}` : null,
  ]
    .filter(Boolean)
    .join("\n")

  const prompt = isUnit
    ? `You are a programming test designer. Given the following Python unit-test problem, write:
1. A correct Python function implementation
2. A single block of Python unit-test code: 8-10 top-level assert statements, each on one line, covering normal values, edge cases, and boundary values, ordered from the easiest case to the hardest. The student's code is loaded before this block, so call the function(s) directly. Do not redefine the function.
   Students are graded on how many asserts pass in a row and are shown the message of the first one that fails, so give every assert a short Thai message naming the case it checks, and never put the input or the expected value in the message. For example:
   assert add(0, 0) == 0, "บวกศูนย์กับศูนย์"
   assert add(-3, 5) == 2, "บวกจำนวนลบกับจำนวนบวก"

Return ONLY valid JSON with no markdown, no explanation:
{"solution":"<Python function code>","unit_test_code":"<Python assert statements, newline-separated>"}

Problem:
${parts}`
    : `You are a programming test designer. Given the following Python programming problem, write:
1. A correct Python solution
2. A diverse set of 8-10 test inputs covering normal values, edge cases, and boundary values

Return ONLY valid JSON with no markdown, no explanation:
{"solution":"<Python code>","inputs":["<input1>","<input2>",...]}

Problem:
${parts}`

  const response = await fetch(`${ANTHROPIC}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    }),
  })

  if (!response.ok) {
    const err = (await response.json().catch(() => ({}))) as {
      error?: { message?: string }
    }
    throw new AnthropicError(response.status, err.error?.message ?? "unknown")
  }

  const data = (await response.json()) as { content: Array<{ text: string }> }
  const text = data.content[0].text

  if (isUnit) {
    const parsed = JSON.parse(extractJson(text)) as {
      solution: string
      unit_test_code: unknown
    }
    return {
      solution: parsed.solution,
      unitTestCode: String(parsed.unit_test_code ?? ""),
    }
  }

  const parsed = JSON.parse(extractJson(text)) as {
    solution: string
    inputs: unknown[]
  }
  return {
    solution: parsed.solution,
    inputs: parsed.inputs.map(String),
  }
}
