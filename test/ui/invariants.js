// @ts-check
/**
 * The page's invariants, as code: what `docs/ui-rules.md` promises, checked on a live DOM.
 *
 * One file, no imports, so the same source runs in three places:
 *
 *  - in a real browser, on every page a browser test opens and after every interaction on it
 *    (`dev/ui-guard.mjs` injects it into each Playwright context; `watchUi` below re-checks after each press);
 *  - in happy-dom, on the state matrix (`test/ui/state-matrix.test.tsx`), where there is no layout and
 *    the layout rules skip themselves;
 *  - anywhere else a test wants it: `checkUi(document)`.
 *
 * Each violation is `{ rule, where, who, inside, detail }`. `rule` is a rule's id in `docs/ui-rules.md`.
 * `where` is a description of the element for a person to read (up to two named ancestors, then its own role
 * and words, digits masked). `who` is what the element IS, wherever it renders: its role (or tag), then its
 * `data-testid` or else its accessible name (`whoIs`). `inside` lists every named ancestor, outermost first.
 * `test/ui/allowlist.json` matches on `who` and, optionally, one of `inside` — never on the path, which
 * changes when the same element renders in another place. `detail` says what was seen.
 *
 * Kept plain JavaScript (checked by `// @ts-check`) because the browser side reads this file's text and
 * evaluates it in the page: no TypeScript, no imports, nothing outside these functions.
 */

/** @typedef {{ rule: string, where: string, who: string, inside: string[], detail: string }} Violation */
/** @typedef {{ layout?: boolean, scope?: ParentNode }} CheckOptions */

export const RULES = [
  'one-progress-per-job',
  'unique-ids',
  'accessible-name',
  'step-says-step-time-bar',
  'not-colour-alone',
  'text-once',
  'module-text-is-text',
  'no-horizontal-overflow',
  'header-one-row',
  'header-not-clipped',
  'header-no-overlap',
  'folded-least-height',
  'kehikko-fits',
  'menu-no-layout-shift',
  'focus-not-lost',
  'no-control-in-control',
  'dialog-named',
  'owned-roles',
  'no-canvas-tint',
  'axe',
]

/* The attributes that name what an element is, most telling first. Read by `where`. */
const NAMING = [
  'data-testid',
  'data-module-row',
  'data-updates-id',
  'data-menu',
  'data-menu-content',
  'data-item',
  'data-option',
  'data-module',
  'data-tour',
  'data-slot',
  'data-inline-update',
  'data-step',
]

const CONTROLS = [
  'button',
  'a[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="slider"]',
  '[role="progressbar"]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="spinbutton"]',
  '[role="treeitem"]',
].join(',')

/* A control whose contents are presentational (ARIA's "children presentational"): what it holds is read as its
   name, so a control inside one is a control nobody can reach. axe's `nested-interactive`, in happy-dom too. */
const WHOLE_CONTROLS = ['button', 'checkbox', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'switch', 'tab', 'slider']

/* What a role may hold (ARIA's "required owned elements", as axe's `aria-required-children` reads them). A `group`
   that is allowed is looked into; so is an element with no role, no global aria attribute and no tabindex. */
const OWNS = {
  menu: ['group', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'menu', 'separator'],
  menubar: ['group', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'menu', 'separator'],
  listbox: ['group', 'option'],
  grid: ['row', 'rowgroup'],
  treegrid: ['row', 'rowgroup'],
  rowgroup: ['row'],
  row: ['cell', 'columnheader', 'gridcell', 'rowheader'],
  tablist: ['tab'],
  tree: ['group', 'treeitem'],
  list: ['listitem'],
}

/* The roles the elements a menu or a list might hold have without saying so. */
const IMPLICIT = { BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', UL: 'list', OL: 'list', LI: 'listitem', HR: 'separator', NAV: 'navigation', TABLE: 'table', FIELDSET: 'group', DETAILS: 'group', DIALOG: 'dialog', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading' }
const GLOBAL_ARIA = ['aria-atomic', 'aria-busy', 'aria-controls', 'aria-current', 'aria-describedby', 'aria-details', 'aria-flowto', 'aria-keyshortcuts', 'aria-label', 'aria-labelledby', 'aria-live', 'aria-owns', 'aria-relevant', 'aria-roledescription']

/** The role an element has, said or implied; null for none (and for `none`/`presentation`). */
function roleOf(el) {
  const said = el.getAttribute('role')?.trim().split(/\s+/)[0]
  if (said) return said === 'none' || said === 'presentation' ? null : said
  if (el.tagName === 'A' && el.hasAttribute('href')) return 'link'
  if (el.tagName === 'INPUT') {
    const type = el.getAttribute('type') ?? 'text'
    if (type === 'hidden') return null
    return { checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', reset: 'button' }[type] ?? 'textbox'
  }
  if (el.tagName === 'IMG') return el.getAttribute('alt') === '' ? null : 'img'
  return IMPLICIT[el.tagName] ?? null
}

/** What `parent` holds that its role does not allow, looking through what has no role. */
function notOwned(parent, allowed, shown) {
  const out = []
  const queue = [...parent.children]
  while (queue.length) {
    const el = queue.shift()
    if (!shown(el)) continue
    const role = roleOf(el)
    const marked = el.hasAttribute('tabindex') || GLOBAL_ARIA.some((attr) => el.hasAttribute(attr))
    if ((!role && !marked) || (role === 'group' && allowed.includes('group'))) queue.push(...el.children)
    else if (!role || !allowed.includes(role)) out.push(el)
  }
  return out
}

/* Where one fact lives once: a module's row (with the update drawn inside it), the app's update row. A dialog or a
   menu is a list of such things, where the same words in two rows are two facts ("not installed", twice). */
const FACT_SCOPES = '[data-module-row],[data-testid="updates-app"],[data-testid="updates-row"]'

/* A state said by colour: text, background or border in a state's hue. */
const STATE_COLOUR = /(?:^|\s)(?:[a-z]+:)*(?:bg|text|border|fill|ring)-(?:red|green|amber|emerald|yellow|orange|rose|lime|destructive|success|warning|info|danger)(?:-\d{2,3})?(?:\/\d+)?(?=\s|$)/

/** Digits masked, space squeezed: what stays the same between runs. */
export function mask(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\d+/g, '#')
}

