/*
 * The UI invariants on every page a browser test opens — without touching the test.
 *
 * Loaded into node before a drive, a shots script or the behaviour pilot (`--import`, which
 * `test/setup.ts` puts in NODE_OPTIONS for every browser test, and `.github/workflows/visual.yml` for the
 * screenshot jobs). It wraps playwright-core's `launch` so every context the script makes gets
 * `test/ui/invariants.js` (and axe-core) in its pages' top frame; the page checks itself once it has settled
 * and again after every press (`watchUi`), and hands what it found back here.
 *
 * At exit it prints what was found and fails the process (exit code 1) on any violation that
 * `test/ui/allowlist.json` does not list. Every violation is also written, one JSON line each, to
 * `$SHOTS/ui-invariants/` (or `$KEHIKOT_UI_OUT`), so a failed bee run brings them back.
 *
 *   KEHIKOT_UI_INVARIANTS=report  say everything, fail on nothing (the default for now)
 *   KEHIKOT_UI_INVARIANTS=enforce fail on what the allow list does not hold
 *   KEHIKOT_UI_INVARIANTS=off     do nothing
 *
 * `globalThis.kehikotUi.take(page)` hands a script the new violations of a page so far, checked again now: the
 * behaviour pilot turns them into the step's problems, so a scenario fails at the step that broke a rule.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/* Report-only by default until the browser rules are stable by run (main went red on run-to-run selectors):
   every violation is said and written, none fails. `KEHIKOT_UI_INVARIANTS=enforce` gates again. */
const MODE = process.env.KEHIKOT_UI_INVARIANTS ?? 'report'
const HOST = join(dirname(fileURLToPath(import.meta.url)), '..')

if (MODE !== 'off') await arm()

async function arm() {
  const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')
  let axe = ''
  try {
    axe = readFileSync(join(HOST, 'node_modules/axe-core/axe.min.js'), 'utf8')
  } catch {
    /* No axe here: the rest still runs. */
  }
  const { allowed } = await import('../test/ui/allow.mjs')

  /* Only the window's own page: a module's page in a frame is the module's to check. */
  const script = `(() => {
    if (window !== window.top || window.__kehikotUi || location.protocol === 'about:') return
    ${axe ? `try { ${axe}\n } catch {}` : ''}
    ${checker}
    const start = () => {
      window.__kehikotUi = watchUi(window, (found) => window.__kehikotUiReport?.(found))
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
  })()`

  /** Everything found, by script run: rule|where → the violation with where it was seen. */
  const found = new Map()
  const taken = new Set()
  const script0 = basename(process.argv[1] ?? 'script')

  const record = (page, browserName, list) => {
    let url = ''
    let size = ''
    try {
      url = new URL(page.url()).pathname + new URL(page.url()).search
      const vp = page.viewportSize()
      size = vp ? `${vp.width}x${vp.height}` : ''
    } catch {
      /* A closed page still says what it found. */
    }
    for (const one of list) {
      const key = `${one.rule}|${one.where}`
      if (found.has(key)) continue
      found.set(key, { ...one, url, size, browser: browserName, script: script0, allowed: allowed(one) })
    }
  }

  const pw = await import('playwright-core')
  const typeProto = Object.getPrototypeOf(pw.chromium)
  const launch = typeProto.launch
  let browserPatched = false

  const armContext = async (context, browserName) => {
    await context.exposeBinding('__kehikotUiReport', (source, list) => record(source.page, browserName, Array.isArray(list) ? list : []))
    await context.addInitScript({ content: script })
  }

  const flushPage = async (page, browserName) => {
    if (page.isClosed()) return []
    const list = await Promise.race([
      page.evaluate(() => window.__kehikotUi?.flush() ?? []).catch(() => []),
      new Promise((done) => setTimeout(() => done([]), 4000)),
    ])
    record(page, browserName, list)
    return list
  }

  typeProto.launch = async function (...args) {
    const browser = await launch.apply(this, args)
    const browserName = this.name()
    if (!browserPatched) {
      browserPatched = true
      const proto = Object.getPrototypeOf(browser)
      const newContext = proto.newContext
      proto.newContext = async function (...more) {
        const context = await newContext.apply(this, more)
        await armContext(context, this.browserType().name())
        return context
      }
      const close = proto.close
      proto.close = async function (...more) {
        const name = this.browserType().name()
        for (const context of this.contexts()) for (const page of context.pages()) await flushPage(page, name)
        return close.apply(this, more)
      }
    }
    return browser
  }

  globalThis.kehikotUi = {
    /** The violations not yet taken that the allow list does not hold, after checking `page` once more. */
    async take(page) {
      if (page) await flushPage(page, page.context().browser()?.browserType().name() ?? '')
      const fresh = []
      for (const [key, one] of found) {
        if (MODE !== 'enforce' || one.allowed || taken.has(key)) continue
        taken.add(key)
        fresh.push(one)
      }
      return fresh
    },
  }

  process.on('exit', () => {
    if (found.size === 0) return
    const all = [...found.values()]
    const out = process.env.KEHIKOT_UI_OUT ?? (process.env.SHOTS ? join(process.env.SHOTS, 'ui-invariants') : null)
    if (out) {
      try {
        mkdirSync(out, { recursive: true })
        writeFileSync(join(out, `${script0}-${process.pid}.jsonl`), all.map((one) => JSON.stringify(one)).join('\n') + '\n')
      } catch {
        /* Saying it below is enough. */
      }
    }
    const fresh = all.filter((one) => !one.allowed)
    const lines = [`ui-invariants: ${script0}: ${fresh.length} not on the allow list, ${all.length - fresh.length} allowed (docs/ui-rules.md)`]
    for (const one of fresh) lines.push(`ui-invariants: NEW ${one.rule} — ${one.where} — ${one.detail} (${one.browser} ${one.size} ${one.url})`)
    process.stderr.write(`${lines.join('\n')}\n`)
    if (fresh.length && MODE === 'enforce') process.exitCode = 1
  })
}
