/*
 * What a switch looks like, frame by frame: a kehikko switch, a space switch
 * and a project switch, in WebKit and Chromium, light and dark — recorded,
 * cut at fixed times after the press, and measured for a dark flash. And the
 * pages at twice the device pixel ratio, at rest, before and after a switch.
 *
 *     node dev/switch-frames.drive.mjs [out dir]     # default /tmp/kehikko-switch-frames
 *
 * The video needs `ffmpeg` and ImageMagick's `magick` on the PATH; without them only the page's own
 * reading of each frame is made (below). A gate since Jalez/kehikko#1120's drives: CI's `drives (switch-frames)`
 * (`dev/ci/drives.mjs`) runs it and holds it to the line it says only when every check held.
 *
 * ## How a frame is put at a time
 *
 * Each browser records a video of the whole run. Just before each press a
 * small magenta square is drawn in the bottom-left corner of the window, and
 * a listener the page installs turns it green on the pointer-down of the
 * press itself — so the first video frame with a green square is the press,
 * to the frame, whatever the recording's own clock says. The video is
 * resampled to 50 frames a second and cut at +0, +60, +120, +200 and +400 ms.
 *
 * ## The dark flash
 *
 * For every frame from the press to +400 ms, the mean brightness of the
 * canvas (everything under the bar). A dip below both the frame before the
 * press and the frame at rest after it, by more than `DIP` (of 1) or to
 * less than `DARKER` of the darker of the two, is a flash: reported, and the
 * exit status is 1. Measured on a dark canvas before the underlay
 * (`canvas/Underlay.tsx`): 0.045 → 0.005 → 0.044, a black frame in every
 * switch; with it, 0.045 → 0.040 → 0.044.
 *
 * ## Pages where their containers are
 *
 * From each press for a second, on every painted frame: once the switch is shown (`data-switch`), every
 * page that can be seen must be where its container's body is — a page drawn at its old place, or a frame
 * late to its new one, in full sight, is a problem. Measured against the same page at rest before the
 * press, so the drive's own idea of "where" cancels out.
 *
 * `SWITCH=instant` drives it with Settings › Appearance › "Switch instantly" on (`INSTANT`,
 * `host/switching.ts`).
 *
 * ## Sharpness
 *
 * At a device pixel ratio of 2: Alpha's page as drawn at rest on the first
 * load, and again after switching to another kehikko and back. The two must
 * be the same pixels — a page left drawn from a blurred or lower-resolution
 * raster after a switch is not.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { HERE, hereName, PROJECT_MENU } from './bar-controls.mjs'
import { bootHost, scratch, stop } from './scratch-host.mjs'

const OUT = process.argv[2] ?? process.env.OUT ?? '/tmp/kehikko-switch-frames'
const INSTANT = process.env.SWITCH === 'instant'
/* How covered a place where a page stands before and after must stay on every frame (of 1). */
const COVERED = Number(process.env.COVERED ?? 0.9)
const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const SCHEMES = (process.env.SCHEMES ?? 'light,dark').split(',').filter(Boolean)
const DIP = Number(process.env.DIP ?? 0.06)
const DARKER = Number(process.env.DARKER ?? 0.6)
const VIEW = { width: 1400, height: 900 }
const BAR = 40
const AT_MS = [0, 60, 120, 200, 400]

