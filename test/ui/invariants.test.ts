import { Window } from 'happy-dom'
import { expect, test } from 'bun:test'

import { checkUi, kehikkoFits } from './invariants.js'

/*
 * Each rule of `checkUi` (`test/ui/invariants.js`) finds what it is for and nothing in its right form,
 * on small pages made for it. The layout rules need a real browser; they are measured by the browser tests.
 */

function page(html: string): Document {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = html
  return win.document as unknown as Document
}
const rules = (html: string) => checkUi(page(html), { layout: false }).map((one) => one.rule)

const bar = (id: string) =>
  `<div data-testid="step-progress" data-step="building" data-module="${id}"><p data-testid="step-line">Building the page · step 4 of 6 · 0:12</p><div role="progressbar" aria-label="${id}: building"></div></div>`

test('one-progress-per-job: one job drawn with two bars is found; two jobs with one each are not', () => {
  expect(rules(`<li data-module-row="a">${bar('a')}<div data-updates-id="a">${bar('a')}</div></li>`)).toContain('one-progress-per-job')
  expect(rules(`<li data-module-row="a">${bar('a')}</li><li data-module-row="b">${bar('b')}</li>`)).not.toContain('one-progress-per-job')
  /* A bar of no named job, twice in one row, is still two bars for one thing. */
  expect(rules('<li data-module-row="a"><div role="progressbar" aria-label="x"></div><div role="progressbar" aria-label="y"></div></li>')).toContain('one-progress-per-job')
})

test('unique-ids', () => {
  expect(rules('<p id="x">a</p><p id="x">b</p>')).toContain('unique-ids')
  expect(rules('<p id="x">a</p><p id="y">b</p>')).not.toContain('unique-ids')
})

test('accessible-name: a button of only an icon has none; a label, a title or words give it one', () => {
  expect(rules('<button><svg aria-hidden="true"></svg></button>')).toContain('accessible-name')
  expect(rules('<button aria-label="Close"><svg aria-hidden="true"></svg></button>')).not.toContain('accessible-name')
  expect(rules('<button title="Close"><svg></svg></button>')).not.toContain('accessible-name')
  expect(rules('<button>Close</button>')).not.toContain('accessible-name')
  expect(rules('<input id="q"><label for="q">Find</label>')).not.toContain('accessible-name')
  expect(rules('<input>')).toContain('accessible-name')
  /* A Radix switch is a <button role="switch">: a <label for> names it, as axe counts it. */
  expect(rules('<label for="s">Wake when idle</label><button role="switch" id="s"></button>')).not.toContain('accessible-name')
  expect(rules('<button role="switch" id="s"></button>')).toContain('accessible-name')
  expect(rules('<div hidden><button></button></div>')).not.toContain('accessible-name')
})

test('step-says-step-time-bar: a running step says its time and has its bar', () => {
  expect(rules(bar('a'))).not.toContain('step-says-step-time-bar')
  expect(rules('<div data-testid="step-progress" data-step="building"><p data-testid="step-line">Updating</p><div role="progressbar" aria-label="x"></div></div>')).toContain('step-says-step-time-bar')
  expect(rules('<div data-testid="step-progress" data-step="building"><p data-testid="step-line">Building · 0:12</p></div>')).toContain('step-says-step-time-bar')
  expect(rules('<div data-testid="step-progress" data-step="failed"><p data-testid="step-line">Stopped while building</p><p data-testid="step-failed">why</p></div>')).not.toContain('step-says-step-time-bar')
})

test('not-colour-alone: a dot in a state colour with no words is found; named, or beside words, it is not', () => {
  expect(rules('<div><span class="size-2 rounded-full bg-red-500"></span></div>')).toContain('not-colour-alone')
  expect(rules('<div><span class="size-2 rounded-full bg-red-500" aria-hidden="true"></span></div>')).toContain('not-colour-alone')
  expect(rules('<div><span class="size-2 rounded-full bg-red-500" aria-hidden="true"></span>failed</div>')).not.toContain('not-colour-alone')
  expect(rules('<div><span class="size-2 rounded-full bg-red-500" role="img" aria-label="failed"></span></div>')).not.toContain('not-colour-alone')
  expect(rules('<p class="text-destructive">It failed.</p>')).not.toContain('not-colour-alone')
})

