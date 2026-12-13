import { describe, it, expect } from "vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MarkdownContent } from "@/components/ui/MarkdownContent"
import { gameLinkTransform } from "./link"

// A worksheet opens the Use Case Game with `[…](usecase-game:)` (#12): the link
// leads to the course's launch route, which hands out the game token.
const COURSE_PATH = "/courses/C01/2567/1"
const passOn = (url: string) => `next:${url}`

describe("gameLinkTransform", () => {
  it.each([
    ["the game link", "usecase-game:", `${COURSE_PATH}/usecase-game`],
    ["the scheme in capitals", "USECASE-GAME:", `${COURSE_PATH}/usecase-game`],
    ["anything else, to the next transform", "attachment:a.png", "next:attachment:a.png"],
  ])("%s", (_, input, expected) => {
    expect(gameLinkTransform(COURSE_PATH, true, passOn)(input)).toBe(expected)
  })

  it("leads nowhere while the course has the Use Case Game switched off", () => {
    expect(gameLinkTransform(COURSE_PATH, false, passOn)("usecase-game:")).toBe("")
  })

  it("renders as a link in a Teaching Material's body", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownContent, {
        content: "[เล่นเกม Use Case](usecase-game:)",
        urlTransform: gameLinkTransform(COURSE_PATH, true, (u) => u),
      })
    )
    expect(html).toContain(`href="${COURSE_PATH}/usecase-game"`)
  })
})
