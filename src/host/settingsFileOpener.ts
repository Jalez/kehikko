/**
 * Show a file read-only in a module that opens files (`opens: ['file']`, protocol 2.33.0): the page sets this
 * (`App.tsx`), and answers whether it could. Without one, the settings window shows the file in a dialog.
 */
let opener: ((path: string) => boolean) | null = null

export function setSettingsFileOpener(open: ((path: string) => boolean) | null): void {
  opener = open
}

export function settingsFileOpener(): ((path: string) => boolean) | null {
  return opener
}
