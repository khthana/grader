import { describe, it, expect } from "vitest"
import { studentTeamView } from "./student-view"

describe("studentTeamView (#211)", () => {
  it("shows the Team number and each member's Full Name and GitHub username — no ids or Groups", () => {
    const view = studentTeamView(
      {
        id: 9,
        teamNo: 4,
        members: [
          { userId: 1, sid: "66010001", title: "นาย", name: "สมชาย ใจดี", group: "1", groupLabel: "กลุ่ม 1", githubLogin: "somchai" },
          { userId: 2, sid: "66010002", title: null, name: "Bee", group: "1", groupLabel: "กลุ่ม 1", githubLogin: null },
        ],
        repository: { owner: "Cyber-OOP-69", name: "team-4" },
      },
      2
    )
    expect(view).toEqual({
      teamNo: 4,
      members: [
        { name: "นายสมชาย ใจดี", githubLogin: "somchai", me: false },
        { name: "Bee", githubLogin: null, me: true },
      ],
      repository: "Cyber-OOP-69/team-4",
    })
  })
})
