/** `features/web.feature` (the screens tier): an agent shows me a web page on the kehikko. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Screens } from '../harness/page.ts'

const BROWSER = 'kehikot.browser'

/**
 * `read_canvas` until it says something, or the last reading. The page tells the host what it has open a moment after
 * its modules greet (`HEADERS_SETTLE_MS` in `src/app/useHeaders.ts`), and again a moment after an address is handed
 * over; until then the host cannot say.
 */
async function readUntil(w: Screens, says: string): Promise<string> {
  let read = await w.agent.must('read_canvas')
  for (let tries = 0; tries < 100 && !read.includes(says); tries++) {
    await Bun.sleep(100)
    read = await w.agent.must('read_canvas')
  }
  return read
}

export const webSteps = defineSteps<Screens>((define) => {
  define('the module Browser, which shows web pages, is on the kehikko I have open', async (w) => {
    await w.host.addModule(BROWSER, 'Browser', { STANDIN_SHOWS_PAGES: '1' })
    await w.person.arrange([{ i: BROWSER, x: 0, y: 0, w: 8, h: 10 }])
    await w.openPage()
    /* Open on a page that is listening: the host can say which address it last showed, which is none yet. */
    expect(await readUntil(w, 'address: none')).toContain('address: none')
  })
  define('an agent shows {string} as {string}', async (w, url, title) => {
    w.kept.set('said', await w.agent.call('open_address', { url: String(url), title: String(title) }))
  })
  define('the agent is told the module that shows pages has it', (w) => {
    const said = w.kept.get('said') as { text: string; failed: boolean }
    expect(said.failed, said.text).toBe(false)
    expect(said.text).toStartWith('Showed https://example.com/design on kehikko')
  })
  define('an agent reading the kehikko finds {string} the last address shown', async (w, url) => {
    expect(await readUntil(w, `address: ${String(url)}`)).toContain(`address: ${String(url)}`)
  })
})