/** The element's own description: tag, role and the one attribute that names it best, with a few of its words. */
function selfSaid(el, leaf) {
  const tag = el.tagName.toLowerCase()
  const role = el.getAttribute('role')
  let named = ''
  for (const attr of NAMING) {
    if (el.hasAttribute(attr)) {
      const value = el.getAttribute(attr)
      named = value ? `[${attr}="${mask(value)}"]` : `[${attr}]`
      break
    }
  }
  if (!leaf && !named) return ''
  const label = el.getAttribute('aria-label')
  const words = leaf ? mask(label || el.textContent || '').slice(0, 40) : ''
  return `${tag}${role ? `[role="${role}"]` : ''}${named}${words ? ` "${words}"` : ''}`
}

/** A stable description: up to two named ancestors, then the element itself. */
export function where(el) {
  if (!el || el.nodeType !== 1) return String(el)
  const parts = [selfSaid(el, true)]
  let up = el.parentElement
  let depth = 0
  while (up && parts.length < 3 && depth < 14) {
    const said = selfSaid(up, false)
    if (said) parts.unshift(said)
    up = up.parentElement
    depth += 1
  }
  return parts.join(' › ')
}

/**
 * What the element is, wherever it renders: its role (or, with none, its tag), then its `data-testid`, or
 * else its accessible name — masked and cut as `where` cuts words. A switch is `switch "Wake when idle"`, the
 * settings gear `button[data-testid="settings-gear"]`.
 */
export function whoIs(el) {
  if (!el || el.nodeType !== 1) return String(el)
  const kind = el.getAttribute('role') || el.tagName.toLowerCase()
  const testid = el.getAttribute('data-testid')
  if (testid) return `${kind}[data-testid="${mask(testid)}"]`
  let name = ''
  try {
    name = mask(accessibleName(el).replace(/\s+/g, ' ').trim()).slice(0, 40)
  } catch {
    /* No name read; the kind alone. */
  }
  return name ? `${kind} "${name}"` : kind
}

/** Every named ancestor (as `where` says each), outermost first. */
export function insideOf(el) {
  const out = []
  for (let up = el?.parentElement; up && up.nodeType === 1; up = up.parentElement) {
    const said = selfSaid(up, false)
    if (said) out.unshift(said)
  }
  return out
}

/** A violation of `rule` on `el` (an element, or a description where there is none), with what was seen. */
export function violation(rule, el, detail) {
  if (!el || typeof el === 'string') return { rule, where: String(el ?? ''), who: String(el ?? ''), inside: [], detail }
  return { rule, where: where(el), who: whoIs(el), inside: insideOf(el), detail }
}

/** axe's selector for an element it could not hand over, with its ids and classes masked: stable between runs. */
export function axeSaid(target) {
  return `axe-target ${mask(String(target ?? '').replace(/#(?:\\.|[^\s>.:[\]])+/g, '#…').replace(/\.(?:\\.|[^\s>.:[\]#])+/g, '.…'))}`
}

/** Does this document lay anything out? happy-dom does not: every box is 0×0. */
function hasLayout(doc) {
  const root = doc.documentElement
  if (!root) return false
  const box = root.getBoundingClientRect()
  return box.width > 0 && box.height > 0
}

/** Hidden from everyone: by an attribute, by `inert`, by style, or — with layout — not drawn at all. */
function hidden(el, layout) {
  for (let up = el; up && up.nodeType === 1; up = up.parentElement) {
    if (up.hasAttribute('hidden') || up.hasAttribute('inert')) return true
    if (up.getAttribute('aria-hidden') === 'true') return true
    const style = up.ownerDocument.defaultView?.getComputedStyle(up)
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return true
    if (!layout && /(?:^|\s)hidden(?:\s|$)/.test(up.getAttribute('class') ?? '')) return true
  }
  if (layout) {
    if (el.getClientRects().length === 0) return true
    const box = el.getBoundingClientRect()
    if (box.width === 0 && box.height === 0) return true
  }
  return false
}

/** Text an assistive reader would get from the element's contents: aria-hidden parts left out, images' alt in. */
function contentText(el) {
  let out = ''
  for (const node of el.childNodes) {
    if (node.nodeType === 3) out += node.textContent
    else if (node.nodeType === 1) {
      const child = /** @type {Element} */ (node)
      if (child.getAttribute('aria-hidden') === 'true' || child.hasAttribute('hidden')) continue
      if (child.tagName === 'IMG') out += child.getAttribute('alt') ?? ''
      else if (child.getAttribute('aria-label')) out += ` ${child.getAttribute('aria-label')} `
      else out += ` ${contentText(child)} `
    }
  }
  return out
}

const LABELABLE = new Set(['BUTTON', 'INPUT', 'METER', 'OUTPUT', 'PROGRESS', 'SELECT', 'TEXTAREA'])

