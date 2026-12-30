import assert from 'node:assert/strict'

// Use the scratch host's Vite transforms and styles, with a recording press handler.
export async function driveHeaderOptions(browser, url, kind) {
  for (const touch of [false, true]) {
    const page = await browser.newPage({ hasTouch: touch })
    page.setDefaultTimeout(8000)
    try {
      await page.goto(new URL('/dev/header-options.html', url).href)
      const row = page.locator('[data-option="b"]')
      const remove = row.locator('[aria-label="Delete Second"]')
      const form = page.locator('[data-option-form]')
      const cancel = form.getByRole('button', { name: 'Cancel' })
      const press = target => touch ? target.tap() : target.click()
      const calls = () => page.evaluate(() => window.calls)
      const selected = { item: 'view', value: 'b' }
      const deleted = { ...selected, optionAction: 'delete', token: 'rev' }

      if (!touch) {
        // A release over a nested action without its own down can make Radix
        // select on pointerup. Going the other way can click the common row.
        await page.locator('[data-option="a"]').hover()
        await page.mouse.down()
        await remove.hover()
        await page.mouse.up()
        assert.deepEqual(await calls(), [], 'released over Delete')
        await remove.hover()
        await page.mouse.down()
        await row.getByText('Second', { exact: true }).hover()
        await page.mouse.up()
        assert.deepEqual(await calls(), [], 'dragged off Delete')
      }

      await press(row.locator('[aria-label="Edit Second"]'))
      await form.locator('input').waitFor()
      await press(cancel)
      await row.waitFor()
      assert.deepEqual(await calls(), [], 'cancelled edit')

      for (const confirm of [false, true]) {
        await press(remove)
        await form.getByRole('alert').waitFor()
        assert.deepEqual(await calls(), [], 'opened Delete')
        await press(confirm ? form.getByRole('button', { name: 'Delete' }) : cancel)
        await row.waitFor()
        assert.deepEqual(await calls(), confirm ? [deleted] : [], 'closed Delete')
      }
      await press(row.getByText('Second', { exact: true }))
      assert.deepEqual(await calls(), [deleted, selected], 'ordinary selection after Delete')
      await page.goto(new URL('/dev/header-options.html?nested', url).href)
      await press(page.locator('[data-nested]'))
      await press(remove)
      await press(form.getByRole('button', { name: 'Delete' }))
      const why = page.locator('[data-slot="dropdown-menu-sub-content"] [data-why="view"]')
      await why.waitFor()
      assert.equal(await why.innerText(), 'Wait for the previous change to finish.')
      assert.ok(await why.evaluate(el => new Promise(resolve => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect()
          resolve(entry.intersectionRatio > 0.95)
        })
        observer.observe(el)
      })), 'refusal visible without scrolling back')
      assert.deepEqual(await calls(), [deleted], 'refused Delete')
      console.log(`ok  ${kind} ${touch ? 'touch' : 'mouse'}: nested menu actions stay separate from selection`)
    } finally {
      await page.close()
    }
  }
}

export function foldTooltipGap(page, id) {
  return page.evaluate((id) => {
    const a = document.querySelector(`[data-module="${id}"] header.container-grip [data-tour="fold"]`).getBoundingClientRect()
    const b = document.querySelector('[data-slot="tooltip-content"]').getBoundingClientRect()
    return Math.round(Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom))
  }, id)
}
