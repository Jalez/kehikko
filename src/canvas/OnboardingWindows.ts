/**
 * What `Onboarding.tsx` loads when it is first needed, as one file: the introduction, the layout picker, "save as a
 * layout" and the tour with driver.js. Most starts need none of them, so nothing in the page's first load may import
 * this, only `import()` it.
 */
export { IntroDialog } from './Intro.tsx'
export { LayoutPicker, SaveLayoutDialog } from './Layouts.tsx'
export { Guide } from './Tour.ts'
