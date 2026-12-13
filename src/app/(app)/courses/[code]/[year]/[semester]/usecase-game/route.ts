import { NextResponse } from "next/server"
import { courseRoute } from "@/lib/courses/route"
import { createGameToken } from "@/lib/usecase-game/token"

// Where a worksheet's `usecase-game:` link leads (#12): the signed-in member of
// this course goes on to the static Use Case Game with a game token for them
// and this course. The token can only send game checks — never a session.
const GAME_PATH = "/usecase-game/"

export const GET = courseRoute({ feature: "usecase-game" }, async (request, auth) => {
  const token = createGameToken({ email: auth.user.email, course: auth.course })
  const target = new URL(GAME_PATH, request.url)
  target.searchParams.set("t", token)
  return NextResponse.redirect(target, 303)
})