test('text-once: one sentence twice in one row is found; once each in two rows is not', () => {
  const line = '<p>Installing dependencies · 0:12</p>'
  expect(rules(`<li data-module-row="a">${line}<div>${line}</div></li>`)).toContain('text-once')
  expect(rules(`<li data-module-row="a">${line}</li><li data-module-row="b">${line}</li>`)).not.toContain('text-once')
  /* The clock moves between the two: still the same sentence. */
  expect(rules('<li data-module-row="a"><p>Installing dependencies · 0:12</p><p>Installing dependencies · 0:13</p></li>')).toContain('text-once')
})

test('module-text-is-text: a module’s string drawn as elements is found', () => {
  expect(rules('<span data-module-text="">plain words</span>')).not.toContain('module-text-is-text')
  expect(rules('<span data-module-text=""><b>bold</b> words</span>')).toContain('module-text-is-text')
})

test('a violation says where, stably: named ancestors, the element, its words with digits masked', () => {
  const [one] = checkUi(page(`<li data-module-row="kehikot.a">${bar('kehikot.a')}<div data-updates-id="kehikot.a">${bar('kehikot.a')}</div></li>`), { layout: false }).filter((v) => v.rule === 'one-progress-per-job')
  expect(one!.where).toContain('[data-updates-id="kehikot.a"]')
  expect(one!.where).toContain('[data-testid="step-progress"]')
  expect(one!.where).toContain('[role="progressbar"]')
  expect(one!.where).not.toMatch(/\d/)
})

test('an element axe could not hand over is said by its selector with ids and classes masked, the same every run', async () => {
  const { axeSaid } = await import('./invariants.js')
  expect(axeSaid('#space-row-sales')).toBe(axeSaid('#space-row-support\\/tools\\/drafting'))
  expect(axeSaid('#space-row-sales')).toBe('axe-target #…')
  expect(axeSaid('.max-w-12 > p')).toBe('axe-target .… > p')
})

test('a violation says what the element is, the same wherever it renders, and the allow list matches on that', async () => {
  const { allowedBy } = await import('./allow.mjs')
  const inTabs = '<div data-slot="tabs"><div role="tabpanel"><button role="switch" data-slot="switch"></button></div></div>'
  const inScroll = '<div data-slot="scroll-area-viewport"><div role="tabpanel"><section data-testid="x"><button role="switch" data-slot="switch"></button></section></div></div>'
  const [a] = checkUi(page(inTabs), { layout: false }).filter((v) => v.rule === 'accessible-name')
  const [b] = checkUi(page(inScroll), { layout: false }).filter((v) => v.rule === 'accessible-name')
  expect(a!.where).not.toBe(b!.where)
  expect(a!.who).toBe('switch')
  expect(b!.who).toBe('switch')
  const list = [{ rule: 'accessible-name', who: 'switch', why: 'an unnamed switch, for the test' }]
  expect(allowedBy(list, a!)).not.toBeNull()
  expect(allowedBy(list, b!)).not.toBeNull()
  /* `within` is any named ancestor, at any depth. */
  const within = [{ rule: 'accessible-name', who: 'switch', within: 'div[data-slot="scroll-area-viewport"]', why: 'only in the scroll area' }]
  expect(allowedBy(within, a!)).toBeNull()
  expect(allowedBy(within, b!)).not.toBeNull()
  /* A test id says it before the words, and the words are its accessible name, digits masked. */
  const [named] = checkUi(page('<button data-testid="gear"><svg aria-hidden="true"></svg></button>'), { layout: false })
  expect(named!.who).toBe('button[data-testid="gear"]')
  const { whoIs } = await import('./invariants.js')
  expect(whoIs(page('<p role="status" aria-label="Step 4 of 6">x</p>').querySelector('p')!)).toBe('status "Step # of #"')
})

/* A page with a bar, a menu and a canvas of two containers, one framing a module's page; `from`..`to` selected. */
function selected(html: string, from: string, to: string): Document {
  const doc = page(html)
  const range = doc.createRange()
  range.setStartBefore(doc.querySelector(from)!)
  range.setEndAfter(doc.querySelector(to)!)
  doc.getSelection()!.removeAllRanges()
  doc.getSelection()!.addRange(range)
  return doc
}
const CANVAS_PAGE = (bodyStyle: string) =>
  `<div id="all" style="${bodyStyle}"><header id="bar" style="user-select: none">Pinned 2</header>` +
  '<div role="menu" id="menu"><div id="label">pinned places</div></div>' +
  '<div class="react-grid-item" id="inbox"><p>Needs you</p></div>' +
  '<div class="react-grid-item" id="codex"><div data-frame="kehikot.codex"><iframe title="Codex"></iframe></div></div><p id="end">end</p></div>'
