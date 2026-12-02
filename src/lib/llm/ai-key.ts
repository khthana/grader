// Personal AI Key (#173, spec #172) — the one rule for which Anthropic key and
// model an AI generation uses, and how a Personal AI Key is kept at rest.
// Server-only (node:crypto). The secret is a parameter, so tests need no env;
// `aiKeyConfig()` reads the env for routes and pages.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { DEFAULT_AI_MODEL, listedPick } from "./models"

// The encrypted key + its last four characters + the AI Model picked (#176),
// as stored on `users`.
export interface StoredAiKey {
  cipher: string | null
  last4: string | null
  model: string | null // null = the system default
}

// What the profile shows — never the key.
export interface AiKeyStatus {
  enabled: boolean // USER_SECRETS_KEY set: a Personal AI Key can be saved
  hasKey: boolean // a Personal AI Key that can be read
  last4: string | null
  unreadable: boolean // one is stored but no longer decrypts (the secret changed)
  model: string | null // the AI Model picked, while it's listed and there is a key
  modelGone: boolean // a pick no longer in the list — the default meanwhile
}

export type AiKeySource = "personal" | "system" | "none"

export interface ResolvedAiKey {
  source: AiKeySource
  apiKey: string | null
  last4: string | null
  model: string
}

const VERSION = "v1"
const IV_BYTES = 12
const TAG_BYTES = 16

// USER_SECRETS_KEY = 32 random bytes as base64; anything else = the feature off.
export function parseSecretsKey(raw: string | undefined | null): Buffer | null {
  const text = raw?.trim()
  if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null
  const bytes = Buffer.from(text, "base64")
  return bytes.length === 32 ? bytes : null
}

// AES-256-GCM, a fresh IV each time: "v1:" + base64(iv | tag | ciphertext).
export function encryptAiKey(plain: string, secret: Buffer): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv("aes-256-gcm", secret, iv)
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`
}

// null when it can't be read — another secret, tampering, or not ours.
export function decryptAiKey(stored: string, secret: Buffer): string | null {
  const [version, data] = stored.split(":")
  if (version !== VERSION || !data) return null
  try {
    const bytes = Buffer.from(data, "base64")
    if (bytes.length <= IV_BYTES + TAG_BYTES) return null
    const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, IV_BYTES))
    decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
    return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}

export function keyLast4(key: string): string {
  return key.slice(-4)
}

function readPersonal(stored: StoredAiKey, secret: Buffer | null): string | null {
  if (!stored.cipher || !secret) return null
  return decryptAiKey(stored.cipher, secret)
}

export function aiKeyStatus(stored: StoredAiKey, secret: Buffer | null): AiKeyStatus {
  const plain = readPersonal(stored, secret)
  return {
    enabled: secret !== null,
    hasKey: plain !== null,
    last4: plain !== null ? stored.last4 : null,
    // Only a secret that no longer opens it; with none set the feature is just off.
    unreadable: secret !== null && stored.cipher !== null && plain === null,
    model: plain !== null ? listedPick(stored.model) : null,
    modelGone: plain !== null && stored.model != null && listedPick(stored.model) === null,
  }
}

// The Personal AI Key when there is a readable one, else the System AI Key,
// else none. A Personal AI Key that fails at use time is its owner's error —
// callers never retry with the System AI Key. Someone impersonating the owner
// never gets it (#174).
export function resolveAiKey(input: {
  stored: StoredAiKey
  secret: Buffer | null
  systemKey: string | null
  model: string
  impersonating: boolean // required: forgetting it must not hand out the key
}): ResolvedAiKey {
  const personal = input.impersonating ? null : readPersonal(input.stored, input.secret)
  if (personal !== null) {
    // The pick runs only on its owner's own key, and only while it's listed (#176).
    const model = listedPick(input.stored.model) ?? input.model
    return { source: "personal", apiKey: personal, last4: input.stored.last4, model }
  }
  if (input.systemKey) return { source: "system", apiKey: input.systemKey, last4: null, model: input.model }
  return { source: "none", apiKey: null, last4: null, model: input.model }
}

// The server's side of it: the secret, the System AI Key and the model.
export function aiKeyConfig(env: Record<string, string | undefined> = process.env): {
  secret: Buffer | null
  systemKey: string | null
  model: string
} {
  return {
    secret: parseSecretsKey(env.USER_SECRETS_KEY),
    systemKey: env.ANTHROPIC_API_KEY || env.LLM_API_KEY || null,
    model: env.LLM_MODEL || DEFAULT_AI_MODEL,
  }
}

// Who may keep a Personal AI Key: whoever can start AI generation somewhere —
// Admin or Instructor, by the account's roles (not the role being viewed as).
export function canHavePersonalAiKey(roles: readonly string[]): boolean {
  return roles.includes("Admin") || roles.includes("Instructor")
}

const MAX_KEY_LENGTH = 300

// What a person typed as their Personal AI Key — trimmed, one token, not absurdly long.
export function parseAiKeyInput(raw: unknown): { ok: true; apiKey: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "กรุณาใส่ API key" }
  const apiKey = raw.trim()
  if (/\s/.test(apiKey)) return { ok: false, error: "API key ต้องไม่มีช่องว่าง" }
  if (apiKey.length > MAX_KEY_LENGTH) return { ok: false, error: "API key ยาวเกินไป" }
  return { ok: true, apiKey }
}
