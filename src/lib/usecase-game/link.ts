// The Use Case Game link in a Teaching Material (#12): a worksheet writes
// `[เล่นเกม Use Case](usecase-game:)` and the link leads to the course's launch
// route, which hands the signed-in member a game token. Pure.

const SCHEME = /^usecase-game:/i

/** The course route that opens the game. */
export const gameLaunchPath = (coursePath: string) => `${coursePath}/usecase-game`

/**
 * A URL transform that resolves `usecase-game:` — to the launch route, or to
 * nowhere ("") while the course has the Feature switched off — and passes any
 * other URL on to `next`.
 */
export function gameLinkTransform(coursePath: string, gameOn: boolean, next: (url: string) => string) {
  return (url: string) => (SCHEME.test(url) ? (gameOn ? gameLaunchPath(coursePath) : "") : next(url))
}
