import { useMemo, useSyncExternalStore } from 'react'
import { readSections, storageKey, type Sections } from '@/host/footerSections.ts'

const changed = 'kehikot-footer-sections'
function subscribe(update: () => void) {
  window.addEventListener(changed, update)
  window.addEventListener('storage', update)
  return () => {
    window.removeEventListener(changed, update)
    window.removeEventListener('storage', update)
  }
}

export function useFooterSections(project: number | null) {
  const key = project === null ? null : storageKey(project)
  const raw = useSyncExternalStore(subscribe, () => {
    try { return key && localStorage.getItem(key) } catch { return null }
  }, () => null)
  const state = useMemo(() => readSections(raw), [raw])
  function save(next: Sections) {
    if (!key) return false
    try {
      localStorage.setItem(key, JSON.stringify(next))
      window.dispatchEvent(new Event(changed))
      return true
    } catch { return false }
  }
  return { state, save }
}
