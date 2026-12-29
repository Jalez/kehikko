/*
 * Does a module's page take a person's clicks, typing and scrolling? In
 * WebKit — the app's own engine, the desktop shell is a WKWebView — and in
 * Chromium, with a REAL pointer and keyboard.
 *
 *     node dev/pages-take-input.drive.mjs            # boots its own scratch host
 *     BROWSERS=webkit node dev/pages-take-input.drive.mjs
 *
 * `test/pages-take-input.test.ts` runs it on bee (`dev/bee-browser-tests.sh`;
 * browsers never start on the Mac). Exits 0 when every check passes.
 *
 * ## Why it exists
 *
 * 0.1.54 and 0.1.55 shipped a canvas where no module page took a click: the
 * calm switch wrapped the grid in a full-canvas element stacked above the
 * pages and left it a pointer target. Container headers worked, so did every
 * test, because no test pressed INSIDE a page the way a hand does. A
 * `locator.click()` or a dispatched event goes to the element it names, not
 * to whatever is on top at that point, and so cannot see a layer in the way.
 *
 * So everything here is real input, at coordinates: `page.mouse` clicks at
 * where the page's field and button are drawn, `page.keyboard` typing,
 * `page.mouse.wheel` over its list. Before the first click, the host's
 * `document.elementFromPoint` at that spot must be the page's own iframe — a
 * layer in the way is named, rather than only seen as a click that went
 * nowhere.
 *
 * ## What is checked, on every page shown
 *
 *   after the first load · after a kehikko switch · after an epic switch ·
 *   after a header menu press · after a project switch · after a resize ·
 *   after a fold and an unfold, in light; and after the load, a kehikko and
 *   an epic switch in dark. Each in every browser in `BROWSERS` (default
 *   `webkit,chromium`).
 *
 * And during every switch, on every painted frame (`WATCH`): the pointer at
 * the middle of a page never lands on the still copy of the chrome being
 * left, it lands on the page itself once the pages are released, the copy is
 * gone from the DOM once the switch is shown, and nothing on the canvas keeps
 * a `filter` or a `will-change` at rest. An epic switch tells every page its
 * new epic within the cap (300 ms), counted from when the page could first act
 * at it, plus one drawing of the page (as long as the one that began the switch)
 * and what a message takes: one rule on every machine.
 *
 * ## The scratch host
 *
 * Its own, from `dev/scratch-host.mjs`: nothing of the person's machine is
 * read or written, and every process it starts is stopped by its pid.
 *
 * Playwright is `playwright-core`, a dev dependency with no browsers in it.
 * The browsers are Playwright's own shared cache; if they are missing this
 * says the one command that installs them.
 */
import { HERE, PROJECT_MENU, hereName } from './bar-controls.mjs'
import { appearance, bootHost, drawnIn, lookedAt, scratch, stop } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)

const pw = await import('playwright-core')

/* ------------------------------------------------------------------ checks */

const failures = []
/* What the driver was doing, so a page that throws says during what. */
let doing = 'loading'
const say = (line) => console.log(line)

/*
 * Waiting, in this file, is on the condition and never on the clock. A step has
 * a generous ceiling (`CEILING`) so a machine running a whole test suite
 * beside it is given time, and the assertion after the wait is the same one
 * there would be without it: a wait that runs out fails with what it was
 * waiting for, it is never retried and nothing is skipped.
 */
const CEILING = 20_000

/** Two painted frames: whatever the page was about to lay out has been. */
const painted = (where) => where.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))

/**
 * Where a thing is drawn once it has stopped moving: the same box on two
 * readings a painted frame apart. A switch, a fold or a resize animates, and a
 * pointer sent to where a box WAS on a slow machine lands beside it.
 */
async function steadyBox(page, locator) {
  const deadline = Date.now() + CEILING
  let last = null
  for (;;) {
    const box = await locator.boundingBox()
    if (box && last && ['x', 'y', 'width', 'height'].every((key) => Math.abs(box[key] - last[key]) < 0.5)) return box
    last = box
    if (Date.now() > deadline) return box
    await painted(page)
  }
}