/** The accessible name, as far as a test needs it: labelledby, label, the label element, title, contents. */
export function accessibleName(el) {
  const doc = el.ownerDocument
  const by = el.getAttribute('aria-labelledby')
  if (by) {
    const said = by
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim()
    if (said) return said
  }
  const label = el.getAttribute('aria-label')?.trim()
  if (label) return label
  const tag = el.tagName
  /* A <label for> or a wrapping <label> names every labelable element — a Radix switch or checkbox is a <button> — as axe counts it. */
  if (LABELABLE.has(tag)) {
    const id = el.getAttribute('id')
    if (id) {
      for (const one of doc.querySelectorAll('label[for]')) if (one.getAttribute('for') === id && one.textContent?.trim()) return one.textContent.trim()
    }
    const wrapping = el.closest('label')
    if (wrapping?.textContent?.trim()) return wrapping.textContent.trim()
  }
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    const placeholder = el.getAttribute('placeholder')?.trim()
    if (placeholder) return placeholder
    const type = el.getAttribute('type')
    if ((type === 'submit' || type === 'button' || type === 'reset') && el.getAttribute('value')) return String(el.getAttribute('value'))
  }
  const text = contentText(el).replace(/\s+/g, ' ').trim()
  if (text) return text
  const title = el.getAttribute('title')?.trim()
  if (title) return title
  return ''
}

/** The innermost element of the job a progress bar is for, by what it names: a job's module, or its row. */
function jobOf(bar) {
  const step = bar.closest('[data-testid="step-progress"][data-module],[data-job]')
  if (step) return `job:${step.getAttribute('data-job') ?? step.getAttribute('data-module')}`
  const row = topmost(bar, '[data-module-row],[data-updates-id],[data-testid="updates-app"]')
  if (row) return `row:${where(row)}`
  return null
}

/** The outermost ancestor-or-self matching `selector`. */
function topmost(el, selector) {
  let found = null
  for (let up = el.closest(selector); up; up = up.parentElement?.closest(selector) ?? null) found = up
  return found
}

/* What the canvas is made of: a module's page, its frame, a container. */
const CANVAS = 'iframe,[data-frame],.react-grid-item'

/**
 * Whether `el` is painted when a selection spans it: `user-select` as it resolves, `auto` taking its parent's
 * (an editable field is always selectable). In happy-dom only inline styles say anything.
 */
export function selectable(el) {
  for (let up = el; up && up.nodeType === 1; up = up.parentElement) {
    if (up.isContentEditable || up.tagName === 'INPUT' || up.tagName === 'TEXTAREA') return true
    const style = up.ownerDocument.defaultView?.getComputedStyle(up)
    const value = style ? style.userSelect || style.webkitUserSelect || style.getPropertyValue('-webkit-user-select') : ''
    if (value === 'none') return false
    if (value && value !== 'auto') return true
  }
  return true
}

/** A colour's alpha, 0 to 1; 0 when it cannot be read. */
function alphaOf(colour) {
  if (!colour || colour === 'transparent') return 0
  const m = colour.match(/rgba?\(([^)]+)\)/)
  if (!m) return 1
  const parts = m[1].split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 4) return 1
  const a = parts[3]
  return a.endsWith('%') ? Number(a.slice(0, -1)) / 100 : Number(a)
}

/** Every tint across the canvas: a selection painted over it, and (with layout) a translucent layer over most of the window. */
function tints(doc, scope, layout) {
  const out = []
  const selection = doc.getSelection?.()
  if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
    const range = selection.getRangeAt(0)
    const start = range.commonAncestorContainer
    const home = start.nodeType === 1 ? start : start.parentElement
    if (!(home && (home.isContentEditable || home.closest?.('input,textarea')))) {
      const over = [...scope.querySelectorAll(CANVAS)].filter((el) => {
        try {
          /* A selection held inside one container (reading text in its footer) is that container's, not a tint over it. */
          return range.intersectsNode(el) && !el.contains(start) && selectable(el)
        } catch {
          return false
        }
      })
      if (over.length) out.push({ el: over[0], detail: `a text selection is painted over ${over.length} part(s) of the canvas ("${mask(selection.toString().replace(/\s+/g, ' ').trim().slice(0, 40))}")` })
    }
  }
  if (!layout) return out
  const win = doc.defaultView
  if (!win) return out
  const area = win.innerWidth * win.innerHeight
  const named = [...doc.querySelectorAll('[role="dialog"],[role="alertdialog"]')].some((one) => !hidden(one, true) && accessibleName(one))
  if (named) return out
  for (const el of scope.querySelectorAll('body *')) {
    const box = el.getBoundingClientRect()
    if (box.width * box.height < area * 0.6) continue
    const style = win.getComputedStyle(el)
    if (style.position !== 'fixed' && style.position !== 'absolute') continue
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue
    const alpha = alphaOf(style.backgroundColor) * Number(style.opacity || 1)
    if (alpha > 0 && alpha < 1) out.push({ el, detail: `a translucent layer (${style.backgroundColor}) covers ${Math.round(box.width)}×${Math.round(box.height)} with no named dialog to leave it by` })
  }
  return out
}

/* The kehikko's canvas (`<main data-canvas>`, `src/app/CanvasSurface.tsx`) and the grid it draws (`.react-grid-layout`). */
const KEHIKKO = '[data-canvas]'

/* What `kehikkoFits` reads, as numbers: from a real element, or from a test. */
/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box */
/** @typedef {{ scrollWidth: number, scrollHeight: number, width: number, height: number }} Page */

