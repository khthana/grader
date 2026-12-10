import { describe, it, expect } from "vitest"
import { parseUsernameList, planInvites } from "./invite-plan"

describe("parseUsernameList (#210)", () => {
  it.each([
    ["one per line", "alice\nbob\n", ["alice", "bob"]],
    ["Windows line endings and spaces", "  alice \r\nbob\r\n", ["alice", "bob"]],
    ["blank lines and # comments skipped", "\n# team A\nalice\n\n", ["alice"]],
    ["a leading @ dropped", "@alice\n", ["alice"]],
    ["empty file", "", []],
  ])("%s", (_name, text, expected) => {
    expect(parseUsernameList(text)).toEqual(expected)
  })
})

describe("planInvites (#210)", () => {
  const none: string[] = []

  it.each([
    {
      name: "invites everyone when the organization is empty",
      wanted: ["alice", "bob"], members: none, pending: none,
      plan: { invite: ["alice", "bob"], members: [], pending: [], invalid: [] },
    },
    {
      name: "skips current members and pending invitations, whatever the case",
      wanted: ["Alice", "bob", "carol"], members: ["alice"], pending: ["BOB"],
      plan: { invite: ["carol"], members: ["Alice"], pending: ["bob"], invalid: [] },
    },
    {
      name: "a username listed twice is invited once",
      wanted: ["alice", "ALICE", "alice"], members: none, pending: none,
      plan: { invite: ["alice"], members: [], pending: [], invalid: [] },
    },
    {
      name: "a line that cannot be a GitHub username is reported, not sent",
      wanted: ["good-name", "-bad", "bad--name", "has space", "a".repeat(40), "ok"],
      members: none, pending: none,
      plan: { invite: ["good-name", "ok"], members: [], pending: [], invalid: ["-bad", "bad--name", "has space", "a".repeat(40)] },
    },
    {
      name: "a second run after everyone was invited has nothing to send",
      wanted: ["alice", "bob"], members: ["alice"], pending: ["bob"],
      plan: { invite: [], members: ["alice"], pending: ["bob"], invalid: [] },
    },
  ])("$name", ({ wanted, members, pending, plan }) => {
    expect(planInvites(wanted, members, pending)).toEqual(plan)
  })
})
