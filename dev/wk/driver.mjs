/*
 * The page a drive holds in a real WKWebView (`dev/wk/driver.swift`), for what Playwright's WebKit does not do as the
 * desktop app does: a wheel through AppKit and WebKit's scrolling thread.
 *
 *     const page = await openDriver(process.env.WK_DRIVER, { wheels: false })
 *     await page.open(url, cookie); await page.wheel(x, y, 120); page.told // what the pages said
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export async function openDriver(binary, { width = 1400, height = 900, wheels = false } = {}) {
  if (!binary) throw new Error('WK_DRIVER is not set: build it with swiftc -O dev/wk/driver.swift -o driver -framework AppKit -framework WebKit (CI only: it opens a window)')
  const child = spawn(binary, [String(width), String(height), ...(wheels ? ['wheels'] : [])], { stdio: ['pipe', 'pipe', 'inherit'] })
  const asked = new Map()
  const told = []
  let next = 0
  let began
  const ready = new Promise((done) => (began = done))
  createInterface({ input: child.stdout }).on('line', (line) => {
    let said
    try {
      said = JSON.parse(line)
    } catch {
      return void console.log(line)
    }
    if (said.told) {
      if (said.told.what === 'ready') began(said.told)
      told.push({ ...said.told, at: Date.now() })
      return
    }
    const one = asked.get(said.id)
    asked.delete(said.id)
    if (said.error !== undefined) one?.no(new Error(`${one.what}: ${said.error}`))
    else one?.yes(said.value)
  })
  child.on('exit', (code) => {
    for (const one of asked.values()) one.no(new Error(`the WKWebView driver ended (${code}) during ${one.what}`))
  })
  const ask = (what) =>
    new Promise((yes, no) => {
      const id = ++next
      asked.set(id, { yes, no, what: `${what.do} ${String(what.code ?? what.url ?? '').slice(0, 80)}` })
      child.stdin.write(`${JSON.stringify({ id, ...what })}\n`)
    })
  const system = await ready
  const js = (origin, body, args) => ask({ do: 'js', ...(origin ? { origin } : {}), code: `return (${body})(...${JSON.stringify(args)})` })
  return {
    system,
    told,
    open: (url, cookie = null) => ask({ do: 'open', url, ...(cookie ? { cookie: { name: cookie.name, value: cookie.value, domain: cookie.domain } } : {}) }),
    /** Run a function in the host page. */
    evaluate: (body, ...args) => js(null, body, args),
    /** Run a function in the page of one origin. */
    within: (origin, body, ...args) => js(origin, body, args),
    wheel: (x, y, dy, { steps = 6, phased = true } = {}) => ask({ do: 'wheel', x, y, dy, steps, phased }),
    mouse: (type, x, y, ms = 20) => ask({ do: 'mouse', type, x, y, ms }),
    key: (characters, code) => ask({ do: 'key', characters, code }),
    shot: (path) => ask({ do: 'shot', path }),
    close: () => child.stdin.end(),
  }
}
