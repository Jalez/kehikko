/**
 * What the page answers for a method the page cannot serve:
 * the protocol's own outcome for "this host will not", never a failure. Pure: the data of a successful answer, or null
 * for any other method.
 */

/** Protocol 2.117.0: this host opens no page in a window of its own yet. */
const NO_WINDOW = 'This Kehikot does not open a page in a window of its own. Nothing was opened.'
/** Protocol 2.205.0: a decline lets the module use its own renderer. */
const NO_NATIVE_VIEW = 'No native view is available for this page.'

/**
 * The answer's data for a method the host refuses, said with `why` when the module's manifest did not ask for
 * it (`notAskedFor`), else in this host's own words. A place or close is told there is no such surface.
 */
export function refusedInTheView(method: string, why?: string): Record<string, unknown> | null {
  if (method === 'page.window') return why ? { outcome: 'declined', why } : { outcome: 'unavailable', why: NO_WINDOW }
  if (method === 'view.native.open') return { outcome: 'declined', why: why ?? NO_NATIVE_VIEW }
  if (method === 'view.native.place') return { outcome: 'no-such-surface', why: why ?? NO_NATIVE_VIEW }
  if (method === 'view.native.close') return { outcome: 'no-such-surface' }
  return null
}
