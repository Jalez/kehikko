import assert from 'node:assert/strict'

// Sample in the page so the bridge to Bun cannot miss a short glide.
function watchSwitch(reverseTo) {
  const box = (name) => document.querySelector('[data-frame="kehikot.' + name + '"]')
  const alpha = box('alpha')
  const start = alpha.getBoundingClientRect().left
  const samples = window.switchSamples = { start, positions: [], lost: false, reversed: false, betaFaded: false, betaInteractive: false }
  function tick() {
    samples.lost ||= box('alpha') !== alpha || getComputedStyle(alpha).opacity !== '1'
    const left = alpha.getBoundingClientRect().left
    samples.positions.push(left)
    const beta = box('beta')
    if (beta && !reverseTo) {
      const style = getComputedStyle(beta)
      if (+style.opacity > 0 && +style.opacity < 1) {
        samples.betaFaded = true
        samples.betaInteractive ||= style.pointerEvents !== 'none'
      }
    }
    if (reverseTo && !samples.reversed && left < start - 2) {
      samples.reversed = true
      document.querySelector(reverseTo).click()
    }
    if (!samples.stop) requestAnimationFrame(tick)
  }
  tick()
}

async function ready(page, right, reverse = false) {
  await page.waitForFunction(({ right, reverse }) => {
    const box = (name) => document.querySelector('[data-frame="kehikot.' + name + '"]')
    const active = (node) => node && getComputedStyle(node).pointerEvents === 'auto' && getComputedStyle(node).opacity === '1'
    const other = box(right ? 'beta' : 'gamma')
    const retained = box('alpha')
    return (!reverse || window.switchSamples.reversed) && !document.querySelector('[data-glide]') &&
      active(retained) && active(box(right ? 'gamma' : 'beta')) &&
      (!other || (getComputedStyle(other).pointerEvents === 'none' && getComputedStyle(other).opacity === '0')) &&
      (retained.getBoundingClientRect().left > innerWidth / 3) === right
  }, { right, reverse }, { timeout: 15000 })
}

async function inView(page, edge) {
  await page.waitForFunction((edge) => {
    const track = document.querySelector('[data-kehikko-reel-track]')
    const item = [...track.querySelectorAll('button[data-kehikko-id]')].at(edge)
    const bounds = track.getBoundingClientRect()
    const rect = item.getBoundingClientRect()
    return item.getAttribute('aria-current') === 'true' && rect.width > 0 &&
      rect.left >= Math.max(0, bounds.left) - 1 && rect.right <= Math.min(innerWidth, bounds.right) + 1
  }, edge, { timeout: 5000 })
}