const pw = await import('playwright-core')
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const problems = []
/* The video's frames need ffmpeg and ImageMagick; without them (bee) only the page's own reading is made. */
const has = (cmd) => {
  try {
    execFileSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const VIDEO = has('ffmpeg') && has('magick')
const report = []

async function ready(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  for (let tries = 0; tries < 6 && (await page.locator('[role="dialog"]').count()); tries += 1) {
    const myself = page.locator('[role="dialog"] button', { hasText: 'do it myself' })
    if (await myself.count()) await myself.first().click()
    else await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
  }
  await page.waitForFunction(() => document.querySelectorAll('[data-frame]').length >= 3, null, { timeout: 30000 })
  /* And the first load's pages shown, not still under their loading covers: what the first switch is read against. */
  await page
    .waitForFunction(() => {
      const opaque = (element) => {
        let alpha = 1
        for (let at = element; at && at !== document.documentElement; at = at.parentElement) alpha *= Number(getComputedStyle(at).opacity)
        return alpha
      }
      return [...document.querySelectorAll('[data-frame]')].filter((one) => one.querySelector('iframe') && opaque(one) > 0.95).length >= 3
    }, null, { timeout: 30000, polling: 100 })
    .catch(() => problems.push('the first load: its pages were not all shown within 30 s'))
  await page.waitForTimeout(1500)
}

async function pressAt(page, locator) {
  await locator.waitFor({ state: 'visible' })
  const box = await locator.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/*
 * Every painted frame from the press until the switch has been shown for 300 ms (4 s at most), read in the page itself (no video, so on any machine and in
 * every engine):
 *
 *   - once the switch is shown (`data-switch`), the largest distance in pixels between a page that can be seen
 *     and its container's body: a page drawn at its old place, or a frame late to its new one, in full sight;
 *   - on every frame, how covered the places are where a page was before the press and is after it: the pages
 *     and the underlay's panels (`canvas/Underlay.tsx`) over each such point, by their opacity as drawn on that
 *     frame (a transition's or an animation's current value). Below 1 is canvas showing through where a page
 *     stands before and after: the black frame of a dark theme, a flash. A frame where a page is gliding to its
 *     new place (a running animation on it, `host/glide.ts`) is motion and is not read for this.
 *
 * A layer's opacity is its own times every ancestor's. Kept on `window.__atPlace` for the drive to read.
 */
const AT_PLACE = () => {
  const opaque = (element) => {
    let alpha = 1
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) alpha *= Number(getComputedStyle(at).opacity)
    return alpha
  }
  const pages = () => [...document.querySelectorAll('[data-frame]')].filter((one) => one.tagName !== 'BUTTON' && one.querySelector('iframe'))
  const box = (r) => [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10)
  /* What is drawn on a frame where a page is off its container: enough to say why, from CI's log alone. */
  const animations = (element) =>
    (element?.getAnimations?.() ?? []).map((a) => ({ state: a.playState, pending: a.pending, time: a.currentTime === null ? null : Math.round(Number(a.currentTime)), props: (a.effect?.getKeyframes?.() ?? []).flatMap((k) => Object.keys(k).filter((key) => !['offset', 'easing', 'composite', 'computedOffset'].includes(key))).filter((key, i, all) => all.indexOf(key) === i).join(',') }))
  const why = (frame, body, at, phase) => {
    const item = body.closest('.react-grid-item')
    return { at, phase, page: box(frame.getBoundingClientRect()), body: box(body.getBoundingClientRect()), pageTransform: getComputedStyle(frame).transform, pageStyle: frame.style.transform, pageAnimations: animations(frame), item: item ? box(item.getBoundingClientRect()) : null, itemTransform: item?.style.transform ?? null, itemAnimations: animations(item) }
  }
  const worst = (at = null, phase = null) => {
    let far = 0
    let page = null
    let detail = null
    for (const frame of pages()) {
      const id = frame.getAttribute('data-frame')
      const body = document.querySelector(`[data-body="${CSS.escape(id)}"]`)
      if (!body || opaque(frame) < 0.05) continue
      const a = frame.getBoundingClientRect()
      const b = body.getBoundingClientRect()
      if (a.width === 0 || b.width === 0) continue
      const d = Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.width - b.width), Math.abs(a.height - b.height))
      if (d > far) [far, page, detail] = [d, id, d > 2 && at !== null ? { id, ...why(frame, body, at, phase) } : null]
    }
    return { far, page, detail }
  }
  /* What covers the canvas on this frame: each page and underlay panel, where it is and how opaque. */
  const layers = () => {
    const out = []
    for (const one of [...pages(), ...document.querySelectorAll('[data-underlay] > div > div')]) {
      const box = one.getBoundingClientRect()
      const alpha = opaque(one)
      if (box.width > 0 && alpha > 0) out.push({ x: box.left, y: box.top, w: box.width, h: box.height, alpha })
    }
    return out
  }
  const seenPages = () => pages().filter((one) => opaque(one) > 0.95).map((one) => one.getBoundingClientRect())
  const rest = worst()
  const before = seenPages()
  const seen = { rest: rest.far, worst: 0, page: null, frames: 0, shownFrames: 0, offFrames: [], errors: 0, moving: 0, covered: 1, coveredAt: null, phases: [] }
  window.__atPlace = seen
  const taken = []
  let begun = 0
  const frame = () => {
    try {
      const phase = document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown'
      const at = Math.round(performance.now() - begun)
      if (seen.phases.at(-1)?.phase !== phase) seen.phases.push({ phase, at })
      seen.frames += 1
      /* A page gliding to its new place (`host/glide.ts`) is motion, not a flash: its frames are not read for cover. */
      const moving = pages().some((one) => one.getAnimations?.().some((a) => a.playState === 'running'))
      if (moving) seen.moving += 1
      else taken.push({ at, layers: layers() })
      if (phase === 'shown') {
        const now = worst(at, phase)
        seen.shownFrames += 1
        if (now.detail && seen.offFrames.length < 8) seen.offFrames.push(now.detail)
        if (now.far > seen.worst) [seen.worst, seen.page] = [now.far, now.page]
      }
    } catch {
      seen.errors += 1
    }
    /* Until the switch has been shown for 300 ms after it began, or 4 s. */
    const began = seen.phases.find((p) => p.phase !== 'shown')
    const ended = began && seen.phases.at(-1).phase === 'shown' && performance.now() - begun - seen.phases.at(-1).at > 300
    if (!ended && performance.now() - begun < 4000) requestAnimationFrame(frame)
    else finish()
  }
  /* The points: a grid every 24 px over the window, each inside a page seen before the press and one seen after it. */
  const finish = () => {
    const after = seenPages()
    const inside = (p, r) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom
    const points = []
    for (let x = 12; x < innerWidth; x += 24) for (let y = 12; y < innerHeight; y += 24) {
      const p = { x, y }
      if (before.some((r) => inside(p, r)) && after.some((r) => inside(p, r))) points.push(p)
    }
    for (const { at, layers: drawn } of taken) {
      for (const p of points) {
        let through = 1
        for (const l of drawn) if (p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h) through *= 1 - l.alpha
        const covered = 1 - through
        if (covered < seen.covered) [seen.covered, seen.coveredAt] = [covered, at]
      }
    }
    seen.points = points.length
    seen.before = before.map((r) => [r.left, r.top, r.width, r.height].map(Math.round))
    seen.after = after.map((r) => [r.left, r.top, r.width, r.height].map(Math.round))
    seen.done = true
  }
  window.addEventListener('pointerdown', () => {
    begun = performance.now()
    requestAnimationFrame(frame)
  }, { capture: true, once: true })
}

