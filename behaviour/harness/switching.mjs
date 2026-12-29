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

export function switching(page, standin) {
  const footer = page.getByTestId('app-footer')
  const track = footer.locator('[data-kehikko-reel-track]')
  const buttons = track.locator('button[data-kehikko-id]')
  const current = track.locator('button[aria-current="true"]')
  const button = (id) => 'button[data-kehikko-id="' + id + '"]'
  let first, second, alpha

  async function ready(right, reverse = false) {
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

  async function settled(reverse = false) {
    await ready(true, reverse)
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

  async function inView(edge) {
    await page.waitForFunction((edge) => {
      const track = document.querySelector('[data-kehikko-reel-track]')
      const item = [...track.querySelectorAll('button[data-kehikko-id]')].at(edge)
      const bounds = track.getBoundingClientRect()
      const rect = item.getBoundingClientRect()
      return item.getAttribute('aria-current') === 'true' && rect.width > 0 &&
        rect.left >= Math.max(0, bounds.left) - 1 && rect.right <= Math.min(innerWidth, bounds.right) + 1
    }, edge, { timeout: 5000 })
  }

  return {
    reduceMotion: () => page.emulateMedia({ reducedMotion: 'reduce' }),
    rememberAlpha: async (ids) => {
      first = ids.first
      second = ids.second
      alpha = await standin('kehikot.alpha')
      await standin('kehikot.beta')
      await ready(false)
      assert.equal(await current.getAttribute('data-kehikko-id'), String(first))
      await alpha.evaluate(() => { window.keptThroughSwitch = true })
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
    lastVisible: () => inView(-1),
    rightKey: () => page.keyboard.press('ArrowRight'),
    firstVisible: () => inView(0),
  }
}
