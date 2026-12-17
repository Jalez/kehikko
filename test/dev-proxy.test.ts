import { EventEmitter } from 'node:events'
import { describe, expect, test } from 'bun:test'
import { endWithUpstream, withoutComments, withoutPropTypes } from '../vite.config.ts'

/**
 * The dev page's proxy passes on an API that went away mid-answer.
 *
 * Without it, Vite's proxy held the page's half of `/host/watch` open after
 * the API process was stopped, the page's `EventSource` never saw its stream
 * end, never reconnected, and a restarted API never heard again which kehikko
 * the page had open. See `endWithUpstream` in `vite.config.ts`.
 */
class Upstream extends EventEmitter {
  complete = false
}
class Answer {
  writableEnded = false
  destroyed = false
  destroy(): void {
    this.destroyed = true
  }
}

describe('a proxied answer and the API behind it', () => {
  test('an answer the API stopped in the middle is ended for the page too', () => {
    const upstream = new Upstream()
    const answer = new Answer()
    endWithUpstream(upstream, null, answer)
    upstream.emit('close')
    expect(answer.destroyed).toBe(true)
  })

  test('an answer that arrived whole is left to finish the ordinary way', () => {
    const upstream = new Upstream()
    const answer = new Answer()
    endWithUpstream(upstream, null, answer)
    upstream.complete = true
    upstream.emit('close')
    expect(answer.destroyed).toBe(false)
  })

  test('an answer already ended is not touched', () => {
    const upstream = new Upstream()
    const answer = new Answer()
    endWithUpstream(upstream, null, answer)
    answer.writableEnded = true
    upstream.emit('close')
    expect(answer.destroyed).toBe(false)
  })
})

/* The build's other change to what it is given: the grid's `propTypes`, which React 19 never reads. */
test('a class’s propTypes are cut out of a file, brackets inside them and all, and nothing else is', () => {
  const kept = '_defineProperty(Grid, "defaultProps", { cols: (12) });'
  const code = `class Grid {}\n_defineProperty(Grid, "propTypes", {\n  e: _p.default.shape({ left: _p.default.number }),\n  f: (a(b))\n});\n${kept}\n_defineProperty(Item, "propTypes", _all.default);\n`
  expect(withoutPropTypes(code)).toBe(`class Grid {}\nvoid 0;\n${kept}\nvoid 0;\n`)
  expect(withoutPropTypes(kept)).toBe(kept)
})

test('the built page leaves out the HTML comments and nothing else, scripts included', () => {
  const script = "<script>\n  var a = '<b>' // a line\n</script>"
  const html = `<html>\n  <!--\n    Why this script is here.\n  -->\n  ${script}\n  <!-- one more --><div></div>\n</html>`
  expect(withoutComments(html)).toBe(`<html>\n    ${script}\n  <div></div>\n</html>`)
  expect(withoutComments(script)).toBe(script)
})
