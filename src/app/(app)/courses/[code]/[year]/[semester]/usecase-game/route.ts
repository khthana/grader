import { NextResponse } from "next/server"
import { courseRoute } from "@/lib/courses/route"
import { createGameToken } from "@/lib/usecase-game/token"

// Where a worksheet's `usecase-game:` link leads (#12): the signed-in member of
// this course goes on to the static Use Case Game with a game token for them
// and this course. The token can only send game checks — never a session.
const GAME_PATH = "/usecase-game/"

// The redirect is relative so the browser stays on the domain it came in on:
// behind the reverse proxy, request.url can name the app's internal address.
export const GET = courseRoute({ feature: "usecase-game" }, async (_request, auth) => {
  const token = createGameToken({ email: auth.user.email, course: auth.course })
  const location = `${GAME_PATH}?${new URLSearchParams({ t: token })}`
  return new NextResponse(null, { status: 303, headers: { Location: location } })
})