/* The marker: magenta until the press's own pointer-down, green from it. */
const MARK = () => {
  let mark = document.getElementById('__press-mark')
  if (!mark) {
    mark = document.createElement('div')
    mark.id = '__press-mark'
    Object.assign(mark.style, { position: 'fixed', left: '0', bottom: '0', width: '16px', height: '16px', zIndex: '2147483647', pointerEvents: 'none' })
    document.body.append(mark)
  }
  mark.style.background = '#ff00ff'
  window.addEventListener('pointerdown', () => (mark.style.background = '#00ff00'), { capture: true, once: true })
}

const placing = []

async function switches(page) {
  const done = []
  placing.length = 0
  const one = async (what, open, item, then = async () => {}) => {
    await pressAt(page, open)
    await then()
    await item.waitFor({ state: 'visible' })
    await page.waitForTimeout(500)
    await page.evaluate(MARK)
    await page.evaluate(AT_PLACE)
    await page.waitForTimeout(300)
    await pressAt(page, item)
    await page.waitForFunction(() => window.__atPlace?.done, null, { timeout: 10000 }).catch(() => {})
    const placed = await page.evaluate(() => window.__atPlace)
    placing.push({ what, ...placed })
    done.push(what)
  }
  await one('kehikko', page.locator('button[aria-label="switch kehikko"]'), page.locator('[role="menuitem"]', { hasText: 'Tall' }).first())
  /* A space switch, from the space picker that where you are opens (`bar-controls.mjs`), at its top level. */
  const [slug, title] = (await hereName(page)).includes('Results') ? ['methods', 'Methods'] : ['results', 'Results']
  const up = async () => {
    await page.waitForSelector('[data-space-picker]')
    const top = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
    if (await top.count()) await top.click()
  }
  await one('space', page.locator(HERE), page.locator(`[data-space-picker] [data-space-row="${slug}"] button`, { hasText: title }).first(), up)
  await one('project', page.locator(PROJECT_MENU).first(), page.locator('[role="menuitem"]', { hasText: 'project-b' }).first())
  /* And back where it started, for the next browser. */
  await pressAt(page, page.locator(PROJECT_MENU).first())
  await pressAt(page, page.locator('[role="menuitem"]', { hasText: 'project-a' }).first())
  await page.waitForTimeout(800)
  /* And the kehikko switch the other way, read like the first: every page glides back, the one that moves farthest
     (Gamma, across the canvas) included. */
  await one('kehikko back', page.locator('button[aria-label="switch kehikko"]'), page.locator('[role="menuitem"]', { hasText: 'Wide' }).first())
  await page.waitForTimeout(800)
  return done
}

