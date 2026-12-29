import type { NativeRect } from 'kehikot-module-protocol'
import { nativeViews, type Invoke, type Placement } from './nativeViews.ts'

/** Only cut through the background inside a visible frame. Chrome stays above the layer. */
const holes = new Map<string, { frame: HTMLIFrameElement; path: string }>()
function background(frame: HTMLIFrameElement, id: string, rect?: number[]) {
  if (rect) {
    const [x,y,w,h] = rect
    holes.set(id, { frame, path: `M${x} ${y}h${w}v${h}h-${w}Z` })
  } else holes.delete(id)
  const visible = [...holes.values()]
  frame.toggleAttribute('data-native', visible.some(item => item.frame === frame) || !!frame.parentElement?.querySelector('[data-native-still]'))
  document.body.toggleAttribute('data-native', !!holes.size)
  const paths = visible.map(item => item.path).join(' ')
  document.body.style.setProperty('--native-clip', `path(evenodd, "M0 0H100000V100000H0Z ${paths}")`)
}

export function nativeFrame(frame: HTMLIFrameElement) {
  const shell = (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__
  return nativeViews(shell?.invoke?.bind(shell), (id, invoke, lost) => track(frame, id, invoke, lost))
}

export function layout(box: NativeRect, rect: NativeRect, shown: boolean) {
  const { x, y, width, height } = rect
  const hidden = !shown || width < 1 || height < 1 || x < 0 || y < 0 ||
    x + width > box.width || y + height > box.height
  return { rect: hidden ? [0,0,0,0] : [box.x + x, box.y + y, width, height], hidden }
}

function observeFrame(frame: HTMLIFrameElement, changed: () => void, lost: () => void) {
  const wrapper = frame.parentElement!
  function prepare(event: PointerEvent) {
    if (!(event.target instanceof Element)) return
    const handle = event.target.closest('.container-grip, .react-resizable-handle, [data-frame="fold"]')
    if (handle?.closest<HTMLElement>('[data-module]')?.dataset.module === wrapper.dataset.frame) changed()
  }
  document.addEventListener('pointerdown', prepare, true)
  const observer = new MutationObserver(changed)
  observer.observe(wrapper, { attributes: true, attributeFilter: ['style', 'inert', 'data-gliding'] })
  let measured = false
  const resize = new ResizeObserver(() => {
    if (measured) changed()
    measured = true
  })
  resize.observe(frame)
  document.addEventListener('scroll', changed, true)
  document.addEventListener('visibilitychange', changed)
  window.addEventListener('resize', changed)
  window.addEventListener('pagehide', lost)
  return () => {
    observer.disconnect()
    document.removeEventListener('pointerdown', prepare, true)
    resize.disconnect()
    document.removeEventListener('scroll', changed, true)
    document.removeEventListener('visibilitychange', changed)
    window.removeEventListener('resize', changed)
    window.removeEventListener('pagehide', lost)
  }
}

/** Serialize desktop placements. Explicit hides must reach the shell even when the bounds are unchanged. */
function placements(frame: HTMLIFrameElement, surface: string, invoke: Invoke, stopped: () => boolean) {
  let last = ''
  let pending = Promise.resolve()
  return (rect: NativeRect, visible: boolean, force = false) => {
    if (stopped()) return Promise.resolve()
    const position = layout(frame.getBoundingClientRect(), rect, visible)
    const key = JSON.stringify(position)
    if (!force && last === key) return pending
    last = key
    background(frame, surface, position.hidden ? undefined : position.rect)
    pending = pending.then(async () => {
      if (!stopped()) await invoke('native_place', { surface, ...position })
    })
    return pending
  }
}

async function readStill(surface: string, invoke: Invoke, current: () => boolean) {
  const url = await invoke('native_snapshot', { surface })
  if (!current()) return
  if (url !== `kehikot-native://localhost/${surface}`) throw new Error('Unexpected snapshot address')
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

function showStill(frame: HTMLIFrameElement, image: HTMLImageElement, rect: NativeRect) {
  image.alt = ''
  image.dataset.nativeStill = ''
  Object.assign(image.style, { position: 'absolute', zIndex: '-1', pointerEvents: 'none', left: rect.x+'px', top: rect.y+'px',
    width: rect.width+'px', height: rect.height+'px' })
  frame.before(image)
}

type Pictures = { still?: HTMLImageElement; retiring?: HTMLImageElement }

async function restoreSurface(
  frame: HTMLIFrameElement, surface: string, pictures: Pictures,
  update: () => Promise<void>, stopped: () => boolean, lost: () => void,
) {
  const picture = pictures.still
  pictures.retiring?.remove()
  pictures.retiring = picture
  pictures.still = undefined
  try {
    await update()
    if (picture) requestAnimationFrame(() => requestAnimationFrame(() => {
      picture.remove()
      if (pictures.retiring === picture) pictures.retiring = undefined
      if (!stopped() && !holes.has(surface)) background(frame, surface)
    }))
  } catch {
    picture?.remove()
    lost()
  }
}

function track(frame: HTMLIFrameElement, surface: string, invoke: Invoke, lost: () => void): Placement {
  const wrapper = frame.parentElement!
  let rect: NativeRect
  let shown = false
  let stopped = false
  const pictures: Pictures = {}
  let moving = false
  let motion = 0
  let settle = 0
  const place = placements(frame, surface, invoke, () => stopped)
  /* The desktop surface cannot follow a compositor transform. Keep the hole
     closed until the wrapper has landed, including a reversal mid-glide. */
  const held = () => wrapper.inert || wrapper.hasAttribute('data-gliding')
  const update = (force = false) => place(rect, shown && frame.isConnected && !held() && !document.hidden && !pictures.still, force)

  async function snapshot(token: number) {
    try {
      const image = await readStill(surface, invoke, () => !stopped && token === motion && moving)
      if (!image || stopped || token !== motion || !moving || !shown || held() || pictures.still) return
      showStill(frame, image, rect)
      pictures.still = image
    } catch { if (motion === token) moving = false }
    void update().catch(lost)
  }

  function changed() {
    if (stopped) return
    if (held()) {
      clearTimeout(settle)
      motion++
      moving = false
      pictures.still?.remove()
      pictures.retiring?.remove()
      if (!holes.has(surface) && (pictures.still || pictures.retiring)) background(frame, surface)
      pictures.still = pictures.retiring = undefined
      void update().catch(lost)
      return
    }
    if (!moving && shown && holes.has(surface)) {
      moving = true
      void snapshot(++motion)
    }
    clearTimeout(settle)
    settle = window.setTimeout(restore, 100)
    if (!moving || pictures.still || document.hidden) void update().catch(lost)
  }

  function restore() {
    moving = false
    void restoreSurface(frame, surface, pictures, update, () => stopped, lost)
  }

  const unobserve = observeFrame(frame, changed, lost)
  return {
    place(next, visible) {
      rect = next
      shown = visible
      if (!shown) {
        motion++
        pictures.still?.remove()
        pictures.still = undefined
      }
      return update(!shown)
    },
    stop() {
      stopped = true
      unobserve()
      clearTimeout(settle)
      pictures.still?.remove()
      pictures.retiring?.remove()
      background(frame, surface)
    },
  }
}
