/**
 * Which page this is, so the server can tell one tab's report from another's.
 *
 * In `sessionStorage`, which is per tab and survives a reload — so a page that
 * reloads REPLACES its own report rather than adding a second one beside it.
 * Minted fresh when there is none, and falling back to a value that lives only
 * in this module when storage refuses, which is the private-browsing case: a
 * report that cannot be replaced across a reload is worse than none only if it
 * disagrees with the new one, and the withdrawal on `pagehide` covers that.
 *
 * It is not a credential and there is nothing behind it. See `/host/open` in
 * `server/server.ts`.
 */
const PAGE_KEY = 'kehikot.frame.page.v1'

let minted: string | null = null

export function pageId(): string {
  if (minted) return minted
  try {
    const had = window.sessionStorage.getItem(PAGE_KEY)
    if (had) {
      minted = had
      return had
    }
    const made = crypto.randomUUID()
    window.sessionStorage.setItem(PAGE_KEY, made)
    minted = made
    return made
  } catch {
    minted = crypto.randomUUID()
    return minted
  }
}