const pixel = (file, x, y) => run('magick', [file, '-format', `%[pixel:p{${x},${y}}]`, 'info:'])
const brightness = (file) => Number(run('magick', [file, '-crop', `${VIEW.width}x${VIEW.height - BAR - 20}+0+${BAR}`, '-colorspace', 'Gray', '-format', '%[fx:mean]', 'info:']))

function cut(video, label, names) {
  const dir = join(OUT, `${label}-frames`)
  mkdirSync(dir, { recursive: true })
  run('ffmpeg', ['-loglevel', 'error', '-i', video, '-vf', 'fps=50', join(dir, '%05d.png')])
  const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort().map((f) => join(dir, f))
  /* Each press: the first green frame after a magenta one. Colours in a
     compressed video are near, not exact, so "green" and "magenta" are read loosely. */
  const near = (file, want) => {
    const [r, g, b] = (pixel(file, 6, VIEW.height - 6).match(/[\d.]+/g) ?? []).map(Number)
    if (r === undefined) return false
    const scale = pixel(file, 6, VIEW.height - 6).includes('%') ? 2.55 : 1
    const [R, G, B] = [r * scale, g * scale, b * scale]
    return want === 'green' ? G > 180 && G - R > 80 && G - B > 80 : R > 160 && B > 160 && R - G > 80
  }
  const presses = []
  let armed = false
  for (let i = 0; i < files.length; i += 1) {
    if (near(files[i], 'magenta')) armed = true
    else if (armed && near(files[i], 'green')) {
      presses.push(i)
      armed = false
    }
  }
  const rows = []
  presses.forEach((at, n) => {
    const what = names[n] ?? `switch ${n + 1}`
    const picked = AT_MS.map((ms) => files[Math.min(files.length - 1, at + Math.round(ms / 20))])
    const series = []
    for (let i = Math.max(0, at - 1); i <= Math.min(files.length - 1, at + 20); i += 1) series.push(brightness(files[i]))
    const before = series[0]
    const after = series.at(-1)
    const low = Math.min(...series)
    const high = Math.max(...series)
    const dip = Math.min(before, after) - low
    /* Absolute for a light canvas, relative for a dark one: 0.045 to 0.005 is
       a small number and a black frame. */
    const flash = dip > DIP || low < Math.min(before, after) * DARKER
    const sheet = join(OUT, `${label}-${what}.png`)
    run('magick', [
      'montage',
      ...picked.flatMap((file, k) => ['-label', `+${AT_MS[k]} ms`, file]),
      '-tile', `${picked.length}x1`, '-geometry', '560x360+4+4', '-pointsize', '20', '-title', `${label}: ${what} switch`, sheet,
    ])
    rows.push({ label, switch: what, sheet, before: +before.toFixed(3), lowest: +low.toFixed(3), highest: +high.toFixed(3), after: +after.toFixed(3), flash })
    if (flash) problems.push(`${label} ${what}: the canvas dipped to ${low.toFixed(3)} between ${before.toFixed(3)} and ${after.toFixed(3)}`)
  })
  if (presses.length !== names.length) problems.push(`${label}: found ${presses.length} presses in the video, expected ${names.length}`)
  rmSync(dir, { recursive: true, force: true })
  return rows
}

