/**
 * What react-grid-layout gets when it asks for `react-resizable`: its `Resizable`, and nothing else.
 *
 * That package's index is CommonJS and requires `ResizableBox` too, which nothing here draws; a bundler cannot shake
 * a `require` out, so it was in the page (3.5 KB). `vite.config.ts` points the bare name `react-resizable` here; its
 * stylesheet is still imported from the package (`main.tsx`).
 */
// @ts-expect-error -- the build file has no types of its own; the grid reads `Resizable` from it as from the index.
import Resizable from 'react-resizable/build/Resizable'

export { Resizable }
