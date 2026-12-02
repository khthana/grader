"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

/** Re-reads the page every 5 s while a Version's Fixtures are still being checked. */
export function RefreshWhilePending({ pending }: { pending: boolean }) {
  const router = useRouter()
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => router.refresh(), 5000)
    return () => clearInterval(timer)
  }, [pending, router])
  return null
}