async function sharpness(kind, browserType, url) {
  const browser = await browserType.launch()
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2, colorScheme: 'light' })
  await context.addCookies([scratch.cookie, { name: 'kehikko.theme', value: 'light', url }])
  const page = await context.newPage()
  await ready(page, url)
  const holder = page.locator('[data-frame="kehikot.alpha"]')
  const shot = async (name) => {
    await page.mouse.move(VIEW.width - 2, VIEW.height - 2)
    await page.waitForTimeout(400)
    const box = await holder.boundingBox()
    const file = join(OUT, `${kind}-dpr2-${name}.png`)
    await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: Math.min(box.width, 520), height: Math.min(box.height, 260) } })
    return file
  }
  const before = await shot('at-rest')
  await pressAt(page, page.locator('button[aria-label="switch kehikko"]'))
  await pressAt(page, page.locator('[role="menuitem"]', { hasText: 'Tall' }).first())
  await page.waitForTimeout(900)
  await pressAt(page, page.locator('button[aria-label="switch kehikko"]'))
  await pressAt(page, page.locator('[role="menuitem"]', { hasText: 'Wide' }).first())
  await page.waitForTimeout(900)
  const after = await shot('after-a-switch')
  let differ = 0
  try {
    run('magick', ['compare', '-metric', 'AE', before, after, 'null:'])
  } catch (error) {
    differ = Number(String(error.stderr ?? '').trim().split(/\s/)[0]) || -1
  }
  const ratio = await page.evaluate(() => window.devicePixelRatio)
  const sheet = join(OUT, `${kind}-dpr2.png`)
  run('magick', ['montage', '-label', 'at rest, first load', before, '-label', 'at rest, after a switch and back', after, '-tile', '2x1', '-geometry', '+6+6', '-pointsize', '22', '-title', `${kind}, device pixel ratio ${ratio}`, sheet])
  report.push({ label: `${kind} dpr2`, devicePixelRatio: ratio, differingPixels: differ, sheet })
  if (differ !== 0) problems.push(`${kind}: at a device pixel ratio of 2, Alpha's page after a switch differs from before it in ${differ} pixels`)
  await browser.close()
}