/**
 * Until `test` holds in a module's page, read from here a painted host frame apart; false at the
 * ceiling. Not the page's own `waitForFunction`: that polls on the frame's own animation frames
 * or timers, and WebKit holds those back in a cross-origin frame — a scroll that happened in
 * 30 ms was seen 8.6 s later, a told epic a second late. The host page's frames are not held back.
 */
async function inPage(page, frame, test, arg) {
  const deadline = Date.now() + CEILING
  for (;;) {
    if (await frame.evaluate(test, arg).catch(() => false)) return true
    if (Date.now() > deadline) return false
    await painted(page)
  }
}

/** Click the middle of a box with the real pointer. */
async function press(page, box) {
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** Press an element of the HOST page where it is drawn: the pointer goes wherever it lands. */
async function pressHost(page, locator) {
  await locator.waitFor({ state: 'visible', timeout: CEILING })
  const box = await steadyBox(page, locator)
  if (!box) throw new Error(`nothing drawn for ${locator}`)
  await press(page, box)
}

/** Hover over a thing; resolves once it is the thing under the pointer, as far as the page can say. */
async function pointAt(page, locator) {
  await locator.waitFor({ state: 'visible', timeout: CEILING })
  const box = await steadyBox(page, locator)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await painted(page)
}

/**
 * Every module page shown now: its frame, and its module's id. Matched by
 * address — each stand-in answers on its own origin — and not with
 * `frame.frameElement()`, which in WebKit reaches into the cross-origin
 * frame from the host and makes the host log a SecurityError of its own.
 */
async function shownPages(page) {
  const drawn = await page.evaluate(() =>
    [...document.querySelectorAll('[data-frame]')]
      .filter((holder) => {
        const box = holder.getBoundingClientRect()
        return getComputedStyle(holder).opacity !== '0' && box.width > 40 && box.height > 40
      })
      .map((holder) => ({ id: holder.getAttribute('data-frame'), src: holder.querySelector('iframe')?.src ?? '' })),
  )
  const shown = []
  for (const { id, src } of drawn) {
    const frame = page.frames().find((one) => one !== page.mainFrame() && src && new URL(one.url() || 'about:blank').origin === new URL(src).origin)
    if (frame) shown.push({ id, frame })
  }
  return shown.sort((x, y) => x.id.localeCompare(y.id))
}

/* A host without the calm switch (before 0.1.54) has no `data-switch`: shown at once. */
const SHOWN = () => (document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown') === 'shown'

/**
 * The pages shown now, once there are `expected` of them and each has been
 * greeted and drawn its field (the stand-in says `greeted` when the host's
 * greeting arrived). Fewer, at the ceiling, is what is reported: the caller
 * compares.
 */
async function settle(page, expected = 0) {
  /* Shown, and taking input: the switch's own word for it, with its ceiling. */
  await page.waitForFunction(SHOWN, null, { timeout: CEILING })
  const deadline = Date.now() + CEILING
  for (;;) {
    const pages = await shownPages(page)
    let ready = pages.length >= expected
    for (const { frame } of pages) {
      const here = await frame.evaluate(() => document.getElementById('greeted')?.textContent === 'greeted' && !!document.getElementById('field')).catch(() => false)
      if (!here) ready = false
    }
    if (ready || Date.now() > deadline) break
    await painted(page)
  }
  await painted(page)
}

/** Click, type and scroll in every page shown, as a hand would. */
async function everyPageTakesInput(page, label, expected) {
  await settle(page, expected)
  const pages = await shownPages(page)
  const lines = []
  if (pages.length < expected) lines.push(`FAIL only ${pages.length} of ${expected} pages shown`)
  for (const { id, frame } of pages) {
    const problems = []
    const field = frame.locator('#field')
    await field.waitFor({ state: 'visible', timeout: CEILING }).catch(() => {})
    const fieldBox = await steadyBox(page, field)
    if (!fieldBox) {
      lines.push(`FAIL ${id}: its field is not drawn`)
      continue
    }
    /* The spot the pointer will press: what is on top there, in the host? */
    const x = fieldBox.x + 8
    const y = fieldBox.y + fieldBox.height / 2
    doing = `reading what is on top of ${id}`
    const onTop = await page.evaluate(
      ([x, y, id]) => {
        const hit = document.elementFromPoint(x, y)
        if (!hit) return 'nothing'
        if (hit.tagName === 'IFRAME' && hit.closest('[data-frame]')?.getAttribute('data-frame') === id) return null
        const classes = typeof hit.className === 'string' ? hit.className.trim().split(/\s+/).slice(0, 6).join('.') : ''
        return `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ''}${classes ? `.${classes}` : ''}`
      },
      [x, y, id],
    )
    if (onTop) problems.push(`the host has ${onTop} on top of it`)
    /* Typing: into an emptied field, so the word is all of it. */
    doing = `emptying ${id}'s field`
    await field.evaluate((input) => (input.value = ''))
    doing = `clicking ${id}'s field`
    await page.mouse.click(x, y)
    doing = `typing in ${id}`
    const word = `w${Math.random().toString(36).slice(2, 7)}`
    await page.keyboard.type(word)
    /* The word is in the field once the page has handled the keys: wait for it, then judge what is there. */
    await inPage(page, frame, ([word]) => document.getElementById('field').value === word, [word])
    const typed = await field.inputValue()
    if (typed !== word) {
      const focus = await frame.evaluate(() => `${document.hasFocus()} ${document.activeElement?.tagName}`)
      const hostFocus = await page.evaluate(() => `${document.hasFocus()} ${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? ''}`)
      problems.push(`typed "${word}", the field holds "${typed}" (page focus: ${focus}; host focus: ${hostFocus})`)
    }
    /* A button. */
    doing = `pressing ${id}'s button`
    const count = frame.locator('#pressed')
    const before = Number(await count.innerText())
    await press(page, await steadyBox(page, frame.locator('#press')))
    await inPage(page, frame, ([before]) => Number(document.getElementById('pressed').textContent) !== before, [before])
    const after = Number(await count.innerText())
    if (after !== before + 1) problems.push(`button pressed, its count went ${before} → ${after}`)
    /* The wheel, over its list. */
    doing = `scrolling ${id}'s list`
    const list = frame.locator('#list')
    await list.evaluate((element) => (element.scrollTop = 0))
    const listBox = await steadyBox(page, list)
    await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2)
    await page.mouse.wheel(0, 120)
    await inPage(page, frame, () => document.getElementById('list').scrollTop > 0, null)
    const scrolled = await list.evaluate((element) => element.scrollTop)
    if (!(scrolled > 0)) problems.push('the wheel over its list scrolled nothing')
    lines.push(problems.length ? `FAIL ${id}: ${problems.join('; ')}` : `ok   ${id}`)
    doing = 'between checks'
  }
  say(`  ${label}`)
  for (const line of lines) say(`    ${line}`)
  for (const line of lines) if (line.startsWith('FAIL')) failures.push(`${label}: ${line.slice(5)}`)
}

/*
 * The hand-over, watched on every painted frame from the press until the
 * switch is shown: at the middle of every page drawn, what does the host have
 * on top? Never anything inside the still copy of the chrome being left
 * (`data-outgoing`); and once the incoming pages are released (`arriving`,
 * `shown`), the page's own iframe. After `shown` the copy is gone from the
 * DOM, and no layer of the canvas keeps a filter or a `will-change`.
 */
const WATCH = () => {
  const seen = { frames: 0, intoCopy: [], notThePage: [], phases: [] }
  window.__handover = seen
  const tick = () => {
    const surface = document.querySelector('[data-switch]')
    const phase = surface?.getAttribute('data-switch') ?? 'shown'
    if (seen.phases.at(-1) !== phase) seen.phases.push(phase)
    seen.frames += 1
    for (const holder of document.querySelectorAll('[data-frame]')) {
      if (getComputedStyle(holder).opacity === '0') continue
      const box = holder.getBoundingClientRect()
      if (box.width < 40 || box.height < 40) continue
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      const hit = document.elementFromPoint(x, y)
      const id = holder.getAttribute('data-frame')
      if (hit?.closest('[data-outgoing]')) seen.intoCopy.push(`${phase} ${id}`)
      /* Released: arriving, or shown AFTER the switch began — the frames before the press are the menu the
         drive opened to press it, drawn over a page on purpose. */
      const released = phase === 'arriving' || (phase === 'shown' && seen.phases.length > 1)
      /* A glide (`host/glide.ts`) moves the pages on both kehikot across one another: mid-way, another page on top is the glide, not a page that does not take the pointer. */
      const crossing = phase === 'arriving' && document.querySelector('[data-glide]') && hit?.tagName === 'IFRAME' && hit.closest('[data-frame]') !== holder
      if (released && !crossing && !holder.hasAttribute('inert') && hit !== holder.querySelector('iframe')) {
        const menu = hit?.closest('[role="menu"], [data-menu-content]')
        seen.notThePage.push(`${phase} ${id}: ${hit ? hit.tagName.toLowerCase() + '.' + String(hit.className).split(' ').slice(0, 4).join('.') : 'nothing'}${menu ? ` (in a menu, ${menu.getAttribute('data-state') ?? 'no state'}, frame ${seen.frames})` : ''}`)
      }
    }
    if (phase === 'shown' && seen.phases.length > 1) {
      seen.copyLeft = document.querySelectorAll('[data-outgoing]').length
      seen.filtered = [...document.querySelectorAll('main [data-switch], main [data-frame], main *')]
        .filter((element) => {
          const style = getComputedStyle(element)
          return (style.filter !== 'none' || style.willChange !== 'auto') && !element.closest('[data-frame] iframe')
        })
        .slice(0, 5)
        .map((element) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ').slice(0, 3).join('.')}: ${getComputedStyle(element).filter} / ${getComputedStyle(element).willChange}`)
      seen.done = true
      return
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

async function watched(page, label, act) {
  await page.evaluate(WATCH)
  await act()
  await page.waitForFunction(() => window.__handover?.done, null, { timeout: CEILING }).catch(() => {})
  const seen = await page.evaluate(() => window.__handover)
  const problems = []
  if (!seen.done) problems.push(`never shown (phases ${seen.phases.join(' → ')})`)
  if (seen.intoCopy.length) problems.push(`the still copy was on top of a page: ${[...new Set(seen.intoCopy)].slice(0, 3).join(', ')}`)
  if (seen.notThePage.length) problems.push(`a released page was not what the pointer would hit: ${[...new Set(seen.notThePage)].slice(0, 3).join(', ')}`)
  if (seen.copyLeft) problems.push(`the still copy was left in the DOM (${seen.copyLeft})`)
  if (seen.filtered?.length) problems.push(`a filter or will-change left at rest: ${seen.filtered.join('; ')}`)
  say(`  ${label}: the hand-over, ${seen.frames} frames, ${seen.phases.join(' → ')}`)
  say(`    ${problems.length ? 'FAIL' : 'ok  '} ${problems.length ? problems.join('; ') : 'never the copy, the pages when released, nothing left at rest'}`)
  for (const problem of problems) failures.push(`${label}, the hand-over: ${problem}`)
}

/**
 * An open menu is ready to be used once it has taken the keyboard (Radix
 * focuses its content as it mounts, after the rows are drawn). A person clicks
 * after they have seen it; a driver that clicks the frame it appeared in is
 * clicking a menu that has not finished opening, whose late focus then lands
 * on top of the click.
 */
async function menuSettled(page) {
  await page.waitForFunction(() => document.querySelector('[data-menu-content], [role="menu"], [data-space-picker]')?.contains(document.activeElement), null, { timeout: CEILING })
  await painted(page)
}

async function choose(page, kind, row, label) {
  /* The projects menu is the breadcrumbs' project chevron since the header's breadcrumbs (`bar-controls.mjs`). */
  if (kind === 'project') await pressHost(page, page.locator(PROJECT_MENU).first())
  const item = page.locator(kind === 'kehikko' ? '[data-kehikko-id]' : '[role="menuitem"]', { hasText: row }).first()
  await item.waitFor({ state: 'visible', timeout: CEILING })
  if (kind === 'project') await menuSettled(page)
  await watched(page, label, () => pressHost(page, item))
}

/*
 * The space picker, whose spaces here are the project's epics: the hand-over, watched on every frame; or how long the pages wait to be told,
 * never more than the cap. Two presses, not one: the watching does work on every painted frame of
 * the host page, and a switch timed while it runs is timed with that work in its way.
 */
/**
 * The switch's cap (`capMs` in `src/host/switching.ts`), passed in by `test/pages-take-input.test.ts` so it is spelled
 * once, and what carrying a message into another page may take.
 */
const CAP_MS = Number(process.env.SWITCH_CAP_MS)
if (!Number.isFinite(CAP_MS) || CAP_MS <= 0) throw new Error('SWITCH_CAP_MS is not set: run this drive through test/pages-take-input.test.ts, which passes the switch’s cap (`capMs` in src/host/switching.ts).')
const MESSAGE_MS = 120

async function chooseEpic(page, label, timed = false) {
  /* The other one: what a project is about is the host's to keep, so a second
     browser finds the epic the first one left it on. */
  const trigger = page.locator(HERE)
  const [title, slug] = (await hereName(page)).includes('Results') ? ['Methods', 'methods'] : ['Results', 'results']
  await pressHost(page, trigger)
  /* The list opens at the space the person is in; these rows are Root's, one step up. */
  const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
  if (await up.count()) await up.click()
  const item = page.locator(`[data-space-picker] [data-space-row="${slug}"] button`, { hasText: title }).first()
  await item.waitFor({ state: 'visible', timeout: CEILING })
  await menuSettled(page)
  const frames = (await shownPages(page)).map((one) => one.frame)
  /* Where the row is drawn, found BEFORE the clock starts: the cap is the
     host's to keep from the press on, not the time a slow machine takes to
     look at the screen. */
  const box = await steadyBox(page, item)
  /* When the press reached the host page, and when each page was told: both read in the
     browsers, on the clock they share, so what is measured is the host's hand-over and not how
     soon a driver on a busy machine got round to looking. */
  await page.evaluate((CAP_MS) => {
    window.__pressedAt = 0
    window.__phases = []
    /* A menu row is chosen on its release, so that is the press the cap counts from. */
    window.addEventListener(
      'pointerup',
      () => {
        window.__pressedAt ||= Date.now()
        /* When the host page could first act at the cap: a timer for it, run when the page is free to run it.
           The switch releases the pages on such a timer; on a machine busy drawing, both run late together. */
        window.__capRanAt = 0
        setTimeout(() => void (window.__capRanAt = Date.now()), CAP_MS)
      },
      { capture: true, once: true },
    )
    /* The switch's phases as the host draws them, for a line that says where the time went. */
    new MutationObserver(() => {
      const phase = document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown'
      if (window.__phases.at(-1)?.[0] !== phase) window.__phases.push([phase, Date.now()])
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-switch'] })
  }, CAP_MS)
  if (!timed) return void (await watched(page, label, () => press(page, box)))
  await press(page, box)
  /* Shown again after the switch it started: what the host draws, observed above, not polled. */
  await page.waitForFunction(() => window.__phases.length > 1 && window.__phases.at(-1)[0] === 'shown', null, { timeout: CEILING, polling: 100 }).catch(() => {})
  /* Read once the hand-over is shown, not polled during it: the pages say when they were told,
     and reading them over and over while the switch runs is work the switch then waits behind. */
  const arrived = (await Promise.all(frames.map((frame) => inPage(page, frame, (slug) => document.getElementById('told')?.textContent === slug, slug)))).every(Boolean)
  const pressedAt = await page.evaluate(() => window.__pressedAt)
  const toldAt = arrived && pressedAt ? await Promise.all(frames.map((frame) => frame.evaluate(([slug, after]) => (window.__toldLog ?? []).find(([said, at]) => said === slug && at >= after)?.[1] ?? 0, [slug, pressedAt]))) : null
  const waited = toldAt?.every(Boolean) ? toldAt.map((at) => at - pressedAt) : null
  /* The cap, and what it costs to carry a message from the host's page into another — counted from when the
     page could first act at the cap. One rule on every machine: the host adds no wait of its own past the cap;
     a page busy drawing for longer runs every timer late, the switch's and this one alike, and that lateness is
     the machine's (on bee's WebKit, 150–350 ms), not a slower switch. */
  const capRanAt = await page.evaluate(() => window.__capRanAt)
  const from = pressedAt && capRanAt ? Math.max(CAP_MS, capRanAt - pressedAt) : CAP_MS
  const phases = await page.evaluate(() => window.__phases)
  /* And one drawing of the page: releasing the pages is a commit like the one that began the switch, and on a slow
     machine it takes as long. That one is measured here, from the press to the first phase drawn, so the allowance
     is this page's own on this machine — milliseconds on a Mac, a hundred and more on bee's WebKit. */
  const drawing = pressedAt && phases.length > 1 ? Math.max(0, phases[1][1] - pressedAt) : 0
  const ok = waited !== null && Math.max(...waited) <= from + drawing + MESSAGE_MS
  const timeline = pressedAt ? phases.map(([phase, at]) => `${phase} +${at - pressedAt}`).join(', ') : ''
  say(`    ${ok ? 'ok  ' : 'FAIL'} every page told "${slug}" ${waited ? `within ${Math.max(...waited)} ms` : 'never'}${from > CAP_MS ? ` (the page could act at the cap only at +${from})` : ''} (one drawing ${drawing} ms)${ok ? '' : ` (pressed, then ${timeline}; told ${waited?.map((ms) => `+${ms}`).join(' ') ?? 'never'})`}`)
  if (!ok) failures.push(`${label}: the pages were told the new epic ${waited ? `only after ${Math.max(...waited)} ms` : 'never'}`)
}

async function headerMenu(page, label) {
  /* Alpha's toggle, pressed in the host's own menu for it. */
  const frame = (await shownPages(page)).find((one) => one.id === 'kehikot.alpha')?.frame
  const was = await frame?.evaluate(() => document.body.dataset.flag ?? 'false')
  await pressHost(page, page.locator('button[aria-label^="view of Alpha"]'))
  await page.locator('[role="menuitemcheckbox"]', { hasText: 'Flag' }).first().waitFor({ state: 'visible', timeout: CEILING })
  await menuSettled(page)
  await pressHost(page, page.locator('[role="menuitemcheckbox"]', { hasText: 'Flag' }).first())
  const moved = frame ? await inPage(page, frame, (was) => (document.body.dataset.flag ?? 'false') !== was, was) : false
  const now = moved ? await frame.evaluate(() => document.body.dataset.flag) : was
  const ok = now !== was
  /* A toggle keeps its menu open (`staysOpen` in `shared/header.ts`); Escape
     closes it, as a person would. Not a click into the page: measured in
     WebKit, before the calm switch as after it, the click that dismisses an
     open host menu is not one that focuses the page under it. */
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelectorAll('[data-menu-content]').length === 0, null, { timeout: CEILING })
  say(`  ${label}`)
  say(`    ${ok ? 'ok  ' : 'FAIL'} the header toggle reached Alpha (${was} → ${now})`)
  if (!ok) failures.push(`${label}: the header toggle did not reach Alpha`)
}

/**
 * One click into a module's page both closes an open host menu and puts the
 * keyboard in that page: typing straight after it arrives. A real pointer on
 * the page's field, no second click, then the keyboard.
 */
async function clickOutIntoPage(page, label) {
  doing = 'closing a menu with a click into a page'
  const frame = (await shownPages(page)).find((one) => one.id === 'kehikot.alpha')?.frame
  const problems = []
  if (!frame) problems.push('Alpha is not shown')
  else {
    const field = frame.locator('#field')
    await field.evaluate((input) => (input.value = ''))
    await pressHost(page, page.locator('button[aria-label^="view of Alpha"]'))
    await page.locator('[role="menuitemcheckbox"]', { hasText: 'Flag' }).first().waitFor({ state: 'visible', timeout: CEILING })
    /* The menu is open and has the keyboard: it is what a person is looking at when they click out of it. */
    await menuSettled(page)
    const box = await steadyBox(page, field)
    await page.mouse.click(box.x + 8, box.y + box.height / 2)
    /* The click is one that both closes the menu and focuses the page; "straight
       after" is a person typing once they see it done, so wait for both to be
       so. The typing is judged the same as ever: every letter, in the field. */
    await page.waitForFunction(() => document.querySelectorAll('[data-menu-content]').length === 0, null, { timeout: CEILING }).catch(() => {})
    await inPage(page, frame, () => document.hasFocus() && document.activeElement?.id === 'field', null)
    await painted(page)
    const word = `c${Math.random().toString(36).slice(2, 7)}`
    await page.keyboard.type(word)
    await inPage(page, frame, ([word]) => document.getElementById('field').value === word, [word])
    const typed = await field.inputValue()
    const open = await page.locator('[data-menu-content]').count()
    if (open) problems.push('the menu is still open after the click')
    if (typed !== word) {
      const hostFocus = await page.evaluate(() => `${document.hasFocus()} ${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? ''}`)
      problems.push(`typed "${word}" straight after the click, the field holds "${typed}" (host focus: ${hostFocus})`)
    }
  }
  say(`  ${label}`)
  say(`    ${problems.length ? 'FAIL' : 'ok  '} ${problems.length ? problems.join('; ') : 'one click closed the menu and the page took the typing'}`)
  for (const problem of problems) failures.push(`${label}: ${problem}`)
}

async function resize(page) {
  const item = page.locator('.react-grid-item', { has: page.locator('[data-module="kehikot.beta"]') }).first()
  /* Over its header, where the corners are revealed; `hover()` would refuse,
     rightly, because the page is what is under the middle of the item. */
  await pointAt(page, item.locator('.container-grip').first())
  const handle = item.locator('.react-resizable-handle-se')
  const box = await steadyBox(page, handle)
  const before = await steadyBox(page, item)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(box.x + box.width / 2 - step * 15, box.y + box.height / 2 - step * 10)
  await page.mouse.up()
  /* The item takes its new size, then stops. */
  await page.waitForFunction(
    ([width, height, id]) => {
      const box = document.querySelector(`[data-module="${id}"]`)?.closest('.react-grid-item')?.getBoundingClientRect()
      return !!box && (Math.abs(box.width - width) >= 20 || Math.abs(box.height - height) >= 20)
    },
    [before.width, before.height, 'kehikot.beta'],
    { timeout: CEILING },
  ).catch(() => {})
  const after = await steadyBox(page, item)
  if (Math.abs(after.width - before.width) < 20 && Math.abs(after.height - before.height) < 20) {
    failures.push('resize: the corner did not resize Beta')
    say('    FAIL the corner did not resize Beta')
  }
}

async function fold(page, id) {
  const container = page.locator(`[data-module="${id}"]`).first()
  await pointAt(page, container.locator('.container-grip').first())
  const button = container.locator('button[aria-label^="fold this container"], button[aria-label^="unfold this container"]').first()
  const was = await button.getAttribute('aria-label')
  await pressHost(page, button)
  /* Folded or unfolded: the control says the other thing, and the container has stopped moving. */
  await page.waitForFunction(([id, was]) => {
    const now = document.querySelector(`[data-module="${id}"] button[aria-label^="fold this container"], [data-module="${id}"] button[aria-label^="unfold this container"]`)
    return now && now.getAttribute('aria-label') !== was
  }, [id, was], { timeout: CEILING })
  await steadyBox(page, container)
}

async function drive(kind, browserType) {
  const pageUrl = PAGE
  for (const scheme of ['light', 'dark']) {
    let browser
    try {
      browser = await browserType.launch()
    } catch (error) {
      const first = String(error.message).split('\n')[0]
      failures.push(`${kind}: cannot launch (${first}). Install the browsers with: bunx playwright-core install webkit chromium-headless-shell`)
      say(`${kind}: cannot launch — bunx playwright-core install webkit chromium-headless-shell`)
      return
    }
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: scheme })
    await context.addCookies([scratch.cookie])
    /* The theme is the host's (Settings › Appearance); the cookie is what is painted before it answers. */
    await appearance({ theme: scheme })
    /* The page opens on Wide, as on a fresh host, so the kehikko switch below is one; the epic switch
       stays one of the epic alone: Results' own kehikko is Tall, the one Methods is swapped to. One space
       has one kehikko, so a Results with none of its own would use the root's, Wide, and the epic switch
       would be a kehikko switch too. */
    await lookedAt('Wide', ['', 'methods'])
    await lookedAt('Tall', ['results'])
    await context.addCookies([{ name: 'kehikko.theme', value: scheme, url: pageUrl }])
    const page = await context.newPage()
    page.on('pageerror', (error) => {
      failures.push(`${kind} ${scheme}: the page threw while ${doing}: ${error.message}`)
      if (process.env.STACKS === '1') console.log(error.stack)
    })
    say(`[${kind}, ${scheme}]`)
    await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 60000 })
    await page.waitForFunction(SHOWN, null, { timeout: 60000 })
    await drawnIn(page, scheme)
    await page.waitForFunction(() => document.querySelectorAll('[data-frame]').length >= 3, null, { timeout: 60000 })
    /* Every page greeted: a page is drawn only once it has been (the stand-in says so). */
    await settle(page, 3)
    const name = (label) => `${kind} ${scheme}, ${label}`

    await everyPageTakesInput(page, name('after the first load'), 3)
    await choose(page, 'kehikko', 'Tall', name('a kehikko switch'))
    await everyPageTakesInput(page, name('after a kehikko switch'), 3)
    await chooseEpic(page, name('an epic switch'))
    await chooseEpic(page, name('an epic switch back, timed'), true)
    await everyPageTakesInput(page, name('after an epic switch'), 3)
    if (scheme === 'light') {
      await headerMenu(page, name('a header menu press'))
      await everyPageTakesInput(page, name('after a header menu press'), 3)
      await clickOutIntoPage(page, name('a click into a page closing a menu'))
      await choose(page, 'project', 'project-b', name('a project switch'))
      await everyPageTakesInput(page, name('after a project switch'), 3)
      await choose(page, 'project', 'project-a', name('a project switch back'))
      await everyPageTakesInput(page, name('after switching back'), 3)
      say(`  ${name('resizing Beta by its corner')}`)
      await resize(page)
      await everyPageTakesInput(page, name('after a resize'), 3)
      await fold(page, 'kehikot.gamma')
      await everyPageTakesInput(page, name('after folding Gamma'), 2)
      await fold(page, 'kehikot.gamma')
      await everyPageTakesInput(page, name('after unfolding Gamma'), 3)
    }
    await browser.close()
  }
}

/* ------------------------------------------------------------------- run */

let PAGE
try {
  PAGE = process.env.PAGE ?? (await bootHost('kehikko-pages-take-input'))
  for (const kind of BROWSERS) {
    if (!pw[kind]) throw new Error(`no browser called ${kind}`)
    await drive(kind, pw[kind])
  }
} catch (error) {
  failures.push(`the drive itself failed: ${error.stack ?? error}`)
  console.log(failures.at(-1))
}
if (failures.length) {
  console.log(`\n${failures.length} failure(s):`)
  for (const failure of failures) console.log(`  - ${failure}`)
} else console.log('\nevery page took the pointer, the keyboard and the wheel')
stop()
process.exit(failures.length ? 1 : 0)
