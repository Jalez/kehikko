/**
 * Making an epic: the rule the page and the server have to agree on.
 *
 * ## Why this file is importable from both halves
 *
 * A slug is derived from a title unless somebody says otherwise, and the
 * derivation happens in two places: on the page, where a person watches the
 * slug appear under the title they are typing, and on the server, where an
 * agent that gave a title and no slug gets one made for it. Two derivations
 * would be the disagreement this workspace keeps meeting — a person shown
 * `the-page-is-components` and an agent creating `thepageiscomponents` for the
 * same words — so there is one, here, with no `node:fs` and no `window` in it,
 * and `server/projects/holdings.ts` imports it the way `server/server.ts` imports
 * `division.ts`.
 *
 * ## What the page does NOT do with it
 *
 * It does not check the result. `EPIC_SLUG` in the protocol and `SLUG` in
 * `holdings.ts` are what decide whether a slug is one, and the server refuses
 * with a sentence when it is not. A page that pre-checked would be a second
 * copy of that rule, and the copy on the page is the one that drifts — it is
 * the one nobody runs a test against a real file with. So the page shows the
 * derived slug, lets it be edited, sends whatever it shows, and puts the
 * server's own refusal in the header's error line, which is where every other refusal in
 * this host goes.
 */

/**
 * A slug out of a title, the way a person would write one by hand.
 *
 * Lowercased, accents folded to their base letters, every run of anything that
 * is not a letter or a digit becomes one dash, and the dashes at the ends go.
 * Cut at eighty characters — the protocol's `EPIC_SLUG` bound — and then
 * trimmed of a trailing dash again, because a cut can land on one.
 *
 * The empty string for a title with nothing usable in it. Not a fallback, not
 * `untitled`: an epic called "!!!" has no slug, and the server saying so is the
 * right answer, not this function guessing one.
 *
 * The protocol's function, handed on. It was this file's own until a part's
 * id came to be derived from its heading by the same rule in a second
 * program; the argument at the top of this file — one derivation, or a person
 * and an agent get two slugs for the same words — is the argument for it
 * being one function across programs as well as across the two halves of
 * this one. `test/epics-made.test.ts` holds it to the slugs it always made.
 */
export { slugFrom } from 'kehikot-module-protocol'