export function switching(page, standin) {
  const footer = page.getByTestId('app-footer')
  const track = footer.locator('[data-kehikko-reel-track]')
  const buttons = track.locator('button[data-kehikko-id]')
  const current = track.locator('button[aria-current="true"]')
  const button = (id) => 'button[data-kehikko-id="' + id + '"]'
  const review = track.getByRole('group', { name: 'Review', exact: true })
  const reviewRow = review.locator('[data-footer-scroll-row]')
  let first, second, alpha, original

  async function settled(reverse = false) {
    await ready(page, true, reverse)
    await standin('kehikot.gamma')
    assert.equal(await current.getAttribute('data-kehikko-id'), String(second))
    assert.equal(await alpha.evaluate(() => window.keptThroughSwitch), true, 'Alpha reloaded')
    const samples = await page.evaluate(() => {
      window.switchSamples.stop = true
      return window.switchSamples
    })
    assert.equal(samples.lost, false, 'Alpha was hidden or replaced')
    return samples
  }

  async function checkMotion(expected) {
    const { start, positions, betaFaded, betaInteractive } = await settled()
    assert.equal(betaInteractive, false, 'Departing Beta still took input')
    if (expected) assert.ok(betaFaded, 'Beta did not fade out')
    const end = await page.locator('[data-frame="kehikot.alpha"]').evaluate((node) => node.getBoundingClientRect().left)
    assert.equal(positions.some((x) => x > start + 2 && x < end - 2), expected, JSON.stringify(positions))
  }

  return {
    reduceMotion: () => page.emulateMedia({ reducedMotion: 'reduce' }),
    rememberAlpha: async (ids) => {
      first = ids.first
      second = ids.second
      alpha = await standin('kehikot.alpha')
      await standin('kehikot.beta')
      await ready(page, false)
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
      await alpha.evaluate(() => { window.keptThroughSwitch = true })
    },
    dragName: async () => {
      original = await buttons.allTextContents()
      const before = original[0] === await current.textContent()
      const box = await current.boundingBox()
      await track.locator(button(second)).hover()
      await page.mouse.down()
      await page.mouse.move(box.x + (before ? 3 : box.width - 3), box.y + box.height / 2, { steps: 8 })
      await track.locator('[data-insert="' + (before ? 'before' : 'after') + '"]').waitFor()
      await page.mouse.up()
    },
    savedNames: async () => {
      const expected = [...original].reverse()
      assert.deepEqual(await buttons.allTextContents(), expected)
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
      assert.equal(await page.getByRole('menu').count(), 0)
      await page.reload()
      await track.locator(button(second)).waitFor()
      assert.deepEqual(await buttons.allTextContents(), expected)
    },
    restoreNames: async () => {
      await current.press(original[0] === await current.textContent() ? 'Alt+ArrowLeft' : 'Alt+ArrowRight')
      assert.deepEqual(await buttons.allTextContents(), original)
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
    },
    footerCaret: async () => {
      for (const id of [first, second]) {
        const item = track.locator(`[data-kehikko-item="${id}"]`)
        const trigger = item.locator(`[data-kehikko-menu="${id}"]`)
        const caret = trigger.locator('svg.lucide-chevron-up')
        await page.mouse.move(1, 1)
        const width = await item.evaluate(node => node.offsetWidth)
        assert.equal(await caret.evaluate(node => getComputedStyle(node).opacity), '0')
        for (const target of [item.locator(button(id)), trigger]) {
          await target.hover()
          assert.equal(await caret.evaluate(node => getComputedStyle(node).opacity), '1')
          assert.equal(await item.evaluate(node => node.offsetWidth), width)
          const colors = await item.evaluate(node => [node, ...node.querySelectorAll('button')]
            .map(part => getComputedStyle(part).backgroundColor))
          assert.notEqual(colors[0], 'rgba(0, 0, 0, 0)')
          assert.deepEqual(colors.slice(1), ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'])
        }
      }
      await page.mouse.move(1, 1)
    },
    cancelDelete: async () => {
      await track.locator(`[data-kehikko-menu="${second}"]`).press('Enter')
      const remove = page.getByRole('menuitem', { name: 'Delete', exact: true })
      await remove.waitFor()
      const caret = track.locator(`[data-kehikko-menu="${second}"] svg`)
      assert.equal(await caret.evaluate(node => getComputedStyle(node).opacity), '1')
      await remove.click()
      await page.getByRole('menuitem', { name: /Confirm delete/ }).waitFor()
      await page.keyboard.press('Escape')
    },
    menuReturned: async () => {
      await page.waitForFunction((id) => document.activeElement?.dataset.kehikkoMenu === String(id), second)
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
      assert.equal(await track.locator(button(second)).count(), 1)
      assert.equal(await track.locator(`[data-kehikko-menu="${second}"] svg`).evaluate(node => getComputedStyle(node).opacity), '1')
    },
    secondSettings: async () => {
      await track.locator(`[data-kehikko-menu="${second}"]`).click()
      await page.getByRole('menuitem', { name: /^Settings/ }).click()
    },
    secondName: async () => {
      const field = page.locator('#kehikko-settings-name')
      assert.equal(await field.inputValue(), await track.locator(button(second)).textContent())
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
    },
    saveSecond: async () => {
      await track.locator(`[data-kehikko-menu="${second}"]`).click()
      await page.locator('[data-save-layout-item]').click()
    },
    secondLayout: async () => {
      await page.waitForFunction(() => document.getElementById('save-layout-name')?.value === 'Review')
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
    },
    duplicateSecond: async () => {
      await page.keyboard.press('Escape')
      await page.locator('[data-save-layout]').waitFor({ state: 'hidden' })
      await track.locator(`[data-kehikko-menu="${second}"]`).click()
      await page.locator('[data-duplicate-kehikko-item]').click()
    },
    secondCopy: async () => {
      assert.equal(await page.locator('#duplicate-name').inputValue(), 'Review (copy)')
      assert.equal(await track.locator(button(first)).count(), 1)
      assert.equal(await track.locator(button(second)).count(), 1)
    },
    groupFooter: async ({ key, keys }) => {
      first = await current.getAttribute('data-kehikko-id')
      const membership = Object.fromEntries(keys.filter(([id]) => id !== first).map(([, item]) => [item, 'Review']))
      await page.evaluate(({ key, membership }) => {
        localStorage.setItem(key, JSON.stringify({ enabled: true, names: ['Review'], membership }))
      }, { key, membership })
      await page.reload()
      await reviewRow.waitFor()
      await reviewRow.hover()
      await page.mouse.wheel(160, 0)
    },
    scrolledRow: async () => {
      await page.waitForFunction(() => document.querySelector('[data-footer-scroll-row]')?.scrollLeft > 0)
      assert.equal(await current.getAttribute('data-kehikko-id'), first)
      assert.equal(await footer.evaluate(node => node.scrollWidth <= node.clientWidth), true)
    },
    wheelLabel: async () => {
      second = await review.locator('[data-kehikko-id]').first().getAttribute('data-kehikko-id')
      await review.locator('[title="Review"]').hover()
      await page.mouse.wheel(80, 0)
    },
    groupedMenu: async () => {
      await track.locator(button(second) + '[aria-current="true"]').waitFor()
      const trigger = review.locator('[data-kehikko-menu]').last()
      const id = await trigger.getAttribute('data-kehikko-menu')
      assert.notEqual(id, second)
      await trigger.click()
      await page.locator(`[data-kehikko-settings-row="${id}"]`).waitFor()
      assert.equal(await current.getAttribute('data-kehikko-id'), second)
    },
    clickSecond: async () => {
      await page.evaluate(watchSwitch)
      await track.locator(button(second)).click()
    },
    glided: () => checkMotion(true),
    reverseSwitch: async () => {
      await page.evaluate(watchSwitch, button(second))
      await track.locator(button(first)).click()
    },
    secondSettled: async () => { await settled(true) },
    wheelSecond: async () => {
      const ids = await buttons.evaluateAll((items) => items.map((item) => Number(item.dataset.kehikkoId)))
      assert.equal(Math.abs(ids.indexOf(second) - ids.indexOf(first)), 1)
      await footer.hover()
      await page.evaluate(watchSwitch)
      await page.mouse.wheel(ids.indexOf(second) > ids.indexOf(first) ? 80 : -80, 0)
    },
    instant: () => checkMotion(false),
    narrowFooter: async () => {
      await page.setViewportSize({ width: 480, height: 800 })
      await page.waitForFunction(() => {
        const track = document.querySelector('[data-kehikko-reel-track]')
        return track && track.scrollWidth > track.clientWidth
      })
    },
    endKey: () => current.press('End'),
    lastVisible: () => inView(page, -1),
    rightKey: () => page.keyboard.press('ArrowRight'),
    firstVisible: () => inView(page, 0),
  }
}
