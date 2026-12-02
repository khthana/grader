import { NextResponse } from "next/server"
import { getDb } from "@/lib/db"
import { courseRoute } from "@/lib/courses/route"
import { getProblemForCourse } from "@/lib/problems/repository"
import { AnthropicError, generateTestPlan } from "@/lib/llm"
import { aiKeyConfig, resolveAiKey } from "@/lib/llm/ai-key"
import { getStoredAiKey } from "@/lib/users/repository"
import { isImpersonatingRequest } from "@/lib/auth-guard"
import { canGenerateTests, isProblemType, toProblemType, type ProblemType } from "@/lib/problems/problem-type"

export const POST = courseRoute<{ code: string; year: string; semester: string }>(
  { manage: true, feature: "programming" },
  async (request, auth) => {
    const body = await request.json().catch(() => null)
    // A malformed type is rejected, not defaulted — defaulting to io would
    // silently override a stored unit problem in edit mode.
    if (body?.problemType != null && !isProblemType(body.problemType)) {
      return NextResponse.json({ error: "problemType must be io or unit" }, { status: 400 })
    }

    let fields: { title: string; description: string; inputSpec?: string | null; outputSpec?: string | null; problemType: ProblemType }

    if (body && typeof body.problemId === "number") {
      const db = getDb()
      const problem = await getProblemForCourse(db, auth.course, body.problemId as number)
      if (!problem) {
        return NextResponse.json({ error: "Not found" }, { status: 404 })
      }
      fields = {
        title: problem.title,
        description: problem.description,
        inputSpec: problem.inputSpec,
        outputSpec: problem.outputSpec,
        // The request's type (current UI state, may be unsaved) wins over the stored one.
        problemType: body.problemType ?? problem.problemType,
      }
    } else if (body && typeof body.title === "string") {
      if (!body.title.trim()) {
        return NextResponse.json({ error: "title is required" }, { status: 400 })
      }
      fields = {
        title: body.title as string,
        description: typeof body.description === "string" ? (body.description as string) : "",
        inputSpec: typeof body.inputSpec === "string" ? (body.inputSpec as string) : null,
        outputSpec: typeof body.outputSpec === "string" ? (body.outputSpec as string) : null,
        problemType: toProblemType(body.problemType),
      }
    } else {
      return NextResponse.json(
        { error: "problemId (number) or title (string) is required" },
        { status: 400 }
      )
    }

    // The same rule ProblemEditor uses to hide the button, enforced here (#86).
    if (!canGenerateTests(fields.problemType, auth.course.language)) {
      return NextResponse.json(
        { error: "AI generation is not available for this course language" },
        { status: 400 }
      )
    }

    // Personal AI Key first, else the System AI Key (#173) — never the
    // Personal AI Key of someone being impersonated (#174).
    const { secret, systemKey, model } = aiKeyConfig()
    const ai = resolveAiKey({
      stored: await getStoredAiKey(getDb(), auth.user.id),
      secret,
      systemKey,
      model,
      impersonating: isImpersonatingRequest(request),
    })
    if (ai.source === "none" || !ai.apiKey) {
      return NextResponse.json({ error: "LLM not configured" }, { status: 503 })
    }

    try {
      const result = await generateTestPlan(fields, { apiKey: ai.apiKey, model: ai.model })
      return NextResponse.json(result)
    } catch (err) {
      // A Personal AI Key that fails is reported, never retried on the
      // System AI Key — the person would think their own key works.
      if (err instanceof AnthropicError && ai.source === "personal" && isKeysFault(err)) {
        return NextResponse.json(
          {
            error: `key ส่วนตัวของคุณใช้ไม่ได้ (${personalKeyReason(err)}) — แก้ที่หน้าโปรไฟล์ หรือลบ key ส่วนตัวเพื่อใช้ key ของระบบ`,
            reason: "personal-key",
          },
          { status: 502 },
        )
      }
      throw err
    }
  }
)

// What the key's owner can fix: refused, out of credit (400), over quota.
// An Anthropic outage (5xx / 529) isn't the key's fault.
function isKeysFault(err: AnthropicError): boolean {
  return [400, 401, 403, 429].includes(err.status)
}

function personalKeyReason(err: AnthropicError): string {
  if (err.status === 401 || err.status === 403) return "Anthropic ไม่รับ key นี้"
  if (err.status === 429) return "ใช้งานเกินโควตา"
  if (/credit balance/i.test(err.apiMessage)) return "เครดิตหมด"
  return `Anthropic ตอบ ${err.status}`
}
