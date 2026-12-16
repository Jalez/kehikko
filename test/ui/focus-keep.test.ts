import { Window } from 'happy-dom'
import { expect, test } from 'bun:test'

import { keepFocus } from '../../src/lib/focusKeep.ts'

/*
 * `focus-not-lost` (docs/ui-rules.md): after a press, focus never comes to rest on the body. Each case below is one
 * of the presses gh#845 found leaving it there, drawn as the DOM it leaves, pressed, and held to where focus lands.
 */

const TIMES = { start: 5, every: 5, until: 60 }
const rest = () => new Promise((done) => setTimeout(done, 90))

function page(html: string) {
  const win = new Window({ url: 'http://localhost/' })
  const doc = win.document as unknown as Document
  doc.body.innerHTML = html
  const stop = keepFocus(doc, TIMES)
  const el = (selector: string) => doc.querySelector(selector) as HTMLElement
  const press = (selector: string, then: () => void, keyboard = false) => {
    const target = el(selector)
    target.focus()
    if (keyboard) target.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event)
    else target.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true }) as unknown as Event)
    then()
    if (doc.activeElement !== doc.body && !doc.activeElement?.isConnected) (doc.activeElement as HTMLElement | null)?.blur()
    target.blur()
    target.dispatchEvent(new win.Event(keyboard ? 'keyup' : 'click', { bubbles: true }) as unknown as Event)
    doc.dispatchEvent(new win.Event(keyboard ? 'keyup' : 'click', { bubbles: true }) as unknown as Event)
  }
  return { doc, el, press, stop }
}

const CANVAS = '<main data-focus-home=""><p>canvas</p></main>'

test("an item of a module's ⋯ menu that closes it: focus goes back to the menu's trigger", async () => {
  const { doc, el, press, stop } = page(`
    <header><button id="more" aria-controls="m1">⋯</button></header>${CANVAS}
    <div data-radix-popper-content-wrapper><div role="menu" id="m1"><div role="menuitem" id="item" tabindex="-1">Present</div>
      <div data-testid="scope-control"><input id="scope" /></div></div></div>`)
  const seen = { quiet: false }
  el('#more').addEventListener('focus', () => {
    seen.quiet = el('#more').hasAttribute('data-quiet-focus')
  })
  press('#item', () => el('[data-radix-popper-content-wrapper]').remove())
  await rest()
  expect(doc.activeElement?.id).toBe('more')
  /* Focus put back raises no tooltip (`Hint.tsx`), and the mark does not stay. */
  expect(seen.quiet).toBe(true)
  expect(el('#more').hasAttribute('data-quiet-focus')).toBe(false)
  stop()
})

test("the scope field in the ⋯ menu, by the keyboard: focus goes back to the menu's trigger", async () => {
  const { doc, el, press, stop } = page(`
    <header><button id="more" aria-controls="m1">⋯</button></header>${CANVAS}
    <div data-radix-popper-content-wrapper><div role="menu" id="m1"><div data-testid="scope-control"><input id="scope" /></div></div></div>`)
  press('#scope', () => el('[data-radix-popper-content-wrapper]').remove(), true)
  await rest()
  expect(doc.activeElement?.id).toBe('more')
  stop()
})

test('a space row deleted in the space picker: focus goes to the next row in place', async () => {
  const { doc, el, press, stop } = page(`${CANVAS}
    <div role="dialog" id="picker"><nav><button id="up">back up to Root</button></nav>
      <ul id="rows"><li id="r1"><button id="del">delete Results</button></li><li><button id="next">Design</button></li></ul></div>`)
  press('#del', () => el('#r1').remove())
  await rest()
  expect(doc.activeElement?.id).toBe('next')
  stop()
})

test('going into a space, or back up to Root: focus stays in the picker', async () => {
  const { doc, el, press, stop } = page(`${CANVAS}
    <div role="dialog" id="picker"><input id="search" /><div id="list"><button id="into">go into Results</button></div></div>`)
  press('#into', () => {
    el('#list').innerHTML = '<button id="first">Charts</button>'
  })
  await rest()
  expect(['search', 'first']).toContain(doc.activeElement?.id ?? '')
  stop()
})

test('Forward by the keyboard at the end of the history: focus goes to Back', async () => {
  const { doc, el, press, stop } = page(`<header data-testid="bar"><span><button id="back">Back</button><button id="fwd">Forward</button></span></header>${CANVAS}`)
  press('#fwd', () => el('#fwd').setAttribute('disabled', ''), true)
  await rest()
  expect(doc.activeElement?.id).toBe('back')
  stop()
})

test('Go back, and the close of a notice: the mark goes, and focus goes to the canvas', async () => {
  const { doc, el, press, stop } = page(`<div id="app">${CANVAS}<div id="lines"><div role="status" id="mark"><button id="go">Go back</button><button>Close</button></div></div></div>`)
  press('#go', () => el('#mark').remove())
  await rest()
  expect(doc.activeElement?.hasAttribute('data-focus-home')).toBe(true)
  /* Not a stop for Tab once it lets go. */
  ;(doc.activeElement as HTMLElement).blur()
  expect(el('main').hasAttribute('tabindex')).toBe(false)
  stop()
})

test("a dialog a module opened (Open, Later, Close): with no trigger to go back to, the canvas", async () => {
  const { doc, el, press, stop } = page(`<div id="app">${CANVAS}</div><div id="portal"><div role="dialog" id="d"><button id="later">Later</button></div></div>`)
  press('#later', () => el('#portal').remove())
  await rest()
  expect(doc.activeElement?.hasAttribute('data-focus-home')).toBe(true)
  stop()
})

test('Next kehikko by the keyboard, at the last one: focus stays in the footer', async () => {
  const { doc, el, press, stop } = page(`${CANVAS}<footer data-testid="app-footer"><div role="group"><button id="prev">Previous</button><button id="next">Next kehikko: B</button></div></footer>`)
  press('#next', () => el('#next').setAttribute('disabled', ''), true)
  await rest()
  expect(doc.activeElement?.id).toBe('prev')
  stop()
})

test('what a control declares wins, and focus put somewhere on purpose is left there', async () => {
  const { doc, el, press, stop } = page(`${CANVAS}<button id="there">There</button><div data-focus-return="#there"><button id="gone">Gone</button></div><button id="elsewhere">x</button>`)
  press('#gone', () => el('#gone').remove())
  await rest()
  expect(doc.activeElement?.id).toBe('there')
  press('#there', () => el('#elsewhere').focus())
  await rest()
  expect(doc.activeElement?.id).toBe('elsewhere')
  stop()
})

test('a pointer press on a control that stays is not moved (only a key press or a control that went away)', async () => {
  const { doc, press, stop } = page(`${CANVAS}<button id="stays">Stays</button>`)
  press('#stays', () => {})
  await rest()
  expect(doc.activeElement).toBe(doc.body)
  stop()
})
