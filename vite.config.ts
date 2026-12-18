import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * A proxied answer that the API stopped in the middle ends for the page too.
 *
 * Vite's proxy does not pass that on. When the API process goes away while a
 * response is still streaming — `/host/watch`, which streams for as long as
 * the page is open — the proxy keeps its half to the page open, and the page
 * goes on holding a stream nothing will ever write to again. `EventSource`
 * reconnects only when it sees its connection end, so it never reconnected:
 * after the API restarted, the page never said again which kehikko it had
 * open, and the host's MCP door answered that no page had said so until
 * somebody reloaded. The compiled host serves the page itself, with no proxy,
 * and its streams already end when it does.
 *
 * `complete` is false only for an answer that ended before all of it arrived,
 * so an ordinary answer is left to finish the ordinary way.
 */
export function endWithUpstream(
  upstream: { complete: boolean; on(event: 'close', listener: () => void): unknown },
  _request: unknown,
  response: { writableEnded: boolean; destroy(): void },
): void {
  upstream.on('close', () => {
    if (!upstream.complete && !response.writableEnded) response.destroy()
  })
}

/**
 * The build, and the one interesting line in it.
 *
 * `server.proxy` sends everything under `/host/` to the small server beside
 * this one. Vite serves the page and the API is its own process — see `run.sh`
 * for why there is no build and no `dist` any more — and the proxy is what
 * keeps that arrangement invisible to the page: it fetches `/host/modules` from
 * its own origin and never learns there are two ports.
 *
 * `HOST_PORT` is set by `run.sh` and must be the API's port. It used to agree
 * with `PORT` only by coincidence, both defaulting to 4180, which meant a
 * second host started on another port proxied its calls to the FIRST host's
 * server — reading a registry and a set of canvases belonging to a process it
 * had nothing to do with, with nothing failing anywhere.
 */
/*
 * Vite wraps every dynamic import in its preload helper (≈0.3 KB gzip in the entry). With `modulePreload: false`
 * (below) its list of files to preload is always empty, so all it does is call the import: this supplies exactly that,
 * before Vite's own helper is loaded. Nothing here listens for `vite:preloadError`, the one thing it no longer sends.
 */
const PRELOAD_HELPER = '\0vite/preload-helper.js'
const preloadIsImport: Plugin = {
  name: 'kehikot:preload-is-import',
  enforce: 'pre',
  resolveId: (id) => (id === PRELOAD_HELPER ? id : null),
  load: (id) => (id === PRELOAD_HELPER ? { code: 'export const __vitePreload = (load) => load()', moduleSideEffects: false } : null),
}

/*
 * index.html explains its inline scripts to whoever reads the source, at length: 1.9 KB gzip of the first load, which
 * the browser never reads. The built page is the same document without its HTML comments.
 */
export function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->\n?/g, '')
}

const noComments: Plugin = { name: 'kehikot:no-comments', apply: 'build', transformIndexHtml: { order: 'post', handler: withoutComments } }

/*
 * The grid's packages still carry `propTypes`, which React 19 never reads: 1.4 KB gzip of the first load. The two files
 * that only hold them become an empty module, and a class's own list is cut out of the file it is in. What is not
 * recognised is left as it is, and the page-bundle budget says it is back.
 */
const GRID_PACKAGES = /node_modules\/react-(grid-layout|resizable|draggable)\//
const NO_PROP_TYPES = '\0kehikot/no-prop-types'

