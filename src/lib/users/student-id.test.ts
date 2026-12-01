import { describe, it, expect, beforeEach } from "vitest"
import { createUser, findUserByIdCode, getUserById, updateUser } from "./repository"
import { freshDb, type Queryable } from "@/lib/test-support/db"

// CONTEXT.md: Student ID — no two Users share one; a User without one has none.
describe("Student ID uniqueness", () => {
  let db: Queryable
  beforeEach(() => { db = freshDb() })

  it("refuses a second User with the same Student ID", async () => {
    await createUser(db, { email: "a@kmitl.ac.th", name: "A", idCode: "65010001" })
    await expect(
      createUser(db, { email: "b@kmitl.ac.th", name: "B", idCode: "65010001" })
    ).rejects.toThrow()
  })

  it("stores the ID trimmed, so padding can't make a second one", async () => {
    const a = await createUser(db, { email: "a@kmitl.ac.th", name: "A", idCode: " 65010001 " })
    expect((await getUserById(db, a.id))?.idCode).toBe("65010001")
    expect((await findUserByIdCode(db, "65010001"))?.id).toBe(a.id)
    await expect(
      createUser(db, { email: "b@kmitl.ac.th", name: "B", idCode: "65010001" })
    ).rejects.toThrow()
  })

  it("lets any number of Users have none, a blank ID counting as none", async () => {
    await createUser(db, { email: "a@kmitl.ac.th", name: "A" })
    await createUser(db, { email: "b@kmitl.ac.th", name: "B", idCode: "" })
    const c = await createUser(db, { email: "c@kmitl.ac.th", name: "C", idCode: "  " })
    expect((await getUserById(db, c.id))?.idCode).toBeNull()
  })

  it("refuses an edit onto another User's ID", async () => {
    await createUser(db, { email: "a@kmitl.ac.th", name: "A", idCode: "65010001" })
    const b = await createUser(db, { email: "b@kmitl.ac.th", name: "B", idCode: "65010002" })
    await expect(
      updateUser(db, b.id, { email: "b@kmitl.ac.th", name: "B", idCode: "65010001" })
    ).rejects.toThrow()
  })
})
