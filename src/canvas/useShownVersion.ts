import { useEffect, useState } from 'react'

import { appEngine, watchApp, type AppUpdateStatus } from '@/host/appUpdate.ts'
import { fetchHostVersion, versionShown, type VersionShown } from '@/host/releaseNotes.ts'

/**
 * Kehikot's version as Settings › About and "What's new" say it, and the app's updater status: inside the desktop
 * app the app's version, from its updater; anywhere else the host's own, written "host 0.1.0" so it never reads as
 * an app release (`versionShown`). The header no longer shows it (the person asked for it out of the header).
 */
export function useShownVersion(): { app: AppUpdateStatus | null; shown: VersionShown | null } {
  const [app, setApp] = useState<AppUpdateStatus | null>(null)
  const [engine] = useState(() => appEngine() !== null)
  const [settled, setSettled] = useState(!engine)
  const [host, setHost] = useState<string | null>(null)

  useEffect(() => {
    const link = watchApp((status) => {
      setApp(status)
      setSettled(true)
    })
    /* An app that does not answer (a refused command) leaves the host's version. */
    void link.engine?.status().then(() => setSettled(true))
    return () => link.stop()
  }, [])

  useEffect(() => {
    const abort = new AbortController()
    fetchHostVersion(abort.signal).then(setHost, () => {})
    return () => abort.abort()
  }, [])

  return { app, shown: versionShown({ app, engine, settled, host }) }
}
