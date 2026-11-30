/**
 * Waiting on the page's windows: for every dialog to close. Used by the tour
 * (`canvas/Onboarding.tsx`) and a kehikko's settings
 * (`canvas/KehikkoSettings.tsx`).
 */

/**
 * Call `then` once no dialog is open — at once when none is, else once the
 * last one has closed (and its closing animation has had a moment). Returns
 * the cancel.
 */
export function whenNoDialog(then: () => void, root: Document = document): () => void {
  /* The tour's popover is a dialog to driver.js and not a window to wait for. */
  const open = () => root.querySelector('[role="dialog"]:not(.driver-popover), [role="alertdialog"]') !== null
  if (!open()) {
    then()
    return () => {}
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const watch = new MutationObserver(() => {
    clearTimeout(timer)
    if (open()) return
    timer = setTimeout(() => {
      if (open()) return
      watch.disconnect()
      then()
    }, 250)
  })
  watch.observe(root.body, { childList: true, subtree: true })
  return () => {
    clearTimeout(timer)
    watch.disconnect()
  }
}
