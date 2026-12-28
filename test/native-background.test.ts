import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'

test('the first-paint background clears only while native pages are visible', () => {
  const view = new Window()
  const doc = view.document
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  // happy-dom drops OKLCH declarations. Keep the actual selectors and cascade.
  const boot = html.match(/<style>[^]*?<\/style>/)![0]
    .replaceAll('oklch(0 0 0)', 'black').replaceAll('oklch(1 0 0)', 'white')
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  doc.head.innerHTML = boot + '<style>' + css.replace(/^@import.*$/gm, '') + '</style>'
  doc.body.innerHTML = '<div data-frame="browser"><iframe data-native></iframe></div>'
  // Reapply the theme after changes because happy-dom caches ancestor styles.
  const background = () => view.getComputedStyle(doc.documentElement).backgroundColor
  for (const [theme, colour] of [['dark', 'black'], ['', 'white']]) {
    doc.documentElement.className = theme
    expect(background()).toBe(colour)
    doc.body.toggleAttribute('data-native', true)
    doc.documentElement.className = theme
    expect(background()).toBe('transparent')
    expect(view.getComputedStyle(doc.body).backgroundColor).toBe('transparent')
    expect(view.getComputedStyle(doc.querySelector('iframe')!).backgroundColor).toBe('transparent')
    doc.body.toggleAttribute('data-native', false)
    doc.documentElement.className = theme
    expect(background()).toBe(colour)
  }
})
