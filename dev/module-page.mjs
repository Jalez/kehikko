/*
 * A module's page on a scratch host, for a driver that presses in it.
 *
 * A page is framed hidden, under its cover, until the host has greeted it and heard it answer, and
 * WebKit takes seconds over that on a busy machine. The page itself cannot say: it reads “greeted” before
 * its answer is heard, and Playwright does not see what the HOST has on top of a frame on another
 * origin, so a press then lands on the cover and nothing happens.
 */

/**
 * Where `locator`, in the module's page `frame`, can be pressed: greeted, drawn still, and the frame the
 * topmost thing at that spot of the host's page. Throws what was there instead.
 */
export async function untilPressable(page, frame, locator, ms = 30_000) {
  await locator.waitFor({ state: 'visible', timeout: ms })
  let was = null
  let lately = 'nothing was read'
  for (const until = Date.now() + ms; Date.now() < until; await page.waitForTimeout(100)) {
    const greeted = await frame.locator('#greeted').innerText()
    const at = await locator.boundingBox()
    const top = at && (await page.evaluate(([x, y]) => ((hit) => (hit ? `${hit.outerHTML.slice(0, 200)}${hit.tagName === 'IFRAME' ? '' : ` saying “${(hit.textContent ?? '').trim().slice(0, 80)}”`}` : 'nothing'))(document.elementFromPoint(x, y)), [at.x + Math.min(10, at.width / 2), at.y + at.height / 2]))
    lately = `${greeted}, at ${JSON.stringify(at)}, on top ${top}`
    const ready = greeted === 'greeted' && !!top?.startsWith('<iframe')
    if (ready && was && was.x === at.x && was.y === at.y && was.width === at.width) return at
    was = ready ? at : null
  }
  throw new Error(`the module’s page could not be pressed in ${ms / 1000} s: ${lately}`)
}
