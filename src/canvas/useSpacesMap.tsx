import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import { fetchMapSetting, onMapChanged } from '@/host/mapClient.ts'
import { SpacesMap } from './SpacesMap.tsx'

/** Whether a key press belongs to something the person types in, which M never takes from. */
export function typingIn(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element || typeof element.closest !== 'function') return false
  return Boolean(element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))
}

/** Whether M opens or closes the map from this key press: the bare key, nowhere it is typed, and no other dialog or menu over the canvas. */
export function mapKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'defaultPrevented' | 'target'>, open: boolean): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false
  if (event.key !== 'm' && event.key !== 'M') return false
  if (typingIn(event.target)) return false
  if (!open && typeof document !== 'undefined' && document.querySelector('[role=dialog], [role=menu], [data-space-picker]')) return false
  return true
}

export interface SpacesMapView {
  /** Map and flows on in the open project (read from its settings); off, nothing of the Map is drawn. */
  on: boolean
  open: boolean
  /** Open the map for these spaces (paths), or for every space. */
  show(only?: readonly (readonly string[])[] | null): void
  close(): void
  element: ReactNode
  /** The bar's Map button, or null where Map and flows are off. */
  bar: { open(): void } | null
  /** The space picker's map icons and foot, or null where Map and flows are off. */
  pickerOnMap: ((only: string[][] | null) => void) | null
}

/**
 * The Spaces Map's place in the page (protocol 2.121.0): whether the open project has it on, whether it is open, the
 * M key, and the map itself. The bar's button and the space picker's map icons call `show`; with Map and flows off
 * there is nothing to show and M does nothing.
 */
export function useSpacesMap(project: { id: number; name: string; missing?: boolean } | null): SpacesMapView {
  const id = project && !project.missing ? project.id : null
  const [on, setOn] = useState(false)
  const [opened, setOpened] = useState<{ only: readonly (readonly string[])[] | null } | null>(null)

  useEffect(() => {
    setOpened(null)
    setOn(false)
    if (id === null) return
    let live = true
    const read = () => void fetchMapSetting(id).then((said) => live && said !== null && setOn(said))
    read()
    const off = onMapChanged((changed) => changed === id && read())
    return () => {
      live = false
      off()
    }
  }, [id])

  useEffect(() => {
    if (!on) setOpened(null)
  }, [on])

  const show = useCallback((only: readonly (readonly string[])[] | null = null) => setOpened({ only: only && only.length ? only : null }), [])
  const close = useCallback(() => setOpened(null), [])

  useEffect(() => {
    if (!on || id === null) return
    const key = (event: KeyboardEvent) => {
      if (!mapKey(event, opened !== null)) return
      event.preventDefault()
      setOpened((was) => (was ? null : { only: null }))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [on, id, opened])

  const bar = useMemo(() => (on ? { open: () => show(null) } : null), [on, show])
  return {
    on,
    open: opened !== null,
    show,
    close,
    bar,
    pickerOnMap: on ? show : null,
    element: opened && project && on ? <SpacesMap key={JSON.stringify(opened.only)} project={{ id: project.id, name: project.name }} only={opened.only} onClose={close} /> : null,
  }
}