/**
 * kehikko-fits, on numbers: every container drawn inside the canvas's own area (1 px allowed), and a document
 * that does not scroll. A kehikko is the app's own size, and everything on it is seen at once: a container past
 * an edge is one that has to be scrolled to (0.20.0 stacked a kehikko into one column and the canvas scrolled).
 * `at` is the index of the container in `boxes`, or -1 for the document.
 *
 * @param {Box} canvas
 * @param {Box[]} boxes
 * @param {Page} page
 * @returns {{ at: number, detail: string }[]}
 */
export function kehikkoFits(canvas, boxes, page) {
  const out = []
  const px = (n) => Math.round(n)
  boxes.forEach((r, at) => {
    const over = [
      ['left', canvas.left - r.left],
      ['top', canvas.top - r.top],
      ['right', r.right - canvas.right],
      ['bottom', r.bottom - canvas.bottom],
    ].filter(([, by]) => Number(by) > 1)
    if (!over.length) return
    const said = over.map(([side, by]) => `${px(Number(by))}px past its ${side}`).join(', ')
    out.push({ at, detail: `drawn ${px(r.right - r.left)}×${px(r.bottom - r.top)} at ${px(r.left - canvas.left)},${px(r.top - canvas.top)} in a canvas of ${px(canvas.right - canvas.left)}×${px(canvas.bottom - canvas.top)}: ${said}` })
  })
  const across = page.scrollWidth > page.width + 1
  const down = page.scrollHeight > page.height + 1
  if (across || down) out.push({ at: -1, detail: `the document scrolls: ${px(page.scrollWidth)}×${px(page.scrollHeight)} in a ${px(page.width)}×${px(page.height)} window` })
  return out
}

/**
 * Every rule that can be read from the DOM as it stands. With `layout` (a real browser), the layout rules
 * too. Never throws: a rule that cannot read the page says nothing.
 *
 * @param {Document} doc
 * @param {CheckOptions} [options]
 * @returns {Violation[]}
 */
