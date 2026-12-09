/*
 * The host as the desktop app runs it: a page handed over before `server.ts` is evaluated
 * (`dev/build-sidecar.ts` does the same in the compiled binary), so the host serves `/` itself.
 * `KEHIKOT_TEST_PAGE` is the one file it serves. Used by `test/boot-budget.test.ts`.
 */
import { embed } from '../../../server/page/page.ts'

embed(new Map([['/index.html', process.env.KEHIKOT_TEST_PAGE!]]))
await import('../../../server/server.ts')
