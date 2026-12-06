import { useEffect, useState } from 'react'
import { api, type InstalledApp } from '../api'

type Catalog =
  | { status: 'loading' }
  | { status: 'ready'; apps: InstalledApp[] }
  | { status: 'error' }

let pending: Promise<InstalledApp[]> | undefined

function loadInstalledApps() {
  pending ??= api.listInstalledApps()
    .then((apps) => apps.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true })))
    .finally(() => { pending = undefined })
  return pending
}

export function useInstalledApps() {
  const [catalog, setCatalog] = useState<Catalog>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    void loadInstalledApps().then(
      (apps) => { if (active) setCatalog({ status: 'ready', apps }) },
      () => { if (active) setCatalog({ status: 'error' }) },
    )
    return () => { active = false }
  }, [attempt])

  return {
    catalog,
    retry: () => {
      setCatalog({ status: 'loading' })
      setAttempt((value) => value + 1)
    },
  }
}