export function checkUi(doc, options = {}) {
  const layout = options.layout ?? hasLayout(doc)
  const scope = options.scope ?? doc
  /** @type {Violation[]} */
  const out = []
  const said = (rule, el, detail) => out.push(violation(rule, el, detail))
  const each = (selector) => /** @type {Element[]} */ ([...scope.querySelectorAll(selector)])
  const shown = (el) => !hidden(el, layout)

  /* one-progress-per-job: one job, one bar. */
  const bars = new Map()
  for (const bar of each('[role="progressbar"]')) {
    if (!shown(bar)) continue
    const job = jobOf(bar)
    if (!job) continue
    bars.set(job, [...(bars.get(job) ?? []), bar])
  }
  for (const [job, list] of bars) {
    if (list.length > 1) said('one-progress-per-job', list[1], `${list.length} progress bars for ${mask(job)}`)
  }

  /* unique-ids: an id names one element. */
  const ids = new Map()
  for (const el of each('[id]')) {
    const id = el.getAttribute('id')
    if (!id) continue
    ids.set(id, (ids.get(id) ?? 0) + 1)
  }
  for (const [id, count] of ids) {
    if (count > 1) said('unique-ids', `#${mask(id)}`, `${count} elements have id "${id}"`)
  }

  /* accessible-name: every control can be named. */
  for (const el of each(CONTROLS)) {
    if (!shown(el)) continue
    if (el.closest('[role="tooltip"]')) continue
    if (!accessibleName(el)) said('accessible-name', el, `a ${el.getAttribute('role') ?? el.tagName.toLowerCase()} with no name`)
  }

  /* step-says-step-time-bar: an update in progress says its step and its time, with a bar. */
  for (const box of each('[data-testid="step-progress"]')) {
    if (!shown(box)) continue
    const line = box.querySelector('[data-testid="step-line"]')?.textContent?.trim() ?? ''
    const step = box.getAttribute('data-step') ?? ''
    const failed = box.querySelector('[data-testid="step-failed"]')
    if (!line) said('step-says-step-time-bar', box, 'no step line')
    if (failed || step === 'done' || step === 'failed') continue
    if (!box.querySelector('[role="progressbar"]')) said('step-says-step-time-bar', box, `step "${step}" has no bar`)
    if (step !== 'queued' && !/\d+:\d\d/.test(line)) said('step-says-step-time-bar', box, `step "${step}" says no time: "${line}"`)
  }

  /* no-canvas-tint: at rest, nothing washes the canvas. A text selection is painted over every selectable block
     and frame it spans (WebKit fills the gaps between them too), so one that reaches the canvas is a tint; and a
     translucent layer laid over most of the window is one unless a named dialog says what it is and how to leave. */
  for (const found of tints(doc, scope, layout)) said('no-canvas-tint', found.el, found.detail)

  /* not-colour-alone: a coloured mark with no words of its own is named, or sits beside words. */
  for (const el of each('[class]')) {
    const cls = el.getAttribute('class') ?? ''
    if (!STATE_COLOUR.test(cls)) continue
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') continue
    if (el.querySelector('svg')) continue
    if ((el.textContent ?? '').trim()) continue
    if (hidden(el, layout) && el.getAttribute('aria-hidden') !== 'true') continue
    if (el.getAttribute('aria-hidden') !== 'true' && (accessibleName(el) || el.getAttribute('title'))) continue
    /* Hidden from readers: the words must be right beside it. */
    const beside = el.parentElement
    const words = beside ? contentText(beside).replace(/\s+/g, ' ').trim() : ''
    const titled = el.getAttribute('title') || beside?.getAttribute('title') || beside?.getAttribute('aria-label')
    if (!words && !titled) said('not-colour-alone', el, `a mark in "${cls.match(STATE_COLOUR)?.[0]?.trim()}" with no words beside it`)
  }

  /* text-once: within one row, dialog or menu, the same sentence is said once. */
  const scopes = new Map()
  for (const el of each('*')) {
    let own = ''
    for (const node of el.childNodes) if (node.nodeType === 3) own += node.textContent
    own = own.replace(/\s+/g, ' ').trim()
    if (own.length < 12) continue
    if (el.closest('[role="tooltip"],.sr-only,script,style,template')) continue
    if (!shown(el)) continue
    /* The row it is in; an update row inside a module's row is that module's row. */
    const row = el.closest(FACT_SCOPES)
    const home = row ? (row.parentElement?.closest('[data-module-row]') ?? row) : null
    if (!home) continue
    const key = mask(own)
    const seen = scopes.get(home) ?? new Map()
    scopes.set(home, seen)
    seen.set(key, [...(seen.get(key) ?? []), el])
  }
  for (const [, seen] of scopes) {
    for (const [text, list] of seen) {
      /* The same words in an element and in one it holds are one saying, not two. */
      const apart = list.filter((one) => !list.some((other) => other !== one && other.contains(one)))
      if (apart.length > 1) said('text-once', apart[1], `"${text.slice(0, 60)}" is said ${apart.length} times`)
    }
  }

  /* no-control-in-control: nothing that can be pressed or focused inside a control whose contents are its name. */
  for (const el of each(WHOLE_CONTROLS.map((role) => `[role="${role}"]`).join(',') + ',button')) {
    if (!shown(el)) continue
    const inner = [...el.querySelectorAll(`${CONTROLS},[tabindex]`)].find((one) => shown(one))
    if (inner) said('no-control-in-control', el, `holds ${where(inner)}`)
  }

  /* dialog-named: a dialog says what it is (aria-label, aria-labelledby or a title). */
  for (const el of each('[role="dialog"],[role="alertdialog"],dialog[open]')) {
    if (!shown(el)) continue
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => doc.getElementById(id)?.textContent?.trim() ?? '').join('')
    if (!by && !el.getAttribute('aria-label')?.trim() && !el.getAttribute('title')?.trim()) said('dialog-named', el, 'a dialog with no name')
  }

  /* owned-roles: a menu holds menu items, a listbox options, a grid rows of cells — nothing else. */
  for (const el of each(Object.keys(OWNS).map((role) => `[role="${role}"]`).join(','))) {
    if (!shown(el)) continue
    const role = /** @type {keyof typeof OWNS} */ (roleOf(el))
    for (const one of notOwned(el, OWNS[role], shown)) said('owned-roles', one, `a ${roleOf(one) ?? one.tagName.toLowerCase()} inside a ${role}, which holds only ${OWNS[role].join(', ')}`)
  }

  /* module-text-is-text: a module's words never become markup. */
  for (const el of each('[data-module-text]')) {
    if (el.children.length > 0) said('module-text-is-text', el, 'a module’s string rendered as elements')
  }

  if (!layout) return out
  const win = doc.defaultView
  if (!win) return out

  /* no-horizontal-overflow: the window never scrolls sideways. */
  const root = doc.documentElement
  if (root.scrollWidth > root.clientWidth + 1) said('no-horizontal-overflow', 'document', `${root.scrollWidth}px wide in a ${root.clientWidth}px window`)

  /* header-*: every header is one row, keeps what it holds inside it, and nothing in it lies on another. */
  for (const header of each('header')) {
    if (!shown(header)) continue
    const box = header.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) continue
    const parts = [...header.querySelectorAll(CONTROLS)].filter((el) => shown(el) && !el.closest('[role="menu"],[role="dialog"],[role="tooltip"]'))
    const rects = parts.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
    for (let i = 0; i < parts.length; i += 1) {
      const r = parts[i].getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) {
        said('header-not-clipped', parts[i], `${Math.round(r.left - box.left)},${Math.round(r.top - box.top)} ${Math.round(r.width)}×${Math.round(r.height)} outside the header's ${Math.round(box.width)}×${Math.round(box.height)}`)
      }
    }
    if (rects.length > 1) {
      const tallest = Math.max(...rects.map((r) => r.height))
      const top = Math.min(...rects.map((r) => r.top))
      const bottom = Math.max(...rects.map((r) => r.bottom))
      if (bottom - top > tallest * 1.6 + 2) said('header-one-row', header, `controls span ${Math.round(bottom - top)}px, a row is ${Math.round(tallest)}px`)
    }
    for (let i = 0; i < parts.length; i += 1) {
      for (let j = i + 1; j < parts.length; j += 1) {
        if (parts[i].contains(parts[j]) || parts[j].contains(parts[i])) continue
        const a = parts[i].getBoundingClientRect()
        const b = parts[j].getBoundingClientRect()
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (w > 1 && h > 1) said('header-no-overlap', parts[j], `overlaps ${where(parts[i])} by ${Math.round(w)}×${Math.round(h)}`)
      }
    }
  }

  /* folded-least-height: a folded container is at least 24 px a row it keeps, so its header holds its 24 px controls. */
  for (const box of each('[data-module][data-fold]')) {
    if (!shown(box)) continue
    const rows = Number(box.getAttribute('data-fold')) === 2 ? 2 : 1
    const tall = box.getBoundingClientRect().height
    if (tall > 0 && tall < 24 * rows - 1) said('folded-least-height', box, `folded to ${rows} row(s) and drawn ${Math.round(tall)}px tall, under ${24 * rows}px`)
  }

  /* kehikko-fits: every container of the kehikko lies inside the canvas, and the document does not scroll. Only on
     the host's page, where there is a kehikko: a module's own page opened in a window is that module's document.
     The area is the canvas's client box, so a scrollbar the canvas grew is not counted as room. Not judged: a
     container that is not shown (the still copy of a kehikko being left, `aria-hidden`; one being prepared,
     `inert`), and a grid `in-motion` — a container in the person's hand follows the pointer, and a fold glides;
     each is judged where it comes to rest, on the next check. */
  for (const canvas of each(KEHIKKO)) {
    if (!shown(canvas)) continue
    const grid = canvas.querySelector('.react-grid-layout')
    if (grid?.classList.contains('in-motion')) continue
    const c = canvas.getBoundingClientRect()
    const left = c.left + canvas.clientLeft
    const top = c.top + canvas.clientTop
    const area = { left, top, right: left + canvas.clientWidth, bottom: top + canvas.clientHeight }
    /* The containers: a `[data-module]` with none above it inside the canvas (a job's bar inside one is not one). */
    const boxes = [...canvas.querySelectorAll('[data-module]')].filter((el) => shown(el) && el.parentElement?.closest('[data-module]')?.closest(KEHIKKO) !== canvas)
    const root = doc.documentElement
    const body = doc.body
    const page = {
      scrollWidth: Math.max(root.scrollWidth, body?.scrollWidth ?? 0),
      scrollHeight: Math.max(root.scrollHeight, body?.scrollHeight ?? 0),
      width: win.innerWidth,
      height: win.innerHeight,
    }
    for (const one of kehikkoFits(area, boxes.map((el) => el.getBoundingClientRect()), page)) said('kehikko-fits', one.at < 0 ? 'document' : boxes[one.at], one.detail)
  }
  return out
}