/** The grid defines propTypes with a helper. Draggable assigns a top-level object with its closing brace at column zero. */
export function withoutPropTypes(code: string): string {
  code = code.replace(/^Draggable(?:Core)?\.propTypes = \{\n[\s\S]*?^\};$/gm, '')
  const start = /_defineProperty\(\w+, "propTypes", /
  for (let found = start.exec(code); found; found = start.exec(code)) {
    let at = code.indexOf('(', found.index)
    for (let depth = 0; at < code.length; at += 1) {
      if (code[at] === '(') depth += 1
      else if (code[at] === ')' && --depth === 0) break
    }
    code = `${code.slice(0, found.index)}void 0${code.slice(at + 1)}`
  }
  return code
}

const noPropTypes: Plugin = {
  name: 'kehikot:no-prop-types',
  enforce: 'pre',
  apply: 'build',
  resolveId: (id, from) => (/(^|\/)(ReactGridLayoutPropTypes|propTypes)$/.test(id) && GRID_PACKAGES.test(from ?? '') ? NO_PROP_TYPES : null),
  load: (id) =>
    id === NO_PROP_TYPES ? 'export default {}; export const resizableProps = {}, resizeHandleAxesType = undefined, resizeHandleType = undefined' : null,
  transform: (code, id) => (GRID_PACKAGES.test(id) && code.includes('propTypes') ? { code: withoutPropTypes(code), map: null } : null),
}

/*
 * Every path of a lucide icon carries a `key` (`key: "169zse"`), a hash only React reads, as the key of that icon's
 * own fixed list of paths: 2.6 KB gzip of the first load, where 156 icons are, because hashes do not compress. The
 * list never changes order, so its index is the same key: the keys are cut out of the icons and `Icon` gives each path
 * its index. What is not recognised is left as it is, and the page-bundle budget says it is back.
 */
const LUCIDE_ICONS = /node_modules\/lucide-react\/dist\/esm\/icons\/[^/]+\.js$/
const LUCIDE_ICON = /node_modules\/lucide-react\/dist\/esm\/Icon\.js$/
const PATHS_DRAWN = 'iconNode.map(([tag, attrs]) => createElement(tag, attrs))'

/** An icon's file without the `key` of each of its paths. */
export function withoutIconKeys(code: string): string {
  return code.replace(/,\s*key: "[^"]*"/g, '')
}

/** Lucide's `Icon`, keying each path by its index; unchanged if it no longer draws them as it did. */
export function pathsByIndex(code: string): string {
  return code.replace(PATHS_DRAWN, 'iconNode.map(([tag, attrs], key) => createElement(tag, { key, ...attrs }))')
}

const lucideKeys: Plugin = {
  name: 'kehikot:lucide-keys',
  enforce: 'pre',
  apply: 'build',
  transform(code, id) {
    if (LUCIDE_ICON.test(id) && code.includes(PATHS_DRAWN)) return { code: pathsByIndex(code), map: null }
    if (LUCIDE_ICONS.test(id) && code.includes('key: "')) return { code: withoutIconKeys(code), map: null }
    return null
  },
}

export default defineConfig({
  plugins: [preloadIsImport, noPropTypes, noComments, lucideKeys, react(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      /* react-grid-layout's `require('react-resizable')`, without the `ResizableBox` nothing draws: see the file. The
         bare name only: a path under it (the stylesheet, the file the shim reads) is the package's own. */
      { find: /^react-resizable$/, replacement: fileURLToPath(new URL('./src/lib/reactResizable.ts', import.meta.url)) },
      /*
       * There used to be a second alias here, pointing `kehikot-module-protocol`
       * at that package's source in the same repository. It is gone, and its
       * absence is the point: the protocol is now a repository of its own and an
       * ordinary dependency, resolved the way every other dependency is.
       *
       * It existed because the package's `exports` pointed at a `dist/` that was
       * gitignored and never built, so every consumer had to reach past the
       * package's own entry point to find anything at all. That is fixed at the
       * source — see PACKAGING.md in the protocol repository — and reaching past
       * it would now mean this host and its contract could disagree about which
       * copy is real.
       */
    ],
  },
  /*
   * Where Vite looks for the dependencies to bundle before it serves anything: the page, and the pages
   * `dev/visual/` draws for screenshots. Not `dev/visual/wk/`, whose pages import a file a build makes
   * (`out/frames.js`) and which a scan without that build stops at. Unscanned, a dependency is found late
   * and bundled while requests for it are in flight, and those answer 504.
   */
  optimizeDeps: {
    entries: ['index.html', 'dev/visual/*.html'],
  },
  server: {
    /* The page is fetched by itself and by nothing else, so this server says
       nothing about who else may read it. Vite's default would add
       `Access-Control-Allow-Origin` for any loopback origin — to the page and
       to every `/host/*` answer it proxies. The compiled host never sends one. */
    cors: false,
    proxy: {
      '/host': {
        target: `http://127.0.0.1:${process.env.HOST_PORT ?? 4180}`,
        changeOrigin: false,
        configure: (proxy) => proxy.on('proxyRes', endWithUpstream),
      },
    },
  },
  build: {
    /* Terser saves about 20 KB gzip on the first load at the cost of a few seconds per production build. */
    minify: 'terser',
    /* A second pass simplifies code exposed by the first, saving another 2.2 kB gzip on the entry. */
    terserOptions: { compress: { passes: 2 } },
    outDir: 'dist',
    emptyOutDir: true,
    /* A page loaded on demand imports only the entry, which is already loaded: nothing to preload, so no preload helper in the entry. */
    modulePreload: false,
    /* Radix's build calls `__name(fn, 'fn')` on every function it has, only to keep the name for a debugger, and a
       bundler keeps each call with the function it names, used or not. Nothing reads those names: 4.8 KB gzip. */
    rollupOptions: { treeshake: { manualPureFunctions: ['__name'] } },
  },
})
