import { describe, it, expect, beforeEach } from "vitest"
import { freshDb, type Queryable } from "@/lib/test-support/db"
import { createUser } from "@/lib/users/repository"
import { getGitHubLink, linkGitHubAccount, listGitHubLinks, removeGitHubLink } from "./links"

describe("GitHub Link (#209)", () => {
  let db: Queryable
  let a: number
  let b: number

  beforeEach(async () => {
    db = freshDb()
    a = (await createUser(db, { email: "a@kmitl.ac.th", name: "A" })).id
    b = (await createUser(db, { email: "b@kmitl.ac.th", name: "B" })).id
  })

  it("links a Student to a GitHub account, by its fixed number and username", async () => {
    expect(await getGitHubLink(db, a)).toBeNull()
    expect(await linkGitHubAccount(db, a, { id: 123456789012, login: "alice" })).toEqual({ ok: true })
    const link = await getGitHubLink(db, a)
    expect(link).toMatchObject({ userId: a, githubId: 123456789012, login: "alice" })
    expect(link!.linkedAt).toBeInstanceOf(Date)
  })

  it("refuses an account already linked to another Student", async () => {
    await linkGitHubAccount(db, a, { id: 7, login: "alice" })
    expect(await linkGitHubAccount(db, b, { id: 7, login: "alice" })).toEqual({ ok: false, reason: "taken" })
    expect(await getGitHubLink(db, b)).toBeNull()
  })

  it("refuses a second, different account for a linked Student — staff must remove the link first", async () => {
    await linkGitHubAccount(db, a, { id: 7, login: "alice" })
    expect(await linkGitHubAccount(db, a, { id: 8, login: "alice2" })).toEqual({ ok: false, reason: "already-linked" })
    expect((await getGitHubLink(db, a))!.login).toBe("alice")
  })

  it("signing in again with the same account refreshes a renamed username", async () => {
    await linkGitHubAccount(db, a, { id: 7, login: "alice" })
    expect(await linkGitHubAccount(db, a, { id: 7, login: "alice-renamed" })).toEqual({ ok: true })
    expect((await getGitHubLink(db, a))!.login).toBe("alice-renamed")
  })

  it("a removed link can be made again, to another account", async () => {
    await linkGitHubAccount(db, a, { id: 7, login: "alice" })
    expect(await removeGitHubLink(db, a)).toMatchObject({ login: "alice" })
    expect(await removeGitHubLink(db, a)).toBeNull()
    expect(await linkGitHubAccount(db, a, { id: 8, login: "alice2" })).toEqual({ ok: true })
    // …and the freed account can go to someone else.
    expect(await linkGitHubAccount(db, b, { id: 7, login: "alice" })).toEqual({ ok: true })
  })

  it("lists the links of some users", async () => {
    await linkGitHubAccount(db, a, { id: 7, login: "alice" })
    const links = await listGitHubLinks(db, [a, b])
    expect([...links.keys()]).toEqual([a])
    expect(links.get(a)!.login).toBe("alice")
    expect((await listGitHubLinks(db, [])).size).toBe(0)
  })
})
