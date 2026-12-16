/*
 * What moved while it could be seen, during a switch of project: the judge `dev/agent-jump.drive.mjs` and
 * `dev/cross-project-jump.drive.mjs` share.
 *
 * Two watches, because neither sees everything. Every painted frame, every container and page with its
 * rectangle and opacity: a thing drawn somewhere else than the frame before, visible in both, moved. And,
 * for the pages, the moment each is put elsewhere, with its opacity AT that moment. A page cannot be in
 * two places, so a switch fades it out, moves it and fades it in (`src/host/switching.ts`); on a busy
 * machine a frame is dropped over the whole of that, and the frame either side of it then shows a page
 * at two places, visible in both, though it was never moved while it could be seen. Between those two
 * frames the opacity at the move is what is judged, and a page moved while visible is a failure
 * whenever it happens.
 *
 * A glide (`src/host/glide.ts`: a switch where modules are on both kehikot, within one project) MOVES what
 * is on both in full sight, on purpose, while the canvas says `data-glide` — and a page's own glide
 * animation may land a frame after the switch is shown, on a machine whose frames come slowly. Those
 * frames, and a page still in its glide animation, are the glide, not a fidget, and are not judged;
 * anything that moves without one is.
 */

/** Runs in the page: starts both watches. `stopSampling` ends them and answers what was seen. */
export const SAMPLER = () => {
  const seen = (element) => {
    let opacity = 1
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.display === 'none') return 0
      opacity *= Number(style.opacity)
    }
    return getComputedStyle(element).visibility === 'hidden' ? 0 : opacity
  }
  const samples = []
  const relocated = []
  const phase = () => document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? null
  const gliding = () => document.querySelector('[data-glide]') !== null
  const placeOf = (element) => `${element.style.transform} ${element.style.width} x ${element.style.height}`
  const places = new Map()
  for (const element of document.querySelectorAll('[data-frame]')) if (element.querySelector('iframe')) places.set(element, placeOf(element))
  const watching = new MutationObserver((records) => {
    for (const element of new Set(records.map((one) => one.target))) {
      if (!element.matches('[data-frame]') || !element.querySelector('iframe')) continue
      const was = places.get(element)
      const now = placeOf(element)
      places.set(element, now)
      if (was === undefined || was === now) continue
      /* In the microtask after the commit that moved it: what it is painted at, before any frame. */
      relocated.push({ what: `page ${element.getAttribute('data-frame')}`, from: was, to: now, seen: seen(element), at: samples.length, t: Math.round(performance.now()), phase: phase(), glide: gliding() })
    }
  })
  watching.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] })
  window.__sampling = true
  window.__stopSampling = () => {
    window.__sampling = false
    watching.disconnect()
    return { samples, relocated }
  }
  const tick = () => {
    if (!window.__sampling) return
    const rows = []
    for (const element of document.querySelectorAll('[data-module], [data-frame]')) {
      const box = element.getBoundingClientRect()
      const id = element.getAttribute('data-module') ?? element.getAttribute('data-frame')
      /* A glide's own animation on it (`canvas/useGlide.ts`), still running. */
      const animating = typeof element.getAnimations === 'function' && element.getAnimations().some((one) => one.playState === 'running' && one.effect?.getKeyframes?.().some((frame) => 'transform' in frame))
      rows.push({ what: `${element.hasAttribute('data-frame') ? 'page' : 'container'} ${id}`, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), seen: seen(element), animating })
    }
    samples.push({ t: Math.round(performance.now()), phase: phase(), glide: gliding(), rows })
    requestAnimationFrame(tick)
  }
  tick()
}

export const stopSampling = (page) => page.evaluate(() => window.__stopSampling())

/** The frame the incoming kehikko was first shown on, or -1: the first after preparing. */
export const shownAtIn = (samples) => samples.findIndex((s, i) => i > 0 && s.phase !== 'preparing' && samples.slice(0, i).some((p) => p.phase === 'preparing'))

const VISIBLE = 0.02

/** Every visible move after the incoming kehikko was shown, in words; null when it never was. */
export function movesAfterShown({ samples, relocated }) {
  const shownAt = shownAtIn(samples)
  if (shownAt < 0) return null
  const moves = []
  for (let i = shownAt + 1; i < samples.length; i += 1) {
    const before = new Map(samples[i - 1].rows.map((row) => [row.what, row]))
    /* The pages are handed over here, between these two frames: judged by `relocated` below. */
    const handOver = samples[i - 1].phase === 'leaving' && (samples[i].phase === 'arriving' || samples[i].phase === 'shown')
    /* A glide, or its last frame: moving in sight is what it is for. */
    if (samples[i].glide || samples[i - 1].glide) continue
    for (const row of samples[i].rows) {
      const was = before.get(row.what)
      if (!was || was.seen <= VISIBLE || row.seen <= VISIBLE) continue
      if (row.animating || was.animating) continue
      if (handOver && row.what.startsWith('page ') && relocated.some((one) => one.what === row.what && one.at === i)) continue
      if (was.x !== row.x || was.y !== row.y || was.w !== row.w || was.h !== row.h) {
        moves.push(`${row.what} ${was.x},${was.y} ${was.w}x${was.h} → ${row.x},${row.y} ${row.w}x${row.h}, ${samples[i].t - samples[shownAt].t} ms after (${samples[i - 1].phase} → ${samples[i].phase}, ${samples[i].t - samples[i - 1].t} ms between the frames, seen ${was.seen.toFixed(2)} → ${row.seen.toFixed(2)})`)
      }
    }
  }
  for (const one of relocated) {
    if (one.at > shownAt && one.seen > VISIBLE && !one.glide) moves.push(`${one.what} put from ${one.from} to ${one.to} while seen at ${one.seen.toFixed(2)} (${one.phase})`)
  }
  return moves
}

/** What `movesAfterShown` answered, for a check's line; after a move, the frames of the first page too. */
export function movesSaid(moves, { samples, relocated }) {
  if (moves === null) return 'never shown'
  if (!moves.length) return '0'
  const from = Math.max(0, samples.findIndex((one) => one.phase === 'preparing') - 1)
  const at = samples[from]?.t ?? 0
  const line = samples
    .slice(from, from + 60)
    .map((one, i) => {
      const row = one.rows.find((each) => each.what.startsWith('page '))
      return `${i + from}:+${one.t - at} ${one.phase} ${row ? `${row.x},${row.y} ${row.w}x${row.h} @${row.seen.toFixed(2)}` : 'no page'}`
    })
  return `${moves.join('; ')}\n      frames: ${line.join(' | ')}\n      put: ${relocated.map((one) => `${one.what} before frame ${one.at} +${one.t - at} @${one.seen.toFixed(2)} ${one.phase}`).join(' | ')}`
}
