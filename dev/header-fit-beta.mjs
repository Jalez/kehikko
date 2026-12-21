/** gh#1064: the regular width sweep waits 250ms, long after ResizeObserver has replaced the row. */
export async function driveBetaResize(page, kind, scheme, { measure, say, failures }) {
  const viewport = page.viewportSize()
  const beta = page.locator('[data-module="kehikot.beta"]')
  const header = beta.locator('header.container-grip')
  const remove = header.locator('[data-remove-button]')
  const run = `${kind} ${scheme} Beta 1400×900`
  await page.setViewportSize({ width: 1400, height: 900 })
  const before = await beta.getAttribute('style')
  try {
    // One 15px step like the SE drag in pages-take-input. The frame adds two border pixels.
    await beta.evaluate((box) => {
      box.style.setProperty('width', '235px', 'important')
      box.style.setProperty('max-width', '235px', 'important')
    })
    await header.hover({ timeout: 6000 })
    await remove.waitFor({ state: 'visible', timeout: 6000 })
    // Force layout in the resize task itself, before the observer can replace the old controls.
    const result = await beta.evaluate((box) => {
      const grip = box.querySelector('header.container-grip')
      const button = grip.querySelector('[data-remove-button]')
      const from = grip.getBoundingClientRect().width
      box.style.setProperty('width', '220px', 'important')
      box.style.setProperty('max-width', '220px', 'important')
      const bounds = grip.getBoundingClientRect()
      const over = button.getClientRects().length ? button.getBoundingClientRect().right - bounds.right : 0
      return { from, width: bounds.width, over }
    })
    const { from, width, over } = result
    if (from !== 233 || width !== 218) throw new Error(`expected 233 → 218px, got ${from} → ${width}px`)
    if (over > 0.5) throw new Error(`remove extends ${over}px beyond the 218px header during resize`)
    await remove.waitFor({ state: 'detached', timeout: 6000 })
    const { bad, state } = await page.evaluate(measure, 'kehikot.beta')
    if (state.width !== 218 || bad.length) throw new Error(`settled at ${state.width}px: ${bad.join(', ')}`)
    await header.locator('[data-menu="more"]').click({ timeout: 6000 })
    await page.locator('[data-frame="remove"]').waitFor({ timeout: 6000 })
    say(`ok   ${run}: ${from} → 218px, remove fits and moves into More`)
  } catch (error) {
    failures.push(`${run}: ${error.message}`)
  } finally {
    await page.keyboard.press('Escape')
    await beta.evaluate((box, style) => {
      if (style === null) box.removeAttribute('style')
      else box.setAttribute('style', style)
    }, before)
    await page.setViewportSize(viewport)
  }
}
