import { expect, test } from 'bun:test'

// @ts-expect-error a plain .mjs script, no types
import { split } from '../dev/perf/firstLoad.mjs'

/* The shape `vite build --manifest` writes: an entry, a chunk it imports statically, and a page only import() reaches. */
const manifest = {
  'index.html': { file: 'assets/index-a.js', isEntry: true, css: ['assets/index-a.css'], imports: ['_vendor-b.js'], dynamicImports: ['src/ConnectedApps.tsx'] },
  '_vendor-b.js': { file: 'assets/vendor-b.js', assets: ['assets/font-c.woff2'] },
  'src/ConnectedApps.tsx': { file: 'assets/ConnectedApps-d.js', isDynamicEntry: true, imports: ['_vendor-b.js', '_shared-e.js'], css: ['assets/ConnectedApps-d.css'] },
  '_shared-e.js': { file: 'assets/shared-e.js' },
}

test('the first load is the page, its entry and what the entry imports statically, with their CSS and assets', () => {
  const { first } = split(manifest)
  expect([...first].sort()).toEqual(['assets/font-c.woff2', 'assets/index-a.css', 'assets/index-a.js', 'assets/vendor-b.js', 'index.html'])
})

test('a chunk only an import() reaches is lazy, and so is what only it imports; a chunk both reach is first', () => {
  const { lazy } = split(manifest)
  expect([...lazy].sort()).toEqual(['assets/ConnectedApps-d.css', 'assets/ConnectedApps-d.js', 'assets/shared-e.js'])
})
