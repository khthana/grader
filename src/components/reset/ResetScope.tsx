"use client"

import { createContext, Fragment, useContext, useState, type ReactNode } from "react"

// After a Reset (#207) the panels a Server Component page renders — each
// fetching its own data on mount — must load again; `router.refresh()` keeps
// their state. `ResetScope` holds a count the Reset bumps; `Remount` remounts
// its children whenever it changes.

const ResetCount = createContext<{ count: number; bump: () => void }>({ count: 0, bump: () => {} })

export function ResetScope({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0)
  return <ResetCount.Provider value={{ count, bump: () => setCount((n) => n + 1) }}>{children}</ResetCount.Provider>
}

export function Remount({ children }: { children: ReactNode }) {
  return <Fragment key={useContext(ResetCount).count}>{children}</Fragment>
}

/** Call after a reset: every `Remount` in the scope loads again. */
export function useResetBump(): () => void {
  return useContext(ResetCount).bump
}
