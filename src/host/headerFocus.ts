/** Where the page's focus is, for the rule in `header.ts` about where it goes when a menu closes. */

/** Whether the keyboard is in a module's page now: the host's active element is the frame that holds it. */
export function focusIsInModule(active: Element | null): boolean {
  return active?.tagName === 'IFRAME'
}
