"use client"

// Names for the breadcrumb's id crumbs (#151). A page that knows them — after
// its own access check — renders <CrumbLabels names={…} />; the shell's
// Breadcrumbs reads them. A page that sends none leaves the ids as they are.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import type { CrumbNames } from "@/lib/breadcrumbs"

const NO_NAMES: CrumbNames = {}

const CrumbNamesContext = createContext<{
  names: CrumbNames
  setNames: (names: CrumbNames) => void
}>({ names: NO_NAMES, setNames: () => {} })

export function CrumbNamesProvider({ children }: { children: ReactNode }) {
  const [names, setNames] = useState<CrumbNames>(NO_NAMES)
  const value = useMemo(() => ({ names, setNames }), [names])
  return <CrumbNamesContext.Provider value={value}>{children}</CrumbNamesContext.Provider>
}

export function useCrumbNames(): CrumbNames {
  return useContext(CrumbNamesContext).names
}

/** Renders nothing; hands this page's names to the breadcrumb while it is shown. */
export function CrumbLabels({ names }: { names: CrumbNames }) {
  const { setNames } = useContext(CrumbNamesContext)
  // A page passes a fresh object each render; compare by content.
  const namesJson = JSON.stringify(names)
  useEffect(() => {
    setNames(JSON.parse(namesJson) as CrumbNames)
    return () => setNames(NO_NAMES)
  }, [namesJson, setNames])
  return null
}
