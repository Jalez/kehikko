/*
 * Every window the page fetches when it is first opened, as one file: Settings (`SettingsHost.tsx`), the
 * introduction, the layout picker and the tour (`Onboarding.tsx`, `useGuide.ts`), and a module's windows
 * (`app/ModuleDialogs.tsx`), what stands under a space's question (`WhoHandsOut.tsx`), and release notes
 * (`ReleaseNotesControls.tsx`). Apart, each file is compressed on its own and the code they share is a file of its
 * own too, which costs the whole page more than it saves; the first window opened fetches them all, once. Nothing
 * in the first load may import this, only `import()` it.
 */
export { SettingsDialog } from './Settings.tsx'
export { IntroDialog } from './Intro.tsx'
export { LayoutPicker, SaveLayoutDialog } from './Layouts.tsx'
export { Guide } from './Tour.ts'
export { ToolsDialog } from './Tools.tsx'
export { SkillsDialog } from './Skills.tsx'
export { ModuleAboutDialog, ModuleHelpDialog } from './ModuleHelp.tsx'
export { ModuleIntroDialog } from './ModuleIntro.tsx'
export { ModuleSettingsDialog } from './ModuleSettings.tsx'
export { MergeStackDialog } from './MergeStackDialog.tsx'
export { WhoPanel } from './WhoPanel.tsx'
export { WriteFeedback } from './WriteFeedback.tsx'
export { WhatsNewDialog } from './WhatsNewDialog.tsx'
export { ReleaseNotesDialog, ModuleNotesDialog, MovedNotesDialog } from './ReleaseNotes.tsx'
