import { describe, it, expect, beforeEach } from "vitest"
import { freshDb, type Queryable } from "@/lib/test-support/db"
import { getSeenIdentity, recordSeenIdentity } from "./seen"

const A = { compiler: "g++ 13.3.0", valgrind: "valgrind-3.22.0", imageDigest: "a" }
const B = { ...A, compiler: "g++ 14.2.0" }
const at = (s: number) => new Date(Date.UTC(2026, 11, 2, 9, 0, s))

describe("Last Seen Runner Identity (#179)", () => {
  let db: Queryable
  beforeEach(() => {
    db = freshDb()
  })

  it("is null until something is seen, then the latest identity with its time", async () => {
    expect(await getSeenIdentity(db)).toBeNull()
    await recordSeenIdentity(db, A, at(0))
    expect(await getSeenIdentity(db)).toEqual({ identity: A, at: at(0).toISOString() })
    await recordSeenIdentity(db, B, at(5))
    expect(await getSeenIdentity(db)).toEqual({ identity: B, at: at(5).toISOString() })
  })

  it("doesn't rewrite the same identity seen moments ago, but does after 30 s", async () => {
    await recordSeenIdentity(db, A, at(0))
    await recordSeenIdentity(db, A, at(10))
    expect((await getSeenIdentity(db))!.at).toBe(at(0).toISOString())
    await recordSeenIdentity(db, A, at(31))
    expect((await getSeenIdentity(db))!.at).toBe(at(31).toISOString())
  })
})