try {
  const url = await bootHost('kehikko-switch-frames')
  if (INSTANT) {
    const response = await fetch(`http://127.0.0.1:${scratch.api}/host/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
      body: JSON.stringify({ appearance: { instantSwitch: true } }),
    })
    if (!response.ok) throw new Error(`Switch instantly: ${response.status} ${await response.text()}`)
  }
  for (const kind of BROWSERS) {
    for (const scheme of SCHEMES) {
      const label = `${kind}-${scheme}`
      const browser = await pw[kind].launch()
      const context = await browser.newContext({ viewport: VIEW, colorScheme: scheme, recordVideo: { dir: join(OUT, 'video'), size: VIEW } })
      /* The host's own theme is its cookie (`host/theme.ts`), dark when unset. */
      await context.addCookies([scratch.cookie, { name: 'kehikko.theme', value: scheme, url }])
      const page = await context.newPage()
      await ready(page, url)
      const names = await switches(page)
      for (const one of placing) {
        const off = one.worst - one.rest > 2
        const bare = one.covered < COVERED
        const phases = one.phases.map((p) => `${p.phase} +${p.at}`).join(', ')
        report.push({ label, switch: one.what, pagesAtPlace: !off, worstPx: Math.round(one.worst), restPx: Math.round(one.rest), page: one.page, frames: one.frames, shownFrames: one.shownFrames, covered: +one.covered.toFixed(3), coveredAt: one.coveredAt, points: one.points, phases: one.phases, offFrames: one.offFrames, errors: one.errors })
        console.log(`${off ? 'MOVED' : 'ok   '} ${label} ${one.what}: pages at their containers once shown — worst ${Math.round(one.worst)} px (at rest ${Math.round(one.rest)} px) over ${one.shownFrames} of ${one.frames} frames${off ? `, ${one.page}` : ''}`)
        console.log(`${bare ? 'FLASH' : 'ok   '} ${label} ${one.what}: where a page stands before and after, covered at least ${one.covered.toFixed(3)}${one.coveredAt === null ? '' : ` (at +${one.coveredAt} ms)`} over ${one.points} places${one.moving ? ` (${one.moving} frames gliding not read)` : ''}; ${phases}; pages seen before ${JSON.stringify(one.before)}, after ${JSON.stringify(one.after)}`)
        if (off) problems.push(`${label} ${one.what}: once shown, ${one.page} was drawn ${Math.round(one.worst)} px from its container (at rest ${Math.round(one.rest)} px)`)
        /* Each frame a page was off its container (the first 8): where the page and its body were, and what was animating them. */
        for (const frame of one.offFrames ?? []) console.log(`      off ${JSON.stringify(frame)}`)
        if (bare) problems.push(`${label} ${one.what}: the canvas showed through where a page stands, covered ${one.covered.toFixed(3)} at +${one.coveredAt} ms`)
        if (one.shownFrames === 0 || one.points === 0) problems.push(`${label} ${one.what}: nothing was read (${one.shownFrames} frames shown, ${one.points} places)`)
        if (one.errors) problems.push(`${label} ${one.what}: the reading threw on ${one.errors} frames`)
      }
      const video = await page.video().path()
      await context.close()
      await browser.close()
      if (!VIDEO) continue
      const rows = cut(video, label, names)
      report.push(...rows)
      for (const row of rows) console.log(`${row.flash ? 'FLASH' : 'ok   '} ${label} ${row.switch}: canvas ${row.before} → lowest ${row.lowest} → ${row.after}  ${row.sheet}`)
    }
    if (VIDEO) await sharpness(kind, pw[kind], url)
    else console.log(`-     ${kind}: no ffmpeg or magick here — the video's frames and the sharpness are not read; the page's own reading above is`)
    console.log(`${problems.some((p) => p.startsWith(kind + ':')) ? 'FAIL' : 'ok  '} ${kind} dpr2: ${JSON.stringify(report.at(-1))}`)
  }
} catch (error) {
  problems.push(`the drive itself failed: ${error.stack ?? error}`)
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ report, problems }, null, 2))
stop()
if (problems.length) console.log(`\n${problems.join('\n')}`)
console.log(`\nframes in ${OUT}`)
/* Said only when every check held: what `dev/ci/drives.mjs` holds a run to. */
if (!problems.length) console.log('every switch held its pages and its canvas')
process.exit(problems.length ? 1 : 0)
