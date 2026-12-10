/**
 * A read the page makes alongside a project's inbox, told on `/host/watch` as `{ reads: N, read }` when what it is
 * read from moved: `afters`, each item's line after an adopt; `drafts`, the conversations preparing a draft;
 * `parents`, the parent spaces' view. Shared so the server's wake and the page's listener name the same three.
 */
export type PageRead = 'afters' | 'drafts' | 'parents'
