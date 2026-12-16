/*
 * What the page's first load fetches, from Vite's manifest (`vite build --manifest`): `index.html`, its entry chunk,
 * every chunk that chunk imports statically (and theirs), and the CSS and assets those name. Everything else the build
 * wrote is lazy: a chunk only a dynamic `import()` reaches (a settings page, a panel opened later) is fetched when it is
 * first used, not on the first load.
 *
 * `split(manifest)` answers `{ first, lazy }`, each a set of file paths relative to the build's folder. A file both
 * reach is first. It lives in dev/perf so the scoreboard gate measures the base with the same instrument
 * (scoreboard-gate.yml copies dev/perf over the base).
 */

/** The manifest's entry keys: `isEntry` chunks (the page's `index.html`). */
const entries = (manifest) => Object.keys(manifest).filter((key) => manifest[key].isEntry)

export function split(manifest) {
  const first = new Set(['index.html'])
  const seen = new Set()
  const walk = (key) => {
    if (seen.has(key) || !manifest[key]) return
    seen.add(key)
    const chunk = manifest[key]
    first.add(chunk.file)
    for (const one of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) first.add(one)
    for (const next of chunk.imports ?? []) walk(next)
  }
  for (const key of entries(manifest)) walk(key)
  const lazy = new Set()
  for (const chunk of Object.values(manifest)) {
    for (const one of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) if (one && !first.has(one)) lazy.add(one)
  }
  return { first, lazy }
}
