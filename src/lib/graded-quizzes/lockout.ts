// Access Code lockout (ADR 0014, #137): the one rule for how many wrong codes
// a Student has typed in their window and whether they are locked out. The
// count belongs to the code it was typed against — a window opening again
// draws a new code, so its count starts again by itself. Pure.

/** Wrong codes that lock a Student out of a window until staff unlock them. */
export const MAX_WRONG_CODES = 5

/** A stored count: the Access Code it was typed against and how many times. */
export interface CodeLockout {
  accessCode: string | null
  wrongCount: number
}

export interface CodeTries {
  wrongCount: number
  triesLeft: number
  locked: boolean
}

/** Where a Student stands against their window's current code (null = the window has none). */
export function codeTries(lockout: CodeLockout | null, currentCode: string | null): CodeTries {
  const wrongCount =
    lockout && currentCode !== null && lockout.accessCode === currentCode ? lockout.wrongCount : 0
  return {
    wrongCount,
    triesLeft: Math.max(0, MAX_WRONG_CODES - wrongCount),
    locked: wrongCount >= MAX_WRONG_CODES,
  }
}