/* ------------------------------------------------------------------ */
/* In a real browser: after every press, check again.                  */
/* ------------------------------------------------------------------ */

const MENUS = '[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]'
/* A tooltip: the shared one says so (`data-slot`, `src/components/ui/tooltip.tsx`); Radix's own role is there only with an aria-label. */
const TOOLTIP = '[data-slot="tooltip-content"],[role="tooltip"]'
/** The menus open now: a tooltip is drawn in a popper's wrapper too, but a tooltip showing is no menu opening. */
const openMenus = (doc) => [...doc.querySelectorAll(MENUS)].filter((el) => !el.querySelector(TOOLTIP) && !el.closest(TOOLTIP))
/* Everything a person keeps their eye on behind a menu: every control, every landmark and header, every container,
   every breadcrumb. Not only buttons: a crumb, a field or a container that slides is as much a shift. */
const MOVERS = `${CONTROLS},[data-menu],header,footer,nav,main,aside,[data-module],[data-slot="breadcrumb-item"]`

/**
 * Watch a page: check it once it has settled after loading, and again after every pointer or key press,
 * and also check what only an action shows — focus left on the body, a menu that moved what was behind it.
 * `send` gets each violation once (per rule and element). `axe` is run when the page has `window.axe`.
 *
 * @param {Window & typeof globalThis} win
 * @param {(found: Violation[]) => void} send
 */
