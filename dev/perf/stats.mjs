/* Median and spread of a benchmark's repeated readings: what `dev/perf/bench.mjs` reports. */

/** The numbers among `values`, sorted; null, undefined and NaN are left out (a reading that did not happen). */
const numbers = (values) => values.filter((one) => typeof one === 'number' && Number.isFinite(one)).sort((a, b) => a - b)

function quantile(sorted, q) {
  if (!sorted.length) return null
  const at = (sorted.length - 1) * q
  const below = Math.floor(at)
  const above = Math.ceil(at)
  return sorted[below] + (sorted[above] - sorted[below]) * (at - below)
}

/** `{ n, median, min, max, p25, p75 }` of the readings, or `{ n: 0 }` when none happened. */
export function summary(values) {
  const sorted = numbers(values)
  if (!sorted.length) return { n: 0 }
  const round = (value) => Math.round(value * 10) / 10
  return {
    n: sorted.length,
    median: round(quantile(sorted, 0.5)),
    min: round(sorted[0]),
    max: round(sorted.at(-1)),
    p25: round(quantile(sorted, 0.25)),
    p75: round(quantile(sorted, 0.75)),
  }
}

/** "1234 (1100–1400, n=5)": a summary in one cell. */
export function said(stat, unit = 'ms') {
  if (!stat || !stat.n) return '—'
  const value = (number) => (Math.abs(number) >= 100 ? Math.round(number) : number)
  return `${value(stat.median)} ${unit} (${value(stat.min)}–${value(stat.max)}, n=${stat.n})`
}

/** Every leaf path of `runs` (an array of like-shaped objects) summarised: `{ 'cold.paint.fcp': summary }`. */
export function summarise(runs) {
  const paths = new Map()
  const walk = (value, path) => {
    if (typeof value === 'number') {
      if (!paths.has(path)) paths.set(path, [])
      paths.get(path).push(value)
    } else if (value && typeof value === 'object' && !Array.isArray(value)) for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key)
  }
  for (const run of runs) walk(run, '')
  return Object.fromEntries([...paths].map(([path, values]) => [path, summary(values)]))
}