const tinted = (doc: Document) => checkUi(doc, { layout: false }).filter((one) => one.rule === 'no-canvas-tint')

test('no-canvas-tint: a resting page with nothing selected is not tinted', () => {
  expect(tinted(page(CANVAS_PAGE('')))).toEqual([])
})

test('no-canvas-tint: a selection dragged from the pinned menu across the canvas paints it, and is found', () => {
  /* The person's repro: a press in the Pinned menu's label, dragged out over the kehikko. */
  const found = tinted(selected(CANVAS_PAGE(''), '#label', '#end'))
  expect(found.length).toBe(1)
  expect(found[0]?.detail).toContain('4 part(s) of the canvas')
})

test('no-canvas-tint: the same selection over chrome that is user-select: none paints nothing, and is not found', () => {
  expect(tinted(selected(CANVAS_PAGE('user-select: none'), '#label', '#end'))).toEqual([])
  /* A selection inside one island of text (a field, the menu alone) never reaches the canvas. */
  expect(tinted(selected(CANVAS_PAGE(''), '#label', '#label'))).toEqual([])
})

test('no-canvas-tint: a selection held inside one container’s reading text is not a tint over it', () => {
  const doc = selected(
    '<div class="react-grid-item" id="box"><p data-reading id="said">A message to copy</p><iframe title="x"></iframe></div><div class="react-grid-item" id="other"></div>',
    '#said',
    '#said',
  )
  expect(tinted(doc)).toEqual([])
})

test('no-control-in-control: an option or a switch that holds a button is found; a grid cell that holds one is not', () => {
  expect(rules('<div role="listbox" aria-label="l"><div role="option" aria-selected="false">Auth <button aria-label="rename">r</button></div></div>')).toContain('no-control-in-control')
  expect(rules('<button role="switch" aria-checked="true" aria-label="s"><span role="button" tabindex="-1" aria-label="x"></span></button>')).toContain('no-control-in-control')
  expect(rules('<div role="option" aria-selected="false">Auth</div>')).not.toContain('no-control-in-control')
  expect(rules('<div role="grid" aria-label="g"><div role="row"><div role="gridcell">Auth <button aria-label="rename">r</button></div></div></div>')).not.toContain('no-control-in-control')
})

test('dialog-named: a dialog with no name is found; a label, labelledby or a title names it', () => {
  expect(rules('<div role="dialog">Spaces</div>')).toContain('dialog-named')
  expect(rules('<div role="dialog" aria-label="Spaces">x</div>')).not.toContain('dialog-named')
  expect(rules('<div role="dialog" aria-labelledby="t"><h2 id="t">Spaces</h2></div>')).not.toContain('dialog-named')
  expect(rules('<div role="dialog" aria-labelledby="none">x</div>')).toContain('dialog-named')
})

test('owned-roles: a menu holding a live region or a field, a listbox holding a button, a row holding a button are found; what they may hold is not', () => {
  expect(rules('<div role="menu" aria-label="m"><div><span role="status">sorted</span></div><div role="menuitem">a</div></div>')).toContain('owned-roles')
  expect(rules('<div role="menu" aria-label="m"><input aria-label="name"></div>')).toContain('owned-roles')
  expect(rules('<div role="listbox" aria-label="l"><button>new</button><div role="option" aria-selected="false">a</div></div>')).toContain('owned-roles')
  expect(rules('<div role="grid" aria-label="g"><div role="row"><button>a</button></div></div>')).toContain('owned-roles')
  /* An element with a global aria attribute counts as something held, as axe counts it. */
  expect(rules('<div role="menu" aria-label="m"><div aria-describedby="x"><div role="menuitem">a</div></div></div>')).toContain('owned-roles')
  /* Groups, separators, wrappers with no role, words and what is hidden from readers are allowed. */
  expect(
    rules(
      '<div role="menu" aria-label="m"><div role="group" aria-label="order"><div role="menuitemradio" aria-checked="true">A–Z</div></div><div role="separator"></div><div><p>No others.</p><div role="menuitem">a</div></div><span aria-hidden="true"><button>x</button></span></div>',
    ),
  ).not.toContain('owned-roles')
  expect(rules('<div role="grid" aria-label="g"><div><div role="row"><div aria-hidden="true">Today</div><div role="gridcell"><button>a</button></div></div></div></div>')).not.toContain('owned-roles')
})