export function watchUi(win, send) {
  const doc = win.document
  const seen = new Set()
  /** @type {Violation[]} */
  const all = []
  let axeRuns = 0
  const tell = (list) => {
    const fresh = list.filter((one) => {
      const key = `${one.rule}|${one.where}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    if (!fresh.length) return
    all.push(...fresh)
    try {
      send(fresh)
    } catch {
      /* The page outlived its watcher. */
    }
  }

  /* Still moving: a finite animation or transition running (a fade, a fold). An endless one (a sliding bar) never ends. */
  const moving = () =>
    (doc.getAnimations?.() ?? []).some((one) => {
      const timing = one.effect?.getComputedTiming?.()
      return one.playState === 'running' && timing && timing.iterations !== Infinity && timing.endTime !== Infinity
    })

  /* Settled: two frames, then no change to the DOM for 150 ms (at most 1.5 s), then nothing fading or folding (at most 3 s more):
     a box measured mid-fold, or a colour mid-fade, is not the page anyone reads. */
  const settle = () => quiet().then(() => still([], 3000))

  const wait = (ms) => new Promise((done) => setTimeout(done, ms))
  /* Two frames drawn (or a second, in a window that draws none). WebKit's animation clock runs on while the thread is
     held, its styles do not: after a long task a transition is over for `getAnimations` while every computed style is
     still the last drawn frame's, and its events wait for the next one. Only a frame brings the three together. */
  const drawn = () => Promise.race([new Promise((done) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => done(undefined)))), wait(1000)])
  /** Until nothing moves, none of `els` is under anything translucent, and that has been drawn; every 100 ms, for at
      most `ceiling` ms. Whether it came to that. */
  const still = async (els, ceiling) => {
    const at = () => !moving() && !els.some((el) => el.isConnected && translucent(el))
    const until = Date.now() + ceiling
    for (;;) {
      if (at()) {
        await drawn()
        if (at()) return true
      }
      if (Date.now() >= until) return false
      await wait(100)
    }
  }

  const quiet = () =>
    new Promise((done) => {
      let quiet = null
      const end = () => {
        observer.disconnect()
        clearTimeout(cap)
        done(undefined)
      }
      const observer = new win.MutationObserver(() => {
        clearTimeout(quiet)
        quiet = setTimeout(end, 150)
      })
      const cap = setTimeout(end, 1500)
      win.requestAnimationFrame(() =>
        win.requestAnimationFrame(() => {
          observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
          quiet = setTimeout(end, 150)
        }),
      )
    })

  /* A read of the page by axe takes a while (most of a second in WebKit), and the page does not stop for it: a pointer
     that moved on starts a fade (focus mode's header revealing or hiding) half way through, and axe reads the text's
     colour blended with what is behind it — a contrast that no still page has. A read is kept only when nothing began to
     move while it ran (`transitionrun`, `animationstart`: the events, not a time, and waited for until a frame is
     drawn); one that saw something move is read again once the page is still. Bounded: a page that keeps moving is read
     at most three times, and what the last read found is said, with "did not settle": never skipped.
     A read also waits, before it starts, until nothing is fading or folding (`moving`, at most 3 s): a fade already
     running when axe began sends no event, and one that ended before axe did was read mid-way. And a contrast found on
     words under something not yet opaque (an ancestor's computed opacity under 1: two containers fading in on
     place-in-gaps were read at 2%, #050505 on black) is read again once that is opaque, waited for at most 2 s; still
     translucent on the last read, it is what a person sees, and is kept. */
  const MOTION = ['transitionrun', 'animationstart']
  /** Something between `el` and the page is drawn translucent: its own or an ancestor's computed opacity under 1. */
  const translucent = (el) => {
    for (let up = el; up && up.nodeType === 1; up = up.parentElement) {
      const opacity = Number.parseFloat(win.getComputedStyle(up).opacity)
      if (!Number.isNaN(opacity) && opacity < 1) return true
    }
    return false
  }
  /** Whether an element is in a module's container while that container's cover is up (`module-cover`). */
  const covered = (/** @type {Element | null} */ el) => Boolean(el?.closest?.('[data-module]')?.querySelector('[data-testid="module-cover"]'))
  const runAxe = async (again = 0) => {
    const axe = /** @type {any} */ (win).axe
    if (!axe || (again === 0 && axeRuns >= 12)) return
    if (again === 0) axeRuns += 1
    const saw = () => {
      moved = true
    }
    /* Still moving after the wait: what axe reads is in passing, whatever begins or not. */
    let moved = !(await still([], 3000))
    for (const kind of MOTION) doc.addEventListener(kind, saw, true)
    try {
      /* What a modal menu or dialog hides while it is open (`aria-hidden` and `data-aria-hidden` on everything else,
         the focus held inside it) is read when it is not hidden, not as "hidden but focusable". */
      /* `elementRef`: the element itself, described as every other rule describes one — never axe's selector, whose ids
         change from run to run and which no longer finds an element that went away (a picker that closed). */
      const result = await axe.run({ include: [doc], exclude: [['[data-aria-hidden]']] }, { resultTypes: ['violations'], iframes: false, elementRef: true })
      /* Which of them were under a module's cover as they were read, not two frames later. */
      const under = new Set(result.violations.flatMap((one) => one.nodes.map((node) => node.element)).filter(covered))
      await drawn()
      for (const kind of MOTION) doc.removeEventListener(kind, saw, true)
      const unsettled = moved || moving()
      if (unsettled && again < 2) {
        await settle()
        return runAxe(again + 1)
      }
      const fading = result.violations
        .filter((one) => one.id === 'color-contrast' && (one.impact === 'serious' || one.impact === 'critical'))
        .flatMap((one) => one.nodes.map((node) => node.element).filter((el) => el && !under.has(el) && translucent(el)))
      if (fading.length && again < 2) {
        await still(fading, 2000)
        return runAxe(again + 1)
      }
      const found = []
      for (const one of result.violations) {
        if (one.impact !== 'serious' && one.impact !== 'critical') continue
        for (const node of one.nodes) {
          const el = node.element ?? null
          /* A container whose module cover is up ("Connecting…") is in passing: the cover fades over its header, and a
             contrast read then blends the two, which no settled page shows. Its contrast is read once the cover is gone. */
          if (one.id === 'color-contrast' && under.has(el)) continue
          /* A contrast finding says its colours and ratio (axe's own words), so a run says what to change. */
          const measured = one.id === 'color-contrast' ? (node.any?.[0]?.message ?? '') : ''
          found.push(violation(`axe:${one.id}`, el ?? axeSaid(node.target?.[0]), `${one.impact}: ${one.help}${measured ? ` — ${measured}` : ''}${unsettled ? '; the page did not settle in three reads' : ''}`))
        }
      }
      tell(found)
    } catch {
      /* axe could not read this state; the next one is read again. */
    } finally {
      for (const kind of MOTION) doc.removeEventListener(kind, saw, true)
    }
  }

  /* The last time the window changed size: a grid lays out again for a new size a few frames later, and a check that
     reads in between sees the containers still at the old size (fill-to-bottom's twelve columns, drawn 747 px tall in a
     460 px canvas right after 1280×823 became 1280×520). */
  let resizedAt = 0
  win.addEventListener?.('resize', () => {
    resizedAt = Date.now()
  })
  const fitsCheck = (list) => list.some((one) => one.rule === 'kehikko-fits')
  /* kehikko-fits is judged where the layout comes to rest: a container found outside the canvas is measured again every
     100 ms, for at most 2 s. Laid out to fit by then, nothing is said. Still outside, it is said, and never skipped — and
     when the window was still changing size, the finding says the layout did not settle. */
  const check = async () => {
    try {
      const began = Date.now()
      let found = checkUi(doc, { layout: true })
      for (let waited = 0; waited < 2000 && fitsCheck(found); waited += 100) {
        await wait(100)
        found = checkUi(doc, { layout: true })
      }
      const unsettled = resizedAt > 0 && began - resizedAt < 2000
      tell(unsettled ? found.map((one) => (one.rule === 'kehikko-fits' ? { ...one, detail: `${one.detail}; did not settle within 2 s of the window changing size` } : one)) : found)
    } catch (error) {
      tell([violation('checker', 'document', String(error))])
    }
  }

  /** @typedef {{ control: Element | null, controlSaid: string, controlIs: Violation | null, keyboard: boolean, menus: number, rects: Map<Element, DOMRect>, cut?: { rects: Map<Element, DOMRect>, menus: Element[] } }} Press */
  /** @type {null | Press} */
  let pressed = null
  /** Presses whose check is still to run: the next press ends what each of them is judged on (`cut`). */
  /** @type {Set<Press>} */
  const pending = new Set()
  let queue = Promise.resolve()

  const before = (event, keyboard) => {
    if (!event.isTrusted) return
    /* What an earlier press is judged on ends here: what this press does (a row opened, a module added and scrolled to)
       is this press's, not the earlier menu's. */
    for (const one of pending) {
      if (one.cut) continue
      one.cut = { rects: new Map([...one.rects.keys()].filter((el) => el.isConnected).map((el) => [el, el.getBoundingClientRect()])), menus: openMenus(doc) }
    }
    const target = /** @type {Element | null} */ (event.target instanceof win.Element ? event.target : null)
    const control = target?.closest(CONTROLS) ?? null
    const measure = () => {
      const rects = new Map()
      let n = 0
      for (const el of doc.querySelectorAll(MOVERS)) {
        if (n > 800) break
        if (el.closest(MENUS)) continue
        const r = el.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) continue
        rects.set(el, r)
        n += 1
      }
      return rects
    }
    const menus = openMenus(doc).length
    const press = { control, controlSaid: control ? where(control) : '', controlIs: control ? violation('focus-not-lost', control, '') : null, keyboard, menus, rects: measure() }
    pressed = press
    /* "Before" is the last frame before the menu appeared, not the moment of the press: what moved between the press and
       the menu (a module's header menus arriving, a label updating) was not moved by the menu. Measured again every frame
       until a menu is there, for at most 2 s. */
    const until = Date.now() + 2000
    const again = () => {
      if (openMenus(doc).length > menus || Date.now() > until) return
      press.rects = measure()
      win.requestAnimationFrame(again)
    }
    win.requestAnimationFrame?.(again)
  }

  const after = (event) => {
    if (!event.isTrusted || !pressed) return
    const was = pressed
    pressed = null
    pending.add(was)
    queue = queue.then(async () => {
      await settle()
      await check()
      const found = []
      /* focus-not-lost: after pressing a control, focus is somewhere, not on the body. Focus handed to a module's frame
         lands there later than the DOM settles (the frame's window is focused across processes, and a menu's close
         moves focus after its exit animation), so the body is waited out for up to 2 s before it counts: what is
         judged is where focus comes to rest, never a moment on the way. */
      const onBody = () => {
        const active = doc.activeElement
        return !active || active === doc.body || active === doc.documentElement
      }
      if (was.control && (was.keyboard || !was.control.isConnected)) {
        for (let waited = 0; waited < 2000 && onBody(); waited += 50) await new Promise((done) => setTimeout(done, 50))
      }
      if (was.control && onBody() && (was.keyboard || !was.control.isConnected)) {
        found.push({ ...(/** @type {Violation} */ (was.controlIs)), detail: was.control.isConnected ? 'focus went to the body after a key press' : 'the pressed control went away and focus went to the body' })
      }
      /* menu-no-layout-shift: a menu that opened moved nothing behind it. */
      pending.delete(was)
      const menus = was.cut?.menus ?? openMenus(doc)
      if (menus.length > was.menus) {
        for (const [el, r] of was.rects) {
          if (was.cut ? !was.cut.rects.has(el) : !el.isConnected) continue
          if (el.closest(MENUS)) continue
          const now = was.cut?.rects.get(el) ?? el.getBoundingClientRect()
          if (now.width === 0 && now.height === 0) continue
          const moved = Math.max(Math.abs(now.left - r.left), Math.abs(now.top - r.top), Math.abs(now.width - r.width), Math.abs(now.height - r.height))
          if (moved > 1) {
            const opened = [...menus].map((one) => where(one)).join(', ')
            const how = `x ${Math.round(now.left - r.left)}, y ${Math.round(now.top - r.top)}, w ${Math.round(now.width - r.width)}, h ${Math.round(now.height - r.height)}`
            found.push(violation('menu-no-layout-shift', el, `moved ${Math.round(moved)}px (${how}) when ${opened} opened from ${was.controlSaid || 'a press'}`))
            break
          }
        }
        await runAxe()
      }
      tell(found)
    })
  }

  doc.addEventListener('pointerdown', (event) => before(event, false), true)
  doc.addEventListener('keydown', (event) => {
    if (['Enter', ' ', 'Escape', 'ArrowDown', 'ArrowUp', 'Tab'].includes(event.key)) before(event, true)
  }, true)
  doc.addEventListener('click', after, true)
  doc.addEventListener('keyup', after, true)

  const first = async () => {
    await settle()
    await check()
    await runAxe()
  }
  queue = queue.then(first)

  return {
    /** Wait for whatever is pending, check once more, and hand over everything found on this page. */
    async flush() {
      await queue
      await settle()
      await check()
      return all.slice()
    },
    found: () => all.slice(),
  }
}