test('kehikko-fits, on numbers: a container inside the canvas passes; one pixel over is allowed, two are not; a document that scrolls fails', () => {
  const canvas = { left: 0, top: 32, right: 1280, bottom: 800 }
  const still = { scrollWidth: 1280, scrollHeight: 823, width: 1280, height: 823 }
  const at = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  expect(kehikkoFits(canvas, [at(8, 40, 640, 792), at(648, 40, 1272, 792)], still)).toEqual([])
  /* Edge to edge, and a pixel over (sub-pixel rounding), still fits. */
  expect(kehikkoFits(canvas, [at(0, 32, 1280, 800), at(-1, 31, 1281, 801)], still)).toEqual([])
  const over = kehikkoFits(canvas, [at(8, 40, 640, 792), at(8, 40, 640, 802)], still)
  expect(over.map((one) => one.at)).toEqual([1])
  expect(over[0]?.detail).toContain('2px past its bottom')
  expect(kehikkoFits(canvas, [at(-4, 40, 1290, 792)], still)[0]?.detail).toContain('4px past its left, 10px past its right')
  /* 0.20.0: every container the whole width, one under the other, past the bottom of the canvas. */
  expect(kehikkoFits(canvas, [at(8, 40, 1272, 792), at(8, 800, 1272, 1552)], still).map((one) => one.at)).toEqual([1])
  /* The document scrolling, down or across, by more than a pixel. */
  expect(kehikkoFits(canvas, [], { ...still, scrollHeight: 900 })).toEqual([{ at: -1, detail: 'the document scrolls: 1280×900 in a 1280×823 window' }])
  expect(kehikkoFits(canvas, [], { ...still, scrollWidth: 1282 }).map((one) => one.at)).toEqual([-1])
  expect(kehikkoFits(canvas, [], { ...still, scrollHeight: 824 })).toEqual([])
})

test('kehikko-fits, on a page: the containers of the canvas are read, a job inside one is not, and the document is', () => {
  const doc = page(
    '<main data-canvas><div class="react-grid-layout"><div class="react-grid-item"><div data-module="a">A <div data-testid="step-progress" data-module="a"></div></div></div><div class="react-grid-item"><div data-module="b">B</div></div></div></main>',
  )
  const box = (el: Element | null, left: number, top: number, right: number, bottom: number) => {
    const rect = { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top }
    Object.assign(el as Element, { getBoundingClientRect: () => rect, getClientRects: () => [rect] })
  }
  const main = doc.querySelector('main')
  box(main, 0, 32, 1024, 768)
  Object.defineProperties(main, { clientWidth: { value: 1024 }, clientHeight: { value: 736 }, clientLeft: { value: 0 }, clientTop: { value: 0 } })
  box(doc.querySelector('[data-module="a"]'), 8, 40, 500, 760)
  /* The job's bar lies outside, and is not a container: only its container is judged. */
  box(doc.querySelector('[data-testid="step-progress"]'), 8, 900, 500, 960)
  box(doc.querySelector('[data-module="b"]'), 508, 40, 1016, 760)
  const fits = () => checkUi(doc, { layout: true }).filter((one) => one.rule === 'kehikko-fits')
  expect(fits()).toEqual([])
  box(doc.querySelector('[data-module="b"]'), 508, 40, 1016, 1500)
  expect(fits().map((one) => one.who)).toEqual(['div "B"'])
  expect(fits()[0]?.where).toContain('data-module="b"')
  /* A container in the person's hand is judged where it lands. */
  doc.querySelector('.react-grid-layout')?.classList.add('in-motion')
  expect(fits()).toEqual([])
  doc.querySelector('.react-grid-layout')?.classList.remove('in-motion')
  box(doc.querySelector('[data-module="b"]'), 508, 40, 1016, 760)
  Object.defineProperty(doc.documentElement, 'scrollHeight', { value: 2000 })
  expect(fits().map((one) => one.where)).toEqual(['document'])
  /* A page with no kehikko (a module's own page opened in a window) is a document of its own. */
  main?.removeAttribute('data-canvas')
  expect(fits()).toEqual([])
})
